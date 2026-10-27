import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-react-acceptance-"));
let consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
fs.mkdirSync(consumer);
let passed = false;
function run(executable, args, cwd = consumer, status = 0) {
  const result = spawnSync(executable, args, { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
    timeout: 180_000, env: { ...process.env, CI: "1", NO_COLOR: "1" } });
  if (result.error) throw result.error;
  assert.equal(result.status, status, `${executable} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}
const localCli = path.join(repository, "packages/cli/bin/repoatlas.js");
let cli = localCli;
const command = (args, status = 0) => JSON.parse(run(process.execPath, [cli, ...args, "--format", "json"], consumer, status));
const analyze = (args = ["check"], status = 0) => {
  const result = command(args, status);
  assert.deepEqual(result.errors, []);
  return result;
};
const clean = () => assert.deepEqual(analyze().diagnostics, []);
const write = (name, contents) => fs.writeFileSync(path.join(consumer, name), contents);

try {
  run("git", ["init", "--quiet"]);
  const preview = command(["seed", "--feature", "orders", "--dry-run"]);
  assert.deepEqual(fs.readdirSync(consumer), [".git"]);
  const seed = command(["seed", "--feature", "orders"]);
  assert.deepEqual(seed.projection, preview.projection);
  assert.equal(fs.existsSync(path.join(consumer, "node_modules")), false);
  console.log("PASS React seed and dry-run agree; dependencies are not installed implicitly");

  const tarballs = ["analyzer", "cli"].map((name) => {
    const result = JSON.parse(run(npm, ["pack", "--json", "--pack-destination", scratch],
      path.join(repository, "packages", name)));
    return path.join(scratch, result[0].filename);
  });
  // Install the consumer's pinned stack and the current unpublished packages.
  // --no-save preserves the generated manifest; no symlink to workspace node_modules.
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.REPOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs]);
  cli = path.join(consumer, "node_modules/@repoatlas/cli/bin/repoatlas.js");
  clean();
  const consumerRequire = createRequire(path.join(consumer, "package.json"));
  const analyzerEntry = consumerRequire.resolve("@repoatlas/analyzer/extension");
  const analyzerRoot = path.resolve(path.dirname(analyzerEntry), "../..");
  const typeLocalityWorker = path.join(analyzerRoot, "src/infrastructure/repository/check-type-locality.mjs");
  const extensionWorker = path.join(analyzerRoot, "src/infrastructure/extensions/run-extension-check.mjs");
  const typeLocality = JSON.parse(run(process.execPath,
    [typeLocalityWorker, "--format=json"], consumer));
  assert.deepEqual(typeLocality.errors, []);
  assert.deepEqual(typeLocality.diagnostics, []);
  assert.ok(Array.isArray(typeLocality.notices));

  const extensionDirectory = path.join(consumer, ".repoatlas");
  const extensionPath = path.join(extensionDirectory, "index.js");
  const hadExtension = fs.existsSync(extensionPath);
  const originalExtension = hadExtension ? fs.readFileSync(extensionPath) : null;
  const originalExtensionStat = hadExtension ? fs.statSync(extensionPath) : null;
  try {
    write(".repoatlas/index.js", `import { defineMessage, defineRepoExtension } from "@repoatlas/analyzer/extension";

const probe = defineMessage({
  code: "CUSTOM-ACCEPTANCE-001",
  family: "QUALITY",
  subject: "source-code",
  summary: "The packed extension worker must run the installed check.",
  reason: "The installed consumer must discover its repository requirement.",
  fix: "Refresh the generated contract from its source.",
  configuration: {
    architecture: { status: "unmapped", effects: [], reason: "This installed check has no declared architecture effects." },
    inputs: [{ path: "generated contract and owning source", role: "checker-facts", description: "The installed repository check evaluates the generated contract against its owner." }],
  },
  defaultSeverity: "warning",
  executors: [{ provider: "workspace", integration: "repository-check", rule: "packed-extension-probe" }],
});

export default defineRepoExtension({
  name: "packed-worker-acceptance",
  registry: { custom: { packedExtensionProbe: probe } },
  checks: [{ name: "packed-extension-probe", ruleId: "CUSTOM-ACCEPTANCE-001",
    run: () => ({ ok: false, output: "installed extension executed" }) }],
});
`);
    const extensionResult = JSON.parse(run(process.execPath,
      [extensionWorker, "packed-extension-probe", "--format=json"], consumer));
    assert.deepEqual(extensionResult.errors, []);
    assert.deepEqual(extensionResult.diagnostics, [{
      code: "CUSTOM-ACCEPTANCE-001",
      message: 'Extension check "packed-extension-probe" failed: installed extension executed',
    }]);
    write(".repoatlas/index.js", `import { defineMessage, defineRepoExtension } from "@repoatlas/analyzer/extension";
export default defineRepoExtension({
  registry: { custom: { mismatch: defineMessage({
    code: "CUSTOM-ACCEPTANCE-002", summary: "Generated contracts match their source.",
    reason: "The fixture requirement checks that generated contracts stay synchronized with their source.",
    fix: "Regenerate the contract from its owning source.",
    configuration: {
      architecture: { status: "unmapped", effects: [], reason: "Generated contract freshness has no declared architecture effects." },
      inputs: [{ path: "generated contract and owning source", role: "checker-facts", description: "The repository check evaluates the generated contract against its owner." }],
    },
    executors: [{ provider: "workspace", integration: "repository-check", rule: "different-check" }],
  }) } },
  checks: [{ name: "packed-extension-probe", ruleId: "CUSTOM-ACCEPTANCE-002", run: () => true }],
});
`);
    const mismatch = command(["check"], 1);
    assert.ok(mismatch.errors.some(({ message }) => /CUSTOM-ACCEPTANCE-002.*packed-extension-probe/.test(message)));

    const authoringGuide = fs.readFileSync(path.join(repository, "docs/rule-authoring.md"), "utf8");
    const sampleMatch = authoringGuide.match(/```js\s*\r?\n([\s\S]*?)\r?\n```/);
    assert.ok(sampleMatch, "rule-authoring guide must contain a JavaScript extension sample");
    write(".repoatlas/index.js", sampleMatch[1]);

    const configApi = await import(pathToFileURL(consumerRequire.resolve("@repoatlas/analyzer/config")).href);
    const eslintApi = await import(pathToFileURL(consumerRequire.resolve("@repoatlas/analyzer/eslint")).href);
    const registryApi = await import(pathToFileURL(consumerRequire.resolve("@repoatlas/analyzer/registry")).href);
    const documentedExtension = (await import(`${pathToFileURL(extensionPath).href}?acceptance=${Date.now()}`)).default;
    const mergedRegistry = registryApi.mergeRuleRegistries(registryApi.lintMessageRegistry, documentedExtension.registry);
    const inspection = registryApi.inspectRule(mergedRegistry, "CUSTOM-001");
    assert.equal(inspection.rule.summary, "Direct calls to the legacyCall identifier are forbidden.");
    assert.equal(inspection.rule.subject, "api-call");
    assert.equal(typeof inspection.rule.message, "string");
    assert.deepEqual(inspection.rule.details, []);
    const xstateInspection = registryApi.inspectRule(registryApi.lintMessageRegistry, "XSTATE-001");
    assert.ok(xstateInspection.rule.details.length > 0);
    assert.ok(xstateInspection.rule.message.includes(xstateInspection.rule.details[0]));
    const repositoryConfig = await configApi.loadConfig(consumer);
    const { ESLint } = eslintApi;
    const controlsFor = (control = {}) => ({
      ...repositoryConfig.rules,
      "CUSTOM-001": { enabled: true, severity: "error", options: {}, exceptions: [], ...control },
    });
    const lintDocumentedSample = async (source, file, rules = {}) => {
      const eslint = new ESLint({
        cwd: consumer,
        overrideConfigFile: true,
        overrideConfig: eslintApi.createConfig({
          config: { ...repositoryConfig, rules: controlsFor(rules["CUSTOM-001"] ?? {}) },
          extension: documentedExtension,
        }),
      });
      const [result] = await eslint.lintText(source, { filePath: path.join(consumer, file) });
      return result.messages;
    };
    const directCall = await lintDocumentedSample("function legacyCall() {}\nlegacyCall();\n", "src/legacy.js");
    assert.deepEqual(directCall.map(({ ruleId }) => ruleId), ["repoatlas-custom/no-legacy-call"]);
    assert.match(directCall[0].message, /CUSTOM-001/);
    assert.deepEqual(await lintDocumentedSample("function currentCall() {}\ncurrentCall();\n", "src/current.js"), []);
    assert.deepEqual(await lintDocumentedSample("function legacyCall() {}\nconst call = legacyCall;\nvoid call;\nconst object = { legacyCall() {} };\nobject.legacyCall();\n", "src/outside-recognition.js"), []);

    const disabled = await lintDocumentedSample("function legacyCall() {}\nlegacyCall();\n", "src/legacy.js", { "CUSTOM-001": { enabled: false } });
    assert.deepEqual(disabled, []);
    const warning = await lintDocumentedSample("function legacyCall() {}\nlegacyCall();\n", "src/legacy.js", {
      "CUSTOM-001": { severity: "warning" },
    });
    assert.equal(warning.length, 1);
    assert.equal(warning[0].severity, 1);
    const excepted = await lintDocumentedSample("function legacyCall() {}\nlegacyCall();\n", "src/legacy.js", {
      "CUSTOM-001": { exceptions: ["src/legacy.js"] },
    });
    assert.deepEqual(excepted, []);
    assert.throws(() => eslintApi.createConfig({
      config: { ...repositoryConfig, rules: { ...repositoryConfig.rules, "ARCH-028": { enabled: false, severity: "error", options: {}, exceptions: [] } } },
      extension: documentedExtension,
    }), /Retired RepoAtlas rule ID/);
    assert.throws(() => eslintApi.createConfig({
      config: { ...repositoryConfig, rules: { ...repositoryConfig.rules, "CUSTOM-999": { enabled: false, severity: "error", options: {}, exceptions: [] } } },
      extension: documentedExtension,
    }), /Unknown or retired RepoAtlas rule ID/);
    console.log("PASS installed analyzer executes and inspects the documented custom rule sample");
  } finally {
    if (hadExtension) {
      fs.writeFileSync(extensionPath, originalExtension);
      fs.utimesSync(extensionPath, originalExtensionStat.atime, originalExtensionStat.mtime);
    }
    else fs.rmSync(extensionPath, { force: true });
  }
  console.log("PASS installed analyzer type-locality and extension workers execute in the consumer");

  run(npm, ["run", "build"]);
  run(npm, ["test"]);
  run(npm, ["run", "test:e2e"]);
  console.log("PASS installed tarballs: complete check, production build and Chromium UI interaction");

  const domain = "client/src/features/orders/domain/forbidden-react.ts";
  write(domain, 'import { useState } from "react";\nvoid useState;\n');
  let result = analyze(["lint", "--eslint-only"], 1);
  assert.deepEqual(result.diagnostics.map(({ ruleId, location }) => [ruleId, location.file]), [["BOUNDARY-011", domain]]);
  fs.rmSync(path.join(consumer, domain));
  const component = "client/src/features/orders/ui/components/greeting-form.tsx";
  const original = fs.readFileSync(path.join(consumer, component), "utf8");
  write(component, original.replace('const [name, setName] = useState("");',
    'if (inputId) { useState(""); }\n  const [name, setName] = useState("");'));
  result = analyze(["lint", "--eslint-only"], 1);
  assert.deepEqual(result.diagnostics.map(({ ruleId, location }) => [ruleId, location.file]),
    [["REACT-017", component]]);
  write(component, original);
  const unsafeRender = "client/src/features/orders/ui/components/unsafe-render.tsx";
  write(unsafeRender, `import type { ReactElement } from "react";

export function UnsafeRender(): ReactElement {
  return <span>{Math.random()}</span>;
}
`);
  result = analyze(["lint", "--eslint-only"], 1);
  assert.deepEqual(result.diagnostics.map(({ ruleId, location }) => [ruleId, location.file]),
    [["REACT-012", unsafeRender]]);
  assert.equal(result.diagnostics[0].certainty, "static-approximation");
  fs.rmSync(path.join(consumer, unsafeRender));
  clean();
  console.log("PASS framework boundary, React hook and compiler-analysis violations are detected, corrected code is clean");

  write("change.request.json", JSON.stringify({ kind: "add-feature", feature: "billing" }));
  const plan = command(["plan", "change.request.json", "--save", "change.plan.json"]);
  assert.equal(plan.status, "reviewable");
  assert.equal(command(["validate-plan", "change.plan.json"]).valid, true);
  assert.equal(command(["apply", "change.plan.json", "--dry-run"]).ok, true);
  assert.equal(fs.existsSync(path.join(consumer, "client/src/features/billing")), false);
  assert.equal(command(["apply", "change.plan.json"]).ok, true);
  assert.equal(fs.readFileSync(path.join(consumer, component), "utf8"), original);
  clean();
  run(npm, ["run", "build"]);
  run(npm, ["test"]);
  run(npm, ["run", "test:e2e"]);
  console.log("PASS structural change through installed CLI preserves the working React app");

  const installedModules = path.join(consumer, "node_modules");
  const { createSeedDesign } = await import(pathToFileURL(
    consumerRequire.resolve("@repoatlas/analyzer/architecture")).href);
  consumer = path.join(scratch, "custom-paths");
  fs.mkdirSync(consumer);
  run("git", ["init", "--quiet"]);
  const design = createSeedDesign({ runtime: "react-vite", featureNames: ["orders", "billing"],
    applications: { client: { kind: "react-client", root: "web/client" } },
    architecture: { layers: { domain: "business", application: "logic", ui: "presentation" },
      extensions: { "backend-integration": true, "client-state": true },
      decisions: { "use-case-organization": "read-write" } },
    selection: { examples: [{ id: "inventory-reservation", owner: "orders" }] },
  });
  write("design.json", JSON.stringify(design));
  const customPreview = command(["seed", "--design", "design.json", "--dry-run"]);
  assert.equal(fs.existsSync(path.join(consumer, "client")), false);
  assert.deepEqual(command(["seed", "--design", "design.json"]).projection, customPreview.projection);
  // This variation reuses the independently installed stack, with another source tree.
  fs.symlinkSync(installedModules, path.join(consumer, "node_modules"), "junction");
  assert.match(fs.readFileSync(path.join(consumer, "web/client/src/features/orders/index.ts"), "utf8"), /reserveStock/);
  clean();
  run(npm, ["run", "build"]);
  run(npm, ["test"]);
  run(npm, ["run", "test:e2e"]);
  console.log("PASS packaged seed with multiple features, custom paths/layers, extensions and a selected domain example");
  passed = true;
  console.log("React consumer acceptance passed.");
} finally {
  if (process.env.REPOATLAS_ACCEPTANCE_KEEP === "1" || !passed) {
    console.log(`Consumer and evidence retained at ${scratch}`);
  } else fs.rmSync(scratch, { recursive: true, force: true });
}
