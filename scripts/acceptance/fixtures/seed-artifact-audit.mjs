import { loadInstalledAnalyzer } from "./installed-analyzer.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { updateSeedConfiguration } from "./seeded-configuration.mjs";

const runNode = (cli, root, args, accepted = [0, 1]) => {
  const result = spawnSync(process.execPath, [cli, ...args, "--format", "json", "--full"], {
    cwd: root, encoding: "utf8", timeout: Number(process.env.MONOATLAS_ACCEPTANCE_TIMEOUT_MS ?? 300_000), maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false" },
  });
  if (result.error) throw result.error;
  assert.ok(accepted.includes(result.status), `${args.join(" ")} exited ${result.status}\n${result.stdout}\n${result.stderr}`);
  try { return JSON.parse(result.stdout); }
  catch (error) { throw new Error(`Expected JSON from ${args.join(" ")}: ${result.stdout}\n${result.stderr}`, { cause: error }); }
};

const command = (cli, root, args) => runNode(cli, root, args, [0, 1]);

function write(root, relative, contents) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}

function git(root, args) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", timeout: 30_000 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `git ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`);
  return result.stdout.trim();
}

/** Verify tracked-marker and exact starter warnings through an installed CLI archive. */
export async function verifySeedArtifactAudit({ installer, cli, consumerRoot, install }) {
  const consumer = fs.mkdtempSync(path.join(consumerRoot ?? os.tmpdir(), ".monoatlas-seed-artifacts-"));
  try {
    const architecture = await loadInstalledAnalyzer(installer, "@monoatlas/analyzer/architecture");
    const analyzerConfig = await loadInstalledAnalyzer(installer, "@monoatlas/analyzer/config");
    const design = architecture.createSeedDesign({
      featureNames: ["orders"],
      applications: { client: { kind: "react-client", root: "client" } },
      architecture: { extensions: { "ports-and-adapters": true }, decisions: { "ports-and-adapters-layout": "flat" } },
      selection: { starters: true },
    });
    write(consumer, "design.json", `${JSON.stringify(design, null, 2)}\n`);
    const preview = command(cli, consumer, ["seed", "--design", "design.json", "--dry-run"]);
    const seeded = command(cli, consumer, ["seed", "--design", "design.json"]);
    assert.deepEqual(seeded.projection, preview.projection);
    install?.(consumer);
    updateSeedConfiguration(analyzerConfig, consumer, (config) => {
      for (const tool of ["eslint", "knip", "typecheck"]) if (config.tooling.tools[tool]) config.tooling.tools[tool].enabled = false;
    });
    const savedConfig = analyzerConfig.readRepositoryConfig(consumer);
    const authoredConfig = savedConfig.authored ?? savedConfig.parsed;
    assert.equal(authoredConfig.tooling.tools.typecheck.enabled, false, "the isolated consumer disables unrelated tool prerequisites");

    const feature = "client/src/features/orders";
    const marker = `${feature}/application/ports/.gitkeep`;
    const requiredStyles = "client/src/shared/ui/styles/globals.css";
    const requiredMarker = "client/src/shared/ui/styles/.gitkeep";
    const commentStarter = "client/src/app/routes/routes.ts";
    const unknownStarter = "client/src/app/routes/unknown.ts";
    const exactComment = "/**\n * Assemble application routes from feature public APIs here.\n * Add router-specific code only when the routing integration is selected.\n */\n";

    fs.writeFileSync(path.join(consumer, marker), "");
    git(consumer, ["init", "-q"]);
    git(consumer, ["config", "user.email", "acceptance@example.invalid"]);
    git(consumer, ["config", "user.name", "MonoAtlas acceptance"]);
    git(consumer, ["add", "-A"]);
    git(consumer, ["commit", "-qm", "installed seed baseline"]);
    git(consumer, ["add", "-f", marker]);
    const redundant = command(cli, consumer, ["check", "--checks-only"]);
    assert.ok(redundant.diagnostics.some(({ ruleId, location }) => ruleId === "STRUCTURE-014" && location?.file === marker),
      `a tracked marker in an optional declared ports directory must be reported: ${JSON.stringify({
        diagnostics: redundant.diagnostics, execution: redundant.execution, errors: redundant.errors,
      })}`);

    const existingStyles = fs.readFileSync(path.join(consumer, requiredStyles), "utf8");
    fs.rmSync(path.join(consumer, requiredStyles));
    write(consumer, requiredMarker, "");
    git(consumer, ["add", "-A"]);
    const needed = command(cli, consumer, ["check", "--checks-only"]);
    assert.ok(needed.diagnostics.some(({ ruleId, location }) => ruleId === "STRUCTURE-004" && location?.file === requiredStyles),
      "the independent required styles file should remain required");
    assert.ok(!needed.diagnostics.some(({ ruleId, location }) => ruleId === "STRUCTURE-014" && location?.file === requiredMarker),
      "a tracked marker is legal when it alone preserves a declared required directory");
    write(consumer, requiredStyles, existingStyles);
    fs.rmSync(path.join(consumer, requiredMarker));
    git(consumer, ["add", "-A"]);

    write(consumer, commentStarter, exactComment);
    write(consumer, unknownStarter, exactComment);
    git(consumer, ["add", "-A"]);
    const exact = command(cli, consumer, ["check"]);
    assert.ok(exact.diagnostics.some(({ ruleId, location, evidence }) => ruleId === "DEAD-006" && location?.file === commentStarter &&
      evidence?.templateId === "seed.starter.app-routes" && evidence?.templateVersion === 1),
    `an exact tracked optional comment template must include template provenance: ${JSON.stringify({
      diagnostics: exact.diagnostics, execution: exact.execution, errors: exact.errors,
    })}`);
    assert.ok(!exact.diagnostics.some(({ ruleId, location }) => ruleId === "DEAD-006" && location?.file === unknownStarter),
      "an unrecognized path with matching bytes is not a declared starter template");
    assert.ok(exact.execution?.records?.some(({ ruleId, status, scope }) => ruleId === "DEAD-006" && status === "completed" && scope.coverage === "observed"),
      "the installed check should record observed Git coverage for the starter audit");

    fs.appendFileSync(path.join(consumer, commentStarter), "// Author note\n");
    git(consumer, ["add", commentStarter]);
    const edited = command(cli, consumer, ["check", "--checks-only"]);
    assert.ok(!edited.diagnostics.some(({ ruleId, location }) => ruleId === "DEAD-006" && location?.file === commentStarter),
      "edited template content must not be reported");

    fs.writeFileSync(path.join(consumer, commentStarter), exactComment);
    git(consumer, ["add", commentStarter]);
    updateSeedConfiguration(analyzerConfig, consumer, (config) => {
      config.tooling.rules["DEAD-006"] = { enabled: true, severity: "warning", options: {}, exceptions: [commentStarter] };
    });
    git(consumer, ["add", ".monoatlas"]);
    const excepted = command(cli, consumer, ["check"]);
    assert.ok(!excepted.diagnostics.some(({ ruleId, location }) => ruleId === "DEAD-006" && location?.file === commentStarter),
      "the exact rule path exception must suppress the starter finding");
    assert.ok(excepted.execution?.records?.some(({ ruleId, scope }) => ruleId === "DEAD-006" && scope.coverage === "observed"),
      "ordinary check must retain observed Git coverage when the path is excepted");
  } finally {
    fs.rmSync(consumer, { recursive: true, force: true });
  }
}
