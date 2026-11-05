import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertSeedProviderOutcome } from "./fixtures/seed-provider-outcome.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const analyzerRequire = createRequire(path.join(repository, "packages/analyzer/package.json"));
const { parse: parseYaml, stringify: stringifyYaml } = analyzerRequire("yaml");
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

function clean(root, projection, operations = []) {
  const result = command(root, ["check"]);
  assertSeedProviderOutcome(result, { root, projections: [projection], operations });
}

function setRule(root, ruleId, control) {
  const configPath = path.join(root, ".repoatlas/config.yaml");
  const config = parseYaml(fs.readFileSync(configPath, "utf8"));
  config.tooling.rules ??= {};
  if (control === null) delete config.tooling.rules[ruleId];
  else config.tooling.rules[ruleId] = control;
  fs.writeFileSync(configPath, stringifyYaml(config));
}

function snapshotFiles(root, ignoredPaths = new Set()) {
  const snapshot = new Map();
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(target);
      else {
        const relative = path.relative(root, target);
        if (![...ignoredPaths].some((ignored) => relative === ignored || relative.startsWith(`${ignored}/`))) {
          snapshot.set(relative, fs.readFileSync(target));
        }
      }
    }
  };
  visit(root);
  return snapshot;
}

try {
  fs.mkdirSync(consumer);
  run("git", ["init", "--quiet"]);
  const seed = command(consumer, ["seed", "--feature", "orders"]);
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
  clean(consumer, seed.projection);
  run(npm, ["run", "build"]);
  console.log("PASS installed React seed imports the generated global stylesheet and builds");

  {
    const { analyzeRepository } = await import(pathToFileURL(installedRequire.resolve("@repoatlas/analyzer")).href);
    const projectFile = path.join(consumer, "client/tsconfig.json");
    const originalProject = fs.readFileSync(projectFile, "utf8");
    const originalBootstrap = fs.readFileSync(path.join(consumer, bootstrap), "utf8");
    const project = JSON.parse(originalProject);
    project.compilerOptions = { ...project.compilerOptions,
      baseUrl: "..", paths: { "@/*": ["./client/src/*"], "@client/*": ["./client/*"] } };
    fs.writeFileSync(projectFile, JSON.stringify(project));
    const aliasedBootstrap = originalBootstrap.replace("@/shared/ui/styles/globals.css", "@client/src/shared/ui/styles/globals.css");
    write(consumer, bootstrap, aliasedBootstrap);
    const aliasResult = await analyzeRepository({ root: consumer, command: "repo" });
    assert.deepEqual(aliasResult.errors, []);
    assert.deepEqual(aliasResult.diagnostics.filter(({ ruleId }) => ["STYLE-005", "STYLE-006"].includes(ruleId)), []);
    const probe = "client/src/app/layout/style-probe.ts";
    write(consumer, bootstrap, aliasedBootstrap.replace(/^import ["']@client\/src\/shared\/ui\/styles\/globals\.css["'];?\s*$/m, ""));
    write(consumer, probe, 'import "@client/src/shared/ui/styles/globals.css";\n');
    const invalidAliasResult = await analyzeRepository({ root: consumer, command: "repo" });
    assert.deepEqual(invalidAliasResult.errors, []);
    for (const ruleId of ["STYLE-005", "STYLE-006"]) {
      assert.ok(invalidAliasResult.diagnostics.some((entry) => entry.ruleId === ruleId), `${ruleId} must still reject an alias import outside the bootstrap`);
    }
    fs.rmSync(path.join(consumer, probe));
    fs.writeFileSync(projectFile, originalProject);
    write(consumer, bootstrap, originalBootstrap);
    console.log("PASS installed analyzer resolves secondary TypeScript style aliases and retains bootstrap enforcement");
  }

  const noStyles = path.join(scratch, "no-global-styles");
  fs.mkdirSync(noStyles);
  fs.symlinkSync(modules, path.join(noStyles, "node_modules"), "junction");
  run("git", ["init", "--quiet"], noStyles);
  write(noStyles, "design.json", JSON.stringify(createSeedDesign({
    featureNames: ["orders"], architecture: { extensions: { "global-styles": false } },
  })));
  const noStylesSeed = command(noStyles, ["seed", "--design", "design.json"]);
  assert.equal(fs.existsSync(path.join(noStyles, globals)), false);
  assert.doesNotMatch(fs.readFileSync(path.join(noStyles, bootstrap), "utf8"), /globals\.css/);
  clean(noStyles, noStylesSeed.projection);
  const legacyStylesheet = "client/src/app.css";
  const legacyStylesheetBytes = Buffer.from(".app { color: navy; }\n");
  write(noStyles, legacyStylesheet, legacyStylesheetBytes);
  const bootstrapBytes = Buffer.from(`${fs.readFileSync(path.join(noStyles, bootstrap), "utf8")}import "../app.css";\n`);
  write(noStyles, bootstrap, bootstrapBytes);

  write(noStyles, "configure-global-styles.request.json", JSON.stringify({
    kind: "configure-architecture",
    scope: { kind: "application", applicationId: "client" },
    extensions: { "global-styles": true },
    decisions: { "global-style-organization": "split" },
  }));
  const enableStylePlan = command(noStyles, ["plan", "configure-global-styles.request.json", "--save", "configure-global-styles.plan.json"]);
  assert.equal(enableStylePlan.status, "requires-work");
  assert.ok(enableStylePlan.tasks.length > 0, "style activation retains manual cascade and import work");
  assert.ok(enableStylePlan.operations.length > 0);
  assert.equal(enableStylePlan.contractTransition.id, "global-styles");
  assert.equal(enableStylePlan.contractTransition.analysis, "not-run");
  const observedStylePaths = new Set(enableStylePlan.preconditions.map(({ path: observedPath }) => observedPath));
  assert.ok(observedStylePaths.has(legacyStylesheet), "off-target CSS must be a freshness precondition");
  assert.ok(observedStylePaths.has(bootstrap), "the importing bootstrap must be a freshness precondition");
  assert.ok(enableStylePlan.impact.imports.some((entry) => entry.path === bootstrap && entry.target === legacyStylesheet),
    "the plan impact must identify the bootstrap import to existing CSS");
  const transitionTaskFiles = new Set(enableStylePlan.contractTransition.tasks.flatMap((task) => task.files ?? []));
  assert.ok(transitionTaskFiles.has(legacyStylesheet), "manual transition tasks must name the existing stylesheet");
  assert.ok(transitionTaskFiles.has(bootstrap), "manual transition tasks must name its importer");
  assert.ok(enableStylePlan.operations.every((operation) => operation.kind === "update-config" ||
    operation.kind === "create-directory" || (operation.kind === "create-file" && operation.path === globals)),
  "style activation creates only the required globals.css and parent directories while updating configuration");
  write(noStyles, legacyStylesheet, ".app { color: maroon; }\n");
  assert.equal(command(noStyles, ["validate-plan", "configure-global-styles.plan.json"], 1).valid, false,
    "editing an observed stylesheet after planning must invalidate the saved plan");
  write(noStyles, legacyStylesheet, legacyStylesheetBytes);
  assert.equal(command(noStyles, ["validate-plan", "configure-global-styles.plan.json"]).valid, true,
    "restoring the observed stylesheet restores plan freshness");
  const beforeStylePreview = snapshotFiles(noStyles, new Set(["configure-global-styles.plan.json"]));
  const stylePreview = command(noStyles, ["apply", "configure-global-styles.plan.json", "--dry-run"]);
  assert.equal(stylePreview.ok, true);
  assert.equal(stylePreview.status, "dry-run");
  assert.equal(stylePreview.verification.status, "not-run");
  assert.deepEqual(snapshotFiles(noStyles, new Set(["configure-global-styles.plan.json"])), beforeStylePreview,
    "style dry-run must leave files untouched");
  const styleApplication = command(noStyles, ["apply", "configure-global-styles.plan.json"]);
  assert.equal(styleApplication.ok, true);
  assert.equal(styleApplication.status, "requires-work");
  assert.equal(styleApplication.verification.status, "not-run");
  assert.ok(fs.existsSync(path.join(noStyles, globals)), "activation creates the required global stylesheet");
  assert.equal(fs.readFileSync(path.join(noStyles, bootstrap), "utf8").includes("globals.css"), false,
    "activation leaves bootstrap imports for the reported semantic work");
  const enabledStyleFiles = snapshotFiles(noStyles, new Set(["configure-global-styles.plan.json", ".repoatlas/changes"]));
  for (const [relative, contents] of beforeStylePreview) {
    if (relative === ".repoatlas/config.yaml") continue;
    assert.deepEqual(enabledStyleFiles.get(relative), contents, `style activation must preserve ${relative}`);
  }
  assert.ok(enabledStyleFiles.has(globals));
  assert.deepEqual(fs.readFileSync(path.join(noStyles, legacyStylesheet)), legacyStylesheetBytes,
    "applying the style transition must preserve existing off-target CSS bytes");
  assert.deepEqual(fs.readFileSync(path.join(noStyles, bootstrap)), bootstrapBytes,
    "applying the style transition must preserve existing bootstrap import bytes");
  const enabledStyleConfig = parseYaml(fs.readFileSync(path.join(noStyles, ".repoatlas/config.yaml"), "utf8"));
  assert.equal(enabledStyleConfig.applications.client.architecture.extensions["global-styles"], true);
  assert.equal(enabledStyleConfig.applications.client.architecture.decisions["global-style-organization"], "split");
  const styleDiagnostics = check(noStyles, 1);
  assert.ok(styleDiagnostics.some(({ ruleId, location }) => ruleId === "STYLE-005" && location.file === bootstrap),
    "the installed checker must continue to report the uncompleted bootstrap integration");
  assert.ok(styleDiagnostics.some(({ ruleId, location }) => ruleId === "STYLE-001" && location.file === legacyStylesheet),
    "existing off-target CSS remains visible for manual placement review");
  const repeatedStyleApplication = command(noStyles, ["apply", "configure-global-styles.plan.json"]);
  assert.equal(repeatedStyleApplication.ok, true);
  assert.equal(repeatedStyleApplication.status, "requires-work");
  assert.equal(repeatedStyleApplication.alreadyApplied, true);
  assert.equal(repeatedStyleApplication.verification.status, "not-run");
  console.log("PASS installed style configuration creates required globals while preserving semantic import work");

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

  write(split, "disable-global-styles.request.json", JSON.stringify({
    kind: "configure-architecture",
    scope: { kind: "application", applicationId: "client" },
    extensions: { "global-styles": false },
  }));
  const disableStylePlan = command(split, ["plan", "disable-global-styles.request.json", "--save", "disable-global-styles.plan.json"]);
  assert.equal(disableStylePlan.status, "requires-work");
  assert.ok(disableStylePlan.tasks.length > 0, "style deactivation retains manual cascade and import review");
  assert.ok(disableStylePlan.operations.length > 0);
  assert.ok(disableStylePlan.operations.every((operation) => operation.kind === "update-config"),
    "turning styles off updates configuration and preserves all existing style files");
  const beforeDisableStyle = snapshotFiles(split, new Set(["disable-global-styles.plan.json"]));
  const beforeDisableStyleFiles = snapshotFiles(split, new Set(["disable-global-styles.plan.json", ".repoatlas/changes"]));
  const disableStylePreview = command(split, ["apply", "disable-global-styles.plan.json", "--dry-run"]);
  assert.equal(disableStylePreview.ok, true);
  assert.equal(disableStylePreview.status, "dry-run");
  assert.deepEqual(snapshotFiles(split, new Set(["disable-global-styles.plan.json"])), beforeDisableStyle);
  const disableStyleApplication = command(split, ["apply", "disable-global-styles.plan.json"]);
  assert.equal(disableStyleApplication.ok, true);
  assert.equal(disableStyleApplication.status, "requires-work");
  assert.equal(disableStyleApplication.verification.status, "not-run");
  const disabledStyleConfig = parseYaml(fs.readFileSync(path.join(split, ".repoatlas/config.yaml"), "utf8"));
  assert.equal(disabledStyleConfig.applications.client.architecture.extensions["global-styles"], false);
  assert.equal(disabledStyleConfig.applications.client.architecture.decisions["global-style-organization"], null,
    "disabling global styles retires the selected organization decision");
  assert.ok(fs.existsSync(path.join(split, globals)));
  for (const fragment of ["reset.css", "tokens.css"]) {
    assert.ok(fs.existsSync(path.join(split, "client/src/shared/ui/styles", fragment)));
  }
  const afterDisableStyle = snapshotFiles(split, new Set(["disable-global-styles.plan.json", ".repoatlas/changes"]));
  assert.deepEqual([...afterDisableStyle.keys()].sort(), [...beforeDisableStyleFiles.keys()].sort());
  for (const [relative, contents] of beforeDisableStyleFiles) {
    if (relative === ".repoatlas/config.yaml") continue;
    assert.deepEqual(afterDisableStyle.get(relative), contents, `disabling global styles must preserve ${relative}`);
  }
  const disabledStyleDiagnostics = check(split, 1);
  assert.deepEqual(disabledStyleDiagnostics
    .filter(({ ruleId, location }) => ruleId === "STYLE-001" && [globals, "client/src/shared/ui/styles/reset.css", "client/src/shared/ui/styles/tokens.css"].includes(location.file))
    .map(({ location }) => location.file)
    .sort(), ["client/src/shared/ui/styles/reset.css", "client/src/shared/ui/styles/tokens.css", globals].sort(),
  "the installed checker reports preserved global CSS that still needs manual placement review after deactivation");
  console.log("PASS disabling global styles retires the decision, preserves CSS, and reports manual placement work");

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
  write(consumer, "add-billing.request.json", JSON.stringify({ kind: "add-feature", feature: "billing",
    scope: { kind: "application", applicationId: "client" } }));
  const change = command(consumer, ["plan", "add-billing.request.json", "--save", "add-billing.plan.json"]);
  assert.equal(change.status, "reviewable");
  assert.equal(command(consumer, ["apply", "add-billing.plan.json"]).ok, true);
  clean(consumer, seed.projection, change.operations);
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
  clean(consumer, seed.projection, change.operations);
  console.log("PASS installed checker enforces selector scope, ownership, global import ownership and bootstrap loading");
  passed = true;
  console.log("Style consumer acceptance passed.");
} finally {
  if (process.env.REPOATLAS_ACCEPTANCE_KEEP === "1" || !passed) {
    console.log(`Consumer and evidence retained at ${scratch}`);
  } else fs.rmSync(scratch, { recursive: true, force: true });
}
