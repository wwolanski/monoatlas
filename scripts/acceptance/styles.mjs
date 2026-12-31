import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertSeedProviderOutcome } from "./fixtures/seed-provider-outcome.mjs";
import { repositoryModelConfig } from "./fixtures/repository-model.mjs";
import { packageArchive } from "./package-archive.mjs";
import { loadSeedConfiguration, updateSeedConfiguration } from "./fixtures/seeded-configuration.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-styles-acceptance-"));
const consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const node = process.execPath;
let cli = path.join(repository, "packages/cli/bin/matlas.js");
let configApi;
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

function writeAt(root, name, content) {
  const filename = path.join(root, name);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, content);
  return filename;
}

function command(root, args, status = 0) {
  return JSON.parse(run(node, [cli, ...args, "--format", "json", "--full"], root, status));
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
  updateSeedConfiguration(configApi, root, (config) => {
    config.tooling.rules ??= {};
    if (control === null) delete config.tooling.rules[ruleId];
    else config.tooling.rules[ruleId] = control;
  });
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

  const tarballs = ["analyzer", "cli"].map(name => packageArchive(name, scratch).filename);
  const sha256 = (filename) => createHash("sha256").update(fs.readFileSync(filename)).digest("hex");
  console.log(JSON.stringify({ event: "installed-style-acceptance-artifacts",
    analyzerSha256: sha256(tarballs[0]), cliSha256: sha256(tarballs[1]) }));
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs]);
  cli = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
  const installedRequire = createRequire(path.join(consumer, "package.json"));
  configApi = installedRequire("@monoatlas/analyzer/config");
  const { createSeedDesign } = await import(pathToFileURL(
    installedRequire.resolve("@monoatlas/analyzer/architecture")).href);
  const modules = path.join(consumer, "node_modules");
  clean(consumer, seed.projection);
  run(npm, ["run", "build"]);
  console.log("PASS installed React seed imports the generated global stylesheet and builds");

  {
    const { analyzeRepository } = await import(pathToFileURL(installedRequire.resolve("@monoatlas/analyzer")).href);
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

  {
    const dualOwner = path.join(scratch, "dual-owner-styles");
    fs.mkdirSync(dualOwner);
    run("git", ["init", "--quiet"], dualOwner);
    const dualConfig = repositoryModelConfig({
      apps: [
        { id: "client", workspaceId: "client", root: "apps/client", units: ["orders", "billing"] },
        { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["orders", "billing"] },
      ],
      servers: [], packages: [], unmanaged: [],
    });
    dualConfig.tooling.tools.knip.enabled = false;
    const moduleExtensions = ["ts", "tsx", "mts", "cts"];
    const projectPaths = ["apps/client/tsconfig.json", "apps/admin/tsconfig.json"];
    dualConfig.tooling.typescript.manifest = ["client", "admin"].flatMap((applicationId) =>
      moduleExtensions.map((extension) => `apps/${applicationId}/src/**/*.${extension}`));
    dualConfig.tooling.typescript.defaultProjectFiles = [];
    dualConfig.tooling.typescript.projects = projectPaths;
    dualConfig.tooling.typescript.lintProject = null;
    dualConfig.tooling.tools.typecheck.projects = projectPaths;
    for (const [applicationId, alias] of [["client", "@client"], ["admin", "@admin"]]) {
      dualConfig.applications[applicationId].architecture.decisions["global-style-organization"] = "split";
      dualConfig.applications[applicationId].rules = {
        "IMPORT-001": { enabled: true, severity: null, exceptions: [], options: {} },
        "IMPORT-002": { enabled: true, severity: null, exceptions: [], options: {
          canonicalAlias: alias, relativePolicy: "allow-within-module",
        } },
      };
      const appRoot = `apps/${applicationId}`;
      writeAt(dualOwner, `${appRoot}/package.json`, JSON.stringify({ name: `@acceptance/${applicationId}`, private: true, type: "module",
        dependencies: { react: "^19.0.0", "react-dom": "^19.0.0" } }));
      const paths = { [`${alias}/*`]: ["./src/*"] };
      writeAt(dualOwner, `${appRoot}/tsconfig.json`, JSON.stringify({ compilerOptions: {
        baseUrl: ".", paths, module: "ESNext", moduleResolution: "bundler", target: "ESNext",
        jsx: "react-jsx", noEmit: true,
      }, include: ["src/**/*.ts", "src/**/*.tsx", "src/**/*.mts", "src/**/*.cts"] }));
      writeAt(dualOwner, `${appRoot}/src/app/main.ts`, `import "${alias}/shared/ui/styles/globals.css";\n`);
      writeAt(dualOwner, `${appRoot}/src/shared/ui/styles/globals.css`,
        `@import "${alias}/shared/ui/styles/tokens.css";\n:root { color-scheme: light; }\n`);
      writeAt(dualOwner, `${appRoot}/src/shared/ui/styles/tokens.css`, ":root { --space: 1rem; }\n");
      for (const unit of ["orders", "billing"]) {
        writeAt(dualOwner, `${appRoot}/src/features/${unit}/domain/model.ts`, `export const ${unit}Model = true;\n`);
        writeAt(dualOwner, `${appRoot}/src/features/${unit}/index.ts`, `export { ${unit}Model } from "./domain/model.js";\n`);
      }
      writeAt(dualOwner, `${appRoot}/src/features/orders/domain/imports.ts`, [
        `import "${alias}/features/orders/domain/model.js";`,
        'import "./model.js";',
        "export {};",
        "",
      ].join("\n"));
      writeAt(dualOwner, `${appRoot}/src/features/orders/ui/components/model.ts`, "export const uiModel = true;\n");
      writeAt(dualOwner, `${appRoot}/src/features/orders/ui/components/ordering.tsx`, [
        'import React from "react";',
        "",
        `import { ordersModel } from "${alias}/features/orders/domain/model.js";`,
        "",
        'import "./model.js";',
        "",
        "export const orderedImports = [React, ordersModel];",
        "",
      ].join("\n"));
    }
    writeAt(dualOwner, "package.json", JSON.stringify({ name: "monoatlas-dual-owner-styles", private: true, type: "module",
      workspaces: ["apps/client", "apps/admin"] }));
    writeAt(dualOwner, ".monoatlas/config.yaml", JSON.stringify(dualConfig, null, 2));
    fs.symlinkSync(modules, path.join(dualOwner, "node_modules"), "junction");
    const dualPositive = command(dualOwner, ["check"], 1);
    assert.deepEqual(dualPositive.errors, []);
    assert.deepEqual(dualPositive.diagnostics.filter(({ ruleId }) => ["STYLE-005", "STYLE-006"].includes(ruleId)), []);
    assert.equal(dualPositive.status, "unknown",
      "the fixture's aggregate check is unknown because unrelated optional/disabled checks have unknown coverage");
    const positiveRecords = dualPositive.execution.records;
    for (const applicationId of ["client", "admin"]) {
      const prefix = `apps/${applicationId}/src/features/`;
      const ownerFindings = dualPositive.diagnostics.filter(({ ruleId, location }) =>
        ["IMPORT-001", "IMPORT-002", "import-x/order"].includes(ruleId) && location.file.startsWith(prefix));
      assert.deepEqual(ownerFindings, [], `${applicationId} accepts mapped emitted extensions, same-feature relative imports and import grouping`);
      const eslintRecord = positiveRecords.find((record) => record.executor?.provider === "eslint" &&
        record.owner?.applicationId === applicationId && record.status === "completed" &&
        record.scope?.coverage === "observed");
      assert.ok(eslintRecord, `${applicationId} ESLint execution must be completed with observed file coverage`);
      for (const file of [
        `apps/${applicationId}/src/features/orders/domain/imports.ts`,
        `apps/${applicationId}/src/features/orders/ui/components/ordering.tsx`,
      ]) {
        assert.ok(eslintRecord.scope.paths.includes(file), `${applicationId} ESLint must observe ${file}`);
      }
      for (const ruleId of ["STYLE-005", "STYLE-006"]) {
        assert.ok(positiveRecords.some((record) => record.ruleId === ruleId &&
          record.owner?.applicationId === applicationId && record.status === "completed" &&
          record.scope?.coverage === "observed"), `${applicationId} must have observed completed ${ruleId} evidence`);
      }
    }
    const unknownRules = [...new Set(positiveRecords.filter((record) => record.scope?.coverage === "unknown")
      .map((record) => record.ruleId ?? record.executor?.ruleId ?? record.executor?.rule))].sort();
    assert.ok(unknownRules.length > 0, "the aggregate unknown status must have explicit out-of-scope coverage causes");
    assert.ok(!unknownRules.some((ruleId) => ["IMPORT-001", "IMPORT-002", "STYLE-005", "STYLE-006", "import-x/order"].includes(ruleId)),
      "the scoped import and style controls must not be among the unknown-coverage causes");

    for (const [applicationId, alias] of [["client", "@client"], ["admin", "@admin"]]) {
      writeAt(dualOwner, `apps/${applicationId}/src/features/orders/domain/imports.ts`, [
        `import "${alias}/features/orders/domain/model.js";`,
        'import "./model.js";',
        `import "${alias}/features/orders/domain/model";`,
        'import "../../billing/domain/model.js";',
        "export {};",
        "",
      ].join("\n"));
      writeAt(dualOwner, `apps/${applicationId}/src/features/orders/ui/components/ordering.tsx`, [
        `import { ordersModel } from "${alias}/features/orders/domain/model.js";`,
        "",
        'import React from "react";',
        "",
        'import "./model.js";',
        "",
        "export const orderedImports = [React, ordersModel];",
        "",
      ].join("\n"));
    }

    const adminBootstrap = "apps/admin/src/app/main.ts";
    const adminBootstrapFile = path.join(dualOwner, adminBootstrap);
    fs.writeFileSync(adminBootstrapFile, fs.readFileSync(adminBootstrapFile, "utf8")
      .replace(/^import ["']@admin\/shared\/ui\/styles\/globals\.css["'];?\s*\n/m, ""));
    const styleProbes = new Map();
    for (const [applicationId, alias] of [["client", "@client"], ["admin", "@admin"]]) {
      const file = `apps/${applicationId}/src/app/layout/style-probe.ts`;
      styleProbes.set(applicationId, file);
      writeAt(dualOwner, file, `import "${alias}/shared/ui/styles/globals.css";\nexport {};\n`);
    }
    const dualNegative = command(dualOwner, ["check"], 1);
    assert.deepEqual(dualNegative.errors, []);
    const negativeRecords = dualNegative.execution.records;
    assert.ok(dualNegative.diagnostics.some(({ ruleId, location }) =>
      ruleId === "STYLE-005" && location.file === adminBootstrap), "the admin bootstrap must load its own mapped global entry");
    for (const [applicationId, file] of styleProbes) {
      assert.ok(dualNegative.diagnostics.some(({ ruleId, location }) =>
        ruleId === "STYLE-006" && location.file === file), `${applicationId} must reject loading its global entry outside its bootstrap`);
    }
    for (const [applicationId, alias] of [["client", "@client/"], ["admin", "@admin/"]]) {
      const file = `apps/${applicationId}/src/features/orders/domain/imports.ts`;
      const owned = dualNegative.diagnostics.filter(({ ruleId, location }) =>
        ["IMPORT-001", "IMPORT-002"].includes(ruleId) && location.file === file);
      assert.ok(owned.some(({ ruleId }) => ruleId === "IMPORT-001"), `${applicationId} must reject a mapped import without its emitted suffix`);
      assert.ok(owned.some(({ ruleId, message }) => ruleId === "IMPORT-002" && message.includes(alias)),
        `${applicationId} must report cross-feature relative imports with its canonical alias`);
      const orderingFile = `apps/${applicationId}/src/features/orders/ui/components/ordering.tsx`;
      assert.ok(dualNegative.diagnostics.some(({ ruleId, location }) =>
        ruleId === "import-x/order" && location.file === orderingFile), `${applicationId} must reject internal imports before external imports`);
      const eslintRecord = negativeRecords.find((record) => record.executor?.provider === "eslint" &&
        record.owner?.applicationId === applicationId && record.status === "completed" &&
        record.scope?.coverage === "observed");
      assert.ok(eslintRecord, `${applicationId} negative ESLint execution must remain completed with observed file coverage`);
      for (const file of [
        `apps/${applicationId}/src/features/orders/domain/imports.ts`,
        `apps/${applicationId}/src/features/orders/ui/components/ordering.tsx`,
      ]) assert.ok(eslintRecord.scope.paths.includes(file), `${applicationId} negative ESLint must observe ${file}`);
      for (const ruleId of ["STYLE-005", "STYLE-006"]) {
        assert.ok(negativeRecords.some((record) => record.ruleId === ruleId &&
          record.owner?.applicationId === applicationId && record.status === "completed" &&
          record.scope?.coverage === "observed"), `${applicationId} negative check must have observed completed ${ruleId} evidence`);
      }
    }
    assert.equal(negativeRecords.some((record) => record.status === "failed" || record.status === "error"), false,
      "scoped owner controls must not contain failed/error execution records");
    console.log(JSON.stringify({ event: "installed-dual-owner-style-import-evidence",
      owners: ["client", "admin"], aggregateStatus: dualPositive.status, aggregateExit: 1,
      completedObserved: ["IMPORT-001", "IMPORT-002", "import-x/order via owner ESLint file coverage", "STYLE-005", "STYLE-006"],
      positive: "mapped .js and same-feature relative imports accepted; valid ordering; owner styles accepted",
      negative: "mapped alias missing suffix, cross-feature relative import with owner canonicalAlias guidance, swapped ordering, missing admin bootstrap, and non-bootstrap global imports for both owners diagnosed",
      unknownCoverageOutsideScope: unknownRules,
      limits: ["The fixture's broad check remains unknown; this is not a full repository check pass.",
        "IMPORT rule execution is evidenced by explicit per-application options, observed owner ESLint runs covering the fixture files, and paired positive/negative diagnostics; execution records do not emit per-rule IMPORT/order records."] }));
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
  const beforeStyleConfig = JSON.parse(JSON.stringify(loadSeedConfiguration(configApi, noStyles).authored));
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
  const configOperations = enableStylePlan.operations.filter((operation) => operation.kind === "update-config");
  const configOperationPaths = configOperations.flatMap((operation) => [operation.path,
    ...(operation.configurationFiles ?? []).map(({ path: configPath }) => configPath)]);
  assert.deepEqual(configOperationPaths, [".monoatlas/config.yaml", ".monoatlas/config/applications/client.yaml"],
    "style activation may update only the root configuration and its targeted client application file");
  const enabledStyleFiles = snapshotFiles(noStyles, new Set(["configure-global-styles.plan.json", ".monoatlas/changes"]));
  for (const [relative, contents] of beforeStylePreview) {
    if (configOperationPaths.includes(relative)) continue;
    assert.deepEqual(enabledStyleFiles.get(relative), contents, `style activation must preserve ${relative}`);
  }
  const expectedStyleConfig = JSON.parse(JSON.stringify(beforeStyleConfig));
  expectedStyleConfig.applications.client.architecture.extensions ??= {};
  expectedStyleConfig.applications.client.architecture.decisions ??= {};
  expectedStyleConfig.applications.client.architecture.extensions["global-styles"] = true;
  expectedStyleConfig.applications.client.architecture.decisions["global-style-organization"] = "split";
  assert.deepEqual(loadSeedConfiguration(configApi, noStyles).authored, expectedStyleConfig,
    "the authorized client config update must change only the requested style extension and organization decision");
  assert.ok(enabledStyleFiles.has(globals));
  assert.deepEqual(fs.readFileSync(path.join(noStyles, legacyStylesheet)), legacyStylesheetBytes,
    "applying the style transition must preserve existing off-target CSS bytes");
  assert.deepEqual(fs.readFileSync(path.join(noStyles, bootstrap)), bootstrapBytes,
    "applying the style transition must preserve existing bootstrap import bytes");
  const enabledStyleConfig = loadSeedConfiguration(configApi, noStyles).authored;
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
    selection: { starters: true },
  })));
  command(split, ["seed", "--design", "design.json"]);
  const seededClientPackage = JSON.parse(fs.readFileSync(path.join(split, "client/package.json"), "utf8"));
  const seededTestDependencies = ["@playwright/test", "@testing-library/user-event"].map((name) => {
    const version = seededClientPackage.devDependencies?.[name];
    assert.equal(typeof version, "string", `the seeded client must declare ${name}`);
    return `${name}@${version}`;
  });
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...seededTestDependencies]);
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
  const beforeDisableStyleFiles = snapshotFiles(split, new Set(["disable-global-styles.plan.json", ".monoatlas/changes"]));
  const beforeDisableStyleConfig = JSON.parse(JSON.stringify(loadSeedConfiguration(configApi, split).authored));
  const disableStylePreview = command(split, ["apply", "disable-global-styles.plan.json", "--dry-run"]);
  assert.equal(disableStylePreview.ok, true);
  assert.equal(disableStylePreview.status, "dry-run");
  assert.deepEqual(snapshotFiles(split, new Set(["disable-global-styles.plan.json"])), beforeDisableStyle);
  const disableStyleApplication = command(split, ["apply", "disable-global-styles.plan.json"]);
  assert.equal(disableStyleApplication.ok, true);
  assert.equal(disableStyleApplication.status, "requires-work");
  assert.equal(disableStyleApplication.verification.status, "not-run");
  const disabledStyleConfig = loadSeedConfiguration(configApi, split).authored;
  assert.equal(disabledStyleConfig.applications.client.architecture.extensions["global-styles"], false);
  assert.equal(disabledStyleConfig.applications.client.architecture.decisions["global-style-organization"], null,
    "disabling global styles retires the selected organization decision");
  assert.ok(fs.existsSync(path.join(split, globals)));
  for (const fragment of ["reset.css", "tokens.css"]) {
    assert.ok(fs.existsSync(path.join(split, "client/src/shared/ui/styles", fragment)));
  }
  const disableConfigOperationPaths = disableStylePlan.operations.flatMap((operation) =>
    operation.kind === "update-config" ? [operation.path,
      ...(operation.configurationFiles ?? []).map(({ path: configPath }) => configPath)] : []);
  assert.deepEqual(disableConfigOperationPaths, [".monoatlas/config.yaml", ".monoatlas/config/applications/client.yaml"],
    "style deactivation may update only the root configuration and its targeted client application file");
  const afterDisableStyle = snapshotFiles(split, new Set(["disable-global-styles.plan.json", ".monoatlas/changes"]));
  assert.deepEqual([...afterDisableStyle.keys()].sort(), [...beforeDisableStyleFiles.keys()].sort());
  for (const [relative, contents] of beforeDisableStyleFiles) {
    if (disableConfigOperationPaths.includes(relative)) continue;
    assert.deepEqual(afterDisableStyle.get(relative), contents, `disabling global styles must preserve ${relative}`);
  }
  const expectedDisabledStyleConfig = JSON.parse(JSON.stringify(beforeDisableStyleConfig));
  expectedDisabledStyleConfig.applications.client.architecture.extensions ??= {};
  expectedDisabledStyleConfig.applications.client.architecture.decisions ??= {};
  expectedDisabledStyleConfig.applications.client.architecture.extensions["global-styles"] = false;
  expectedDisabledStyleConfig.applications.client.architecture.decisions["global-style-organization"] = null;
  assert.deepEqual(loadSeedConfiguration(configApi, split).authored, expectedDisabledStyleConfig,
    "the authorized client config update may only disable global styles and retire its organization decision");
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
  if (process.env.MONOATLAS_ACCEPTANCE_KEEP === "1" || !passed) {
    console.log(`Consumer and evidence retained at ${scratch}`);
  } else fs.rmSync(scratch, { recursive: true, force: true });
}
