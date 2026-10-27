import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-styles-acceptance-"));
const consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const node = process.execPath;
let cli = path.join(repository, "packages/cli/bin/repoatlas.js");
let passed = false;

function run(executable, args, cwd = consumer, status = 0) {
  const result = spawnSync(executable, args, {
    cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 180_000,
    env: { ...process.env, CI: "1", NO_COLOR: "1" },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, status, `${executable} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

function write(root, name, content) {
  const filename = path.join(root, name);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, content);
  return filename;
}

function command(root, args, status = 0) {
  return JSON.parse(run(node, [cli, ...args, "--format", "json"], root, status));
}

function check(root, status = 0) {
  const result = command(root, ["check"], status);
  assert.deepEqual(result.errors, []);
  return result.diagnostics;
}

function setRule(root, ruleId, control) {
  const configPath = path.join(root, ".repoatlas/config.yaml");
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  config.rules ??= {};
  if (control === null) delete config.rules[ruleId];
  else config.rules[ruleId] = control;
  fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
}

try {
  fs.mkdirSync(consumer);
  run("git", ["init", "--quiet"]);
  command(consumer, ["seed", "--feature", "orders"]);
  const bootstrap = "client/src/app/main.ts";
  const globals = "client/src/shared/ui/styles/globals.css";
  assert.ok(fs.existsSync(path.join(consumer, globals)), "the default design must seed shared global styles");
  assert.equal((fs.readFileSync(path.join(consumer, bootstrap), "utf8").match(/@\/shared\/ui\/styles\/globals\.css/g) ?? []).length, 1,
    "the selected application bootstrap must import globals.css exactly once");

  const tarballs = ["analyzer", "cli"].map((name) => {
    const packed = JSON.parse(run(npm, ["pack", "--json", "--pack-destination", scratch], path.join(repository, "packages", name)));
    return path.join(scratch, packed[0].filename);
  });
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.REPOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs]);
  cli = path.join(consumer, "node_modules/@repoatlas/cli/bin/repoatlas.js");
  const installedRequire = createRequire(path.join(consumer, "package.json"));
  const { createSeedDesign } = await import(pathToFileURL(
    installedRequire.resolve("@repoatlas/analyzer/architecture")).href);
  const modules = path.join(consumer, "node_modules");
  assert.deepEqual(check(consumer), []);
  run(npm, ["run", "build"]);
  console.log("PASS installed React seed imports the generated global stylesheet and builds");

  const noStyles = path.join(scratch, "no-global-styles");
  fs.mkdirSync(noStyles);
  fs.symlinkSync(modules, path.join(noStyles, "node_modules"), "junction");
  run("git", ["init", "--quiet"], noStyles);
  write(noStyles, "design.json", JSON.stringify(createSeedDesign({
    featureNames: ["orders"], architecture: { extensions: { "global-styles": false } },
  })));
  command(noStyles, ["seed", "--design", "design.json"]);
  assert.equal(fs.existsSync(path.join(noStyles, globals)), false);
  assert.doesNotMatch(fs.readFileSync(path.join(noStyles, bootstrap), "utf8"), /globals\.css/);
  assert.deepEqual(check(noStyles), []);
  console.log("PASS disabling global styles removes the global file and its bootstrap import");

  const split = path.join(scratch, "split-global-styles");
  fs.mkdirSync(split);
  fs.symlinkSync(modules, path.join(split, "node_modules"), "junction");
  run("git", ["init", "--quiet"], split);
  write(split, "design.json", JSON.stringify(createSeedDesign({
    featureNames: ["orders"], architecture: { decisions: { "global-style-organization": "split" } },
  })));
  command(split, ["seed", "--design", "design.json"]);
  const globalSource = fs.readFileSync(path.join(split, globals), "utf8");
  for (const fragment of ["reset.css", "tokens.css"]) {
    assert.ok(fs.existsSync(path.join(split, "client/src/shared/ui/styles", fragment)));
    assert.ok(globalSource.includes(`@import "./${fragment}";`));
  }
  const noStarters = path.join(scratch, "split-without-starters");
  fs.mkdirSync(noStarters);
  fs.symlinkSync(modules, path.join(noStarters, "node_modules"), "junction");
  run("git", ["init", "--quiet"], noStarters);
  write(noStarters, "design.json", JSON.stringify(createSeedDesign({
    featureNames: ["orders"], architecture: { decisions: { "global-style-organization": "split" } },
    selection: { starters: false },
  })));
  command(noStarters, ["seed", "--design", "design.json"]);
  const noStarterGlobalSource = fs.readFileSync(path.join(noStarters, globals), "utf8");
  assert.doesNotMatch(noStarterGlobalSource, /@import/);
  assert.ok(fs.existsSync(path.join(noStarters, globals)), "required globals.css remains when optional starters are disabled");
  console.log("PASS split global styles import only generated fragments; the required base remains without starters");

  const forbidden = "client/src/features/orders/domain/bad.css";
  write(consumer, forbidden, ".bad { color: red; }\n");
  let diagnostics = check(consumer, 1);
  assert.ok(diagnostics.some(({ ruleId, location }) => ruleId === "STYLE-001" && location.file === forbidden));
  setRule(consumer, "STYLE-001", false);
  diagnostics = check(consumer);
  assert.ok(!diagnostics.some(({ ruleId, location }) => ruleId === "STYLE-001" && location.file === forbidden));
  setRule(consumer, "STYLE-001", null);
  fs.rmSync(path.join(consumer, forbidden));
  console.log("PASS STYLE-001 rejects styles outside declared locations and honors a disabled rule");

  const unmoduled = "client/src/features/orders/ui/components/Bad.css";
  write(consumer, unmoduled, ".root { color: red; }\n");
  diagnostics = check(consumer, 1);
  assert.ok(diagnostics.some(({ ruleId, location }) => ruleId === "STYLE-002" && location.file === unmoduled));
  setRule(consumer, "STYLE-002", { enabled: true, exceptions: [unmoduled], severity: null, options: {} });
  diagnostics = check(consumer);
  assert.ok(!diagnostics.some(({ ruleId, location }) => ruleId === "STYLE-002" && location.file === unmoduled));
  setRule(consumer, "STYLE-002", null);
  fs.rmSync(path.join(consumer, unmoduled));
  console.log("PASS STYLE-002 requires CSS Modules for local styles and honors path exceptions");

  const globalSelector = "client/src/features/orders/ui/components/global-selector.module.css";
  write(consumer, globalSelector, "body { margin: 0; }\n");
  diagnostics = check(consumer, 1);
  assert.ok(diagnostics.some(({ ruleId, location }) => ruleId === "STYLE-003" && location.file === globalSelector));
  fs.rmSync(path.join(consumer, globalSelector));

  const privateTarget = "client/src/features/billing/ui/components/target.module.css";
  const crossOwner = "client/src/features/orders/ui/components/cross-owner.module.css";
  write(consumer, "add-billing.request.json", JSON.stringify({ kind: "add-feature", feature: "billing" }));
  const change = command(consumer, ["plan", "add-billing.request.json", "--save", "add-billing.plan.json"]);
  assert.equal(change.status, "reviewable");
  assert.equal(command(consumer, ["apply", "add-billing.plan.json"]).ok, true);
  assert.deepEqual(check(consumer), []);
  write(consumer, privateTarget, ".target { color: red; }\n");
  write(consumer, crossOwner, '@import "@/features/billing/ui/components/target.module.css";\n.root { color: red; }\n');
  diagnostics = check(consumer, 1);
  assert.ok(diagnostics.some(({ ruleId, location }) => ruleId === "STYLE-004" && location.file === crossOwner));
  assert.ok(diagnostics.some(({ ruleId, location }) => ruleId === "BOUNDARY-007" && location.file === crossOwner));
  fs.rmSync(path.join(consumer, privateTarget));
  fs.rmSync(path.join(consumer, crossOwner));

  const component = "client/src/features/orders/ui/components/global-import.tsx";
  write(consumer, component, 'import "@/shared/ui/styles/globals.css";\nexport const value = 1;\n');
  diagnostics = check(consumer, 1);
  assert.ok(diagnostics.some(({ ruleId, location }) => ruleId === "STYLE-006" && location.file === component));
  fs.rmSync(path.join(consumer, component));

  const originalBootstrap = fs.readFileSync(path.join(consumer, bootstrap), "utf8");
  write(consumer, bootstrap, originalBootstrap.replace(/^import "@\/shared\/ui\/styles\/globals\.css";\n/m, ""));
  diagnostics = check(consumer, 1);
  assert.ok(diagnostics.some(({ ruleId, location }) => ruleId === "STYLE-005" && location.file === bootstrap));
  write(consumer, bootstrap, originalBootstrap);
  assert.deepEqual(check(consumer), []);
  console.log("PASS installed checker enforces selector scope, ownership, global import ownership and bootstrap loading");
  passed = true;
  console.log("Style consumer acceptance passed.");
} finally {
  if (process.env.REPOATLAS_ACCEPTANCE_KEEP === "1" || !passed) {
    console.log(`Consumer and evidence retained at ${scratch}`);
  } else fs.rmSync(scratch, { recursive: true, force: true });
}
