import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { packageArchive } from "./package-archive.mjs";

import { repositoryModelConfig } from "./fixtures/repository-model.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-quality-knip-"));
const consumer = path.join(scratch, "consumer");
const fixtureRoot = path.join(scratch, "fixture");
const vitestPluginRoot = path.join(scratch, "vitest-plugin");
const browserRuntimeRoot = path.join(scratch, "browser-runtime-canonical");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const timeoutMs = Number(process.env.MONOATLAS_ACCEPTANCE_TIMEOUT_MS ?? 180_000);
let passed = false;

function run(executable, args, cwd, acceptedStatuses = [0]) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: timeoutMs,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false" },
  });
  if (result.error) throw result.error;
  assert.ok(acceptedStatuses.includes(result.status), `${executable} ${args.join(" ")} exited ${result.status}\n${result.stdout}\n${result.stderr}`);
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function write(root, relative, contents) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}

function jsonFile(root, relative, value) {
  return write(root, relative, `${JSON.stringify(value, null, 2)}\n`);
}

function createFixture() {
  fs.mkdirSync(fixtureRoot, { recursive: true });
  jsonFile(fixtureRoot, "package.json", {
    name: "r7-installed-consumer",
    private: true,
    type: "module",
    workspaces: ["apps/*", "packages/*"],
    scripts: { check: "node tools/check.mjs" },
    dependencies: { "unused-root-runtime": "1.0.0" },
  });
  jsonFile(fixtureRoot, "apps/client/package.json", {
    name: "@r7/client",
    version: "1.0.0",
    private: true,
    type: "module",
    dependencies: { "@r7/shared": "1.0.0", "unused-client-runtime": "1.0.0" },
    devDependencies: { "test-helper": "1.0.0" },
  });
  jsonFile(fixtureRoot, "packages/shared/package.json", {
    name: "@r7/shared",
    version: "1.0.0",
    type: "module",
    main: "./dist/index.js",
    exports: { ".": "./dist/index.js" },
  });
  jsonFile(fixtureRoot, "packages/shared/tsconfig.json", {
    compilerOptions: { rootDir: "src", outDir: "dist" },
    include: ["src/**/*.js"],
  });
  jsonFile(fixtureRoot, "node_modules/test-helper/package.json", {
    name: "test-helper", version: "1.0.0", type: "module", exports: "./index.js",
  });
  write(fixtureRoot, "node_modules/test-helper/index.js", "export const test = true;\n");
  write(fixtureRoot, "tools/check.mjs", "export const check = true;\n");
  write(fixtureRoot, "tools/unused.mjs", "export const unused = true;\n");
  write(fixtureRoot, "apps/client/src/index.js", 'import { shared } from "@r7/shared";\nexport const start = shared;\n');
  write(fixtureRoot, "apps/client/src/unused.js", "export const unused = true;\n");
  write(fixtureRoot, "apps/client/src/plugins/autoloaded.js", "export const plugin = true;\n");
  write(fixtureRoot, "apps/client/tests/run.js", 'import "test-helper";\nimport "./used.js";\n');
  write(fixtureRoot, "apps/client/tests/used.js", "export const used = true;\n");
  write(fixtureRoot, "apps/client/tests/unused.js", "export const unused = true;\n");
  write(fixtureRoot, "packages/shared/src/index.js", "export const shared = true;\n");
  write(fixtureRoot, "packages/shared/src/unused.js", "export const unused = true;\n");
  write(fixtureRoot, "packages/shared/dist/index.js", "export const shared = true;\n");
  write(fixtureRoot, "packages/shared/dist/generated.js", "export const generated = true;\n");
  fs.mkdirSync(path.join(fixtureRoot, "node_modules/@r7"), { recursive: true });
  fs.symlinkSync(path.join(fixtureRoot, "packages/shared"), path.join(fixtureRoot, "node_modules/@r7/shared"), "junction");
  jsonFile(fixtureRoot, ".monoatlas/knip.json", {
    workspaces: {
      ".": { entry: ["tools/check.mjs"], project: ["tools/**/*.mjs"] },
      "apps/*": {
        entry: ["src/index.js!", "src/plugins/*.js", "tests/run.js"],
        project: ["src/**/*.js!", "tests/**/*.js"],
      },
      "packages/*": { entry: ["dist/index.js!"], project: ["src/**/*.js!"] },
    },
  });
}

function rawKnipRuntime(providersPath) {
  const require = createRequire(providersPath);
  const entry = require.resolve("knip");
  const packageRoot = path.resolve(path.dirname(entry), "..");
  const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"));
  return {
    bin: path.join(packageRoot, typeof manifest.bin === "string" ? manifest.bin : manifest.bin.knip),
    version: manifest.version,
  };
}

function installConsumer() {
  fs.mkdirSync(consumer, { recursive: true });
  jsonFile(consumer, "package.json", { name: "r7-knip-consumer", version: "1.0.0", private: true, type: "module" });
  const tarballs = ["analyzer", "cli"].map((name) => {
    const { filename } = packageArchive(name, scratch);
    assert.ok(fs.existsSync(filename), `npm pack did not create the ${name} tarball`);
    return { name, filename };
  });
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs.map(({ filename }) => filename)], consumer);
  const installedRequire = createRequire(path.join(consumer, "package.json"));
  const analyzerManifest = JSON.parse(fs.readFileSync(path.join(consumer, "node_modules/@monoatlas/analyzer/package.json"), "utf8"));
  const cliManifest = JSON.parse(fs.readFileSync(path.join(consumer, "node_modules/@monoatlas/cli/package.json"), "utf8"));
  return {
    analysisPath: installedRequire.resolve("@monoatlas/analyzer"),
    providersPath: installedRequire.resolve("@monoatlas/analyzer/providers"),
    architecturePath: installedRequire.resolve("@monoatlas/analyzer/architecture"),
    cliPath: path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js"),
    analyzerVersion: analyzerManifest.version,
    cliVersion: cliManifest.version,
  };
}

function configForMode(materializeRepositoryConfig, analysis, { eslintEnabled = false, respectGitignore } = {}) {
  const tooling = materializeRepositoryConfig({
    tooling: {
      paths: {
        source: "apps/client/src",
        features: null,
        tests: "apps/client/tests",
        packages: null,
        tsconfig: null,
      },
      typescript: { projects: [], lintProject: null },
      tools: {
        eslint: { enabled: eslintEnabled },
        typecheck: { enabled: false },
        knip: {
          enabled: true,
          config: ".monoatlas/knip.jsonc",
          project: "auto",
          analysis,
        },
      },
    },
  }).tooling;
  const config = repositoryModelConfig({
    apps: [],
    servers: [],
    packages: eslintEnabled ? [{ id: "client", workspaceId: "client", root: "apps/client",
      name: "@r7/client", capabilities: ["browser"] }] : [],
    unmanaged: [
      { id: "root", workspaceId: "root", root: ".", reason: "Repository-level Knip provider fixture." },
      ...(!eslintEnabled ? [{ id: "client", workspaceId: "client", root: "apps/client", reason: "Knip provider fixture." }] : []),
      { id: "shared", workspaceId: "shared", root: "packages/shared", reason: "Knip provider fixture." },
    ],
    tooling,
  });
  if (eslintEnabled) config.packages.client.policy.layout = "flat";
  if (respectGitignore !== undefined) config.tooling.respectGitignore = respectGitignore;
  return config;
}

function writeConsumerConfig(materializeRepositoryConfig, analysis, options) {
  jsonFile(fixtureRoot, ".monoatlas/config.yaml", configForMode(materializeRepositoryConfig, analysis, options));
}

function cliDeadCode(cliPath, acceptedStatuses = [0, 1]) {
  const result = run(process.execPath, [cliPath, "dead-code", "--format", "json", "--full"], fixtureRoot, acceptedStatuses);
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`Installed CLI dead-code did not emit JSON\n${result.stdout}\n${result.stderr}`, { cause: error });
  }
}

function assertKnipExecution(result, mode, version) {
  const record = result.execution.records.find(({ executor }) => executor.provider === "knip");
  assert.ok(record, `the installed CLI should record the Knip ${mode} run`);
  assert.equal(record.status, "completed");
  assert.equal(record.scope.coverage, "unknown");
  assert.ok(record.scope.description.includes(`Knip ${version} completed in ${mode} mode`));
}

try {
  const installed = installConsumer();
  const { analysisPath, providersPath, architecturePath, cliPath, analyzerVersion, cliVersion } = installed;
  const { analyzeRepository } = await import(pathToFileURL(analysisPath).href);
  const { runKnip } = await import(pathToFileURL(providersPath).href);
  const { materializeRepositoryConfig } = await import(pathToFileURL(architecturePath).href);
  const { version: knipVersion } = rawKnipRuntime(providersPath);
  createFixture();
  const analyze = (options = {}) => runKnip({ root: fixtureRoot, config: ".monoatlas/knip.json", project: "auto", ...options });

  const comprehensive = analyze({ analysis: { production: false, strict: false } });
  assert.ok(comprehensive.diagnostics.some(({ ruleId, location }) => ruleId === "DEAD-001" && location.file === "apps/client/tests/unused.js"));
  assert.ok(comprehensive.diagnostics.some(({ ruleId, location }) => ruleId === "DEAD-001" && location.file === "tools/unused.mjs"));
  assert.ok(comprehensive.diagnostics.some(({ ruleId, location }) => ruleId === "DEPS-001" && location.file === "package.json"));
  assert.ok(comprehensive.diagnostics.some(({ location }) => location?.file === "packages/shared/src/unused.js"));
  assert.ok(!comprehensive.diagnostics.some(({ location }) => location?.file === "packages/shared/src/index.js" || location?.file === "packages/shared/dist/generated.js"));
  assert.ok(!comprehensive.diagnostics.some(({ location }) => location?.file === "apps/client/src/plugins/autoloaded.js"));

  const ignoredAndExcepted = analyze({
    ignores: ["apps/client/tests/**"],
    ruleControls: { "DEAD-001": { exceptions: ["apps/client/src/unused.js"] } },
  });
  assert.ok(!ignoredAndExcepted.diagnostics.some(({ location }) => location?.file === "apps/client/src/unused.js" || location?.file === "apps/client/tests/unused.js"));
  assert.ok(ignoredAndExcepted.diagnostics.some(({ ruleId, location }) => ruleId === "DEAD-001" && location?.file === "packages/shared/src/unused.js"));

  // Exercise the canonical configuration reader and CLI with the installed tarballs.
  write(fixtureRoot, ".monoatlas/knip.jsonc", `// Knip accepts JSONC config files.\n${JSON.stringify(JSON.parse(fs.readFileSync(path.join(fixtureRoot, ".monoatlas/knip.json"), "utf8")), null, 2)}\n`);
  writeConsumerConfig(materializeRepositoryConfig, { production: false, strict: false });
  const cliComprehensive = cliDeadCode(cliPath);
  assert.ok(cliComprehensive.diagnostics.some(({ ruleId, location }) => ruleId === "DEAD-001" && location?.file === "apps/client/tests/unused.js"));
  assert.ok(cliComprehensive.diagnostics.some(({ location }) => location?.file === "packages/shared/src/unused.js"));
  assert.ok(!cliComprehensive.diagnostics.some(({ location }) => location?.file === "packages/shared/src/index.js" || location?.file === "packages/shared/dist/generated.js"));
  assert.ok(cliComprehensive.diagnostics.some(({ provider }) => provider.id === "knip" && provider.version === knipVersion));
  assertKnipExecution(cliComprehensive, "comprehensive", knipVersion);

  writeConsumerConfig(materializeRepositoryConfig, { production: true, strict: false });
  const cliProduction = cliDeadCode(cliPath);
  assert.ok(!cliProduction.diagnostics.some(({ location }) => location?.file === "apps/client/tests/unused.js"));
  assert.ok(cliProduction.diagnostics.some(({ ruleId, location }) => ruleId === "DEAD-001" && location?.file === "apps/client/src/unused.js"));
  assertKnipExecution(cliProduction, "production", knipVersion);

  writeConsumerConfig(materializeRepositoryConfig, { production: true, strict: true });
  const cliStrict = cliDeadCode(cliPath);
  assert.ok(!cliStrict.diagnostics.some(({ ruleId }) => ruleId === "DEPS-003"),
    "strict Knip unlisted findings remain outside the public adapter's native DEPS-003 contract");
  assertKnipExecution(cliStrict, "strict", knipVersion);

  writeConsumerConfig(materializeRepositoryConfig, { production: false });
  const partialMode = cliDeadCode(cliPath);
  assert.ok(partialMode.errors.some(({ stage, field, message }) => stage === "configuration" &&
    (/tools\.knip\.analysis\.strict/.test(field) || /analysis|strict|production/i.test(message))));
  assert.equal(partialMode.execution.records.length, 0, "partial mode must fail config validation before tool execution");

  write(fixtureRoot, "apps/client/src/suppressed.js", [
    "/* eslint-disable no-unused-vars */",
    "/* eslint no-unused-vars: off */",
    "const unused = 1;",
    "export {};",
    "",
  ].join("\n"));
  writeConsumerConfig(materializeRepositoryConfig, { production: false, strict: false }, { eslintEnabled: true });
  const lintRun = run(process.execPath, [cliPath, "lint", "--eslint-only", "--format", "json", "--full"], fixtureRoot, [0, 1]);
  const cliLint = JSON.parse(lintRun.stdout);
  assert.notEqual(lintRun.status, 0, "inline disable directives must not silence the configured lint finding");
  assert.deepEqual(cliLint.errors, []);
  assert.ok(cliLint.diagnostics.some(({ ruleId, location, message }) => ruleId === "no-unused-vars" &&
    location?.file === "apps/client/src/suppressed.js" && /unused/.test(message)));
  assert.ok(cliLint.execution.records.some(({ executor, owner, status, scope }) => executor.provider === "eslint" &&
    owner.kind === "package" && owner.packageId === "client" && status === "completed" && scope.coverage === "observed" &&
    scope.paths.includes("apps/client/src/suppressed.js")), "the declared package must have actual ESLint execution evidence");

  // Compare installed ESLint and Knip against a real Git index. Both files
  // match the same ignore rule, but only one is tracked. Include one fixable
  // ESLint issue and one unused binding so --fix also exercises unchanged
  // ignored input handling.
  run("git", ["init", "--quiet"], fixtureRoot);
  run("git", ["config", "user.email", "acceptance@monoatlas.invalid"], fixtureRoot);
  run("git", ["config", "user.name", "MonoAtlas acceptance"], fixtureRoot);
  run("git", ["add", "-A"], fixtureRoot);
  run("git", ["commit", "--quiet", "-m", "acceptance baseline"], fixtureRoot);
  const selectionTracked = "apps/client/src/selection-tracked.js";
  const selectionIgnored = "apps/client/src/selection-ignored.js";
  const selectionSource = "export function enabled(value) { if (!!value) return true; return false; }\nconst unusedSelectionValue = 1;\nexport {};\n";
  write(fixtureRoot, ".gitignore", "apps/client/src/selection-*.js\n");
  write(fixtureRoot, selectionTracked, selectionSource);
  write(fixtureRoot, selectionIgnored, selectionSource);
  run("git", ["add", "-f", selectionTracked], fixtureRoot);

  const selectionLint = (respectGitignore, fix = false) => {
    writeConsumerConfig(materializeRepositoryConfig, { production: false, strict: false }, {
      eslintEnabled: true, respectGitignore,
    });
    const result = run(process.execPath,
      [cliPath, "lint", "--eslint-only", ...(fix ? ["--fix"] : []), "--format", "json", "--full"],
      fixtureRoot, [0, 1]);
    return { status: result.status, report: JSON.parse(result.stdout) };
  };
  const originalTrackedBytes = fs.readFileSync(path.join(fixtureRoot, selectionTracked), "utf8");
  const originalIgnoredBytes = fs.readFileSync(path.join(fixtureRoot, selectionIgnored), "utf8");
  const lintWithoutGitignore = selectionLint(false);
  for (const file of [selectionTracked, selectionIgnored]) {
    assert.ok(lintWithoutGitignore.report.diagnostics.some(({ ruleId, location }) =>
      ruleId === "no-unused-vars" && location?.file === file),
    `installed ESLint without Git filtering must report ${file}`);
    assert.ok(lintWithoutGitignore.report.diagnostics.some(({ ruleId, location }) =>
      ruleId === "no-extra-boolean-cast" && location?.file === file),
    `installed ESLint without Git filtering must report the fixable issue in ${file}`);
  }
  const lintFixWithoutGitignore = selectionLint(false, true);
  assert.equal(fs.readFileSync(path.join(fixtureRoot, selectionTracked), "utf8"), originalTrackedBytes.replace("!!value", "value"));
  assert.equal(fs.readFileSync(path.join(fixtureRoot, selectionIgnored), "utf8"), originalIgnoredBytes.replace("!!value", "value"));
  assert.ok(lintFixWithoutGitignore.report.execution.records.some(({ executor, status }) => executor.provider === "eslint" && status === "completed"));

  write(fixtureRoot, selectionTracked, originalTrackedBytes);
  write(fixtureRoot, selectionIgnored, originalIgnoredBytes);
  const lintWithGitignore = selectionLint(true);
  assert.ok(lintWithGitignore.report.diagnostics.some(({ ruleId, location }) =>
    ruleId === "no-unused-vars" && location?.file === selectionTracked));
  assert.ok(!lintWithGitignore.report.diagnostics.some(({ location }) => location?.file === selectionIgnored),
    "installed ESLint with Git filtering must omit the ignored untracked source");
  const lintFixWithGitignore = selectionLint(true, true);
  assert.ok(lintFixWithGitignore.report.execution.records.some(({ executor, status }) => executor.provider === "eslint" && status === "completed"));
  assert.equal(fs.readFileSync(path.join(fixtureRoot, selectionTracked), "utf8"), originalTrackedBytes.replace("!!value", "value"),
    "--fix must update the selected tracked source");
  assert.equal(fs.readFileSync(path.join(fixtureRoot, selectionIgnored), "utf8"), originalIgnoredBytes,
    "--fix must leave the ignored source byte-for-byte unchanged");

  const deadCodeSelection = (respectGitignore) => {
    writeConsumerConfig(materializeRepositoryConfig, { production: false, strict: false }, { respectGitignore });
    return cliDeadCode(cliPath);
  };
  const deadCodeWithoutGitignore = deadCodeSelection(false);
  for (const file of [selectionTracked, selectionIgnored]) {
    assert.ok(!deadCodeWithoutGitignore.diagnostics.some(({ ruleId, location }) =>
      ruleId === "DEAD-001" && location?.file === file),
    `legacy Knip must retain its own Git exclusion behavior for ${file}`);
  }
  assertKnipExecution(deadCodeWithoutGitignore, "comprehensive", knipVersion);
  const deadCodeWithGitignore = deadCodeSelection(true);
  assert.ok(deadCodeWithGitignore.diagnostics.some(({ ruleId, location }) =>
    ruleId === "DEAD-001" && location?.file === selectionTracked));
  assert.ok(!deadCodeWithGitignore.diagnostics.some(({ location }) => location?.file === selectionIgnored),
    "installed Knip with Git filtering must omit the ignored untracked source");
  assertKnipExecution(deadCodeWithGitignore, "comprehensive", knipVersion);

  write(fixtureRoot, "apps/client/src/index.js", 'import { shared } from "@r7/shared";\nimport "./missing.js";\nexport const start = shared;\n');
  const withUnresolved = analyze();
  assert.ok(withUnresolved.diagnostics.some(({ ruleId, evidence }) => ruleId === "DEPS-004" && evidence.issueType === "unresolved"));
  assert.ok(withUnresolved.diagnostics.some(({ ruleId, evidence }) => ruleId === "DEAD-001" && evidence.issueType === "files" && evidence.item.name === "apps/client/src/unused.js"));

  const production = analyze({ analysis: { production: true, strict: false } });
  assert.ok(!production.diagnostics.some(({ location }) => location?.file === "apps/client/tests/unused.js" || location?.file === "tools/unused.mjs"));
  assert.ok(production.diagnostics.some(({ ruleId }) => ruleId === "DEPS-001"));
  const strict = analyze({ analysis: { production: true, strict: true } });
  assert.ok(!strict.diagnostics.some(({ location }) => location?.file === "apps/client/tests/unused.js"));
  assert.ok(!strict.diagnostics.some(({ ruleId }) => ruleId === "DEPS-003"));

  const staticConfig = JSON.parse(fs.readFileSync(path.join(fixtureRoot, ".monoatlas/knip.json"), "utf8"));
  write(fixtureRoot, ".monoatlas/knip.config.mjs", `export default ${JSON.stringify(staticConfig)};\n`);
  const executableConfig = analyze({ config: ".monoatlas/knip.config.mjs" });
  assert.ok(executableConfig.diagnostics.some(({ location }) => location?.file === "apps/client/src/unused.js"));

  const override = structuredClone(staticConfig);
  override.workspaces["apps/*"].entry = ["src/index.js!", "tests/run.js"];
  jsonFile(fixtureRoot, ".monoatlas/knip-entry-override.json", override);
  const overriddenEntries = analyze({ config: ".monoatlas/knip-entry-override.json" });
  assert.ok(overriddenEntries.diagnostics.some(({ ruleId, location }) => ruleId === "DEAD-001" && location.file === "apps/client/src/plugins/autoloaded.js"));

  jsonFile(vitestPluginRoot, "package.json", {
    name: "r7-installed-vitest-plugin-fixture",
    version: "1.0.0",
    private: true,
    type: "module",
    devDependencies: { vitest: "1.0.0" },
  });
  write(vitestPluginRoot, "tests/default.test.ts", "export const defaultTest = true;\n");
  write(vitestPluginRoot, "custom/run-tests.js", "export const customTest = true;\n");
  const analyzeVitestPlugin = (entry) => {
    jsonFile(vitestPluginRoot, ".monoatlas/knip.json", {
      project: ["**/*.js", "**/*.ts"],
      ...(entry === undefined ? {} : { vitest: { entry } }),
    });
    return runKnip({ root: vitestPluginRoot, config: ".monoatlas/knip.json", project: "auto" }).diagnostics
      .filter(({ ruleId }) => ruleId === "DEAD-001")
      .map(({ location }) => location.file);
  };
  const vitestDefaults = analyzeVitestPlugin();
  assert.ok(!vitestDefaults.includes("tests/default.test.ts"), "the Vitest plugin default entry must retain its test file");
  assert.ok(vitestDefaults.includes("custom/run-tests.js"), "an unrelated JavaScript test file is unused without an override");
  const vitestReplacement = analyzeVitestPlugin(["custom/**/*.js"]);
  assert.ok(vitestReplacement.includes("tests/default.test.ts"), "an explicit Vitest entry replaces the plugin default pattern");
  assert.ok(!vitestReplacement.includes("custom/run-tests.js"), "the explicit Vitest entry recognizes the custom pattern");
  const vitestUnion = analyzeVitestPlugin(["**/*.{test,test-d,spec,spec-d}.ts", "custom/**/*.js"]);
  assert.ok(!vitestUnion.includes("tests/default.test.ts"), "the explicit union restores the Vitest default test pattern");
  assert.ok(!vitestUnion.includes("custom/run-tests.js"), "the explicit union keeps the custom pattern");

  jsonFile(browserRuntimeRoot, "package.json", {
    name: "r7-installed-browser-runtime-fixture",
    version: "1.0.0",
    private: true,
    type: "module",
    workspaces: ["packages/*"],
  });
  const browserRuntimeConfig = repositoryModelConfig({
    apps: [],
    servers: [],
    packages: [{ id: "browser", workspaceId: "browser", root: "packages/browser", name: "@r7/browser", capabilities: ["browser"] }],
    unmanaged: [],
  });
  browserRuntimeConfig.tooling.paths.packages = "packages";
  browserRuntimeConfig.tooling.typescript.manifest = [];
  browserRuntimeConfig.tooling.typescript.projects = [];
  browserRuntimeConfig.tooling.typescript.lintProject = null;
  browserRuntimeConfig.tooling.tools.eslint.enabled = true;
  browserRuntimeConfig.tooling.tools.typecheck.enabled = false;
  browserRuntimeConfig.tooling.tools.typecheck.projects = [];
  browserRuntimeConfig.tooling.tools.knip.enabled = false;
  browserRuntimeConfig.tooling.tools.output.format = "json";
  browserRuntimeConfig.packages.browser.policy.layout = "flat";
  jsonFile(browserRuntimeRoot, ".monoatlas/config.yaml", browserRuntimeConfig);
  jsonFile(browserRuntimeRoot, "packages/browser/package.json", {
    name: "@r7/browser",
    version: "1.0.0",
    private: true,
    type: "module",
    exports: { ".": "./src/index.js" },
  });
  write(browserRuntimeRoot, "packages/browser/src/index.js", "export const value = window.location;\n");
  const browserRuntime = await analyzeRepository({
    root: browserRuntimeRoot,
    command: "lint",
    eslintArgs: ["--eslint-only"],
  });
  assert.equal(browserRuntime.apiVersion, "monoatlas.analysis/v2");
  assert.deepEqual(browserRuntime.errors, [], JSON.stringify(browserRuntime, null, 2));
  assert.ok(browserRuntime.ok, JSON.stringify(browserRuntime, null, 2));
  assert.ok(!browserRuntime.diagnostics.some(({ ruleId }) => ruleId === "no-undef" || ruleId.startsWith("REACT-")),
    JSON.stringify(browserRuntime.diagnostics, null, 2));

  write(browserRuntimeRoot, "packages/browser/src/index.js", "export const value = process.version;\n");
  const browserWithNodeGlobal = await analyzeRepository({
    root: browserRuntimeRoot,
    command: "lint",
    eslintArgs: ["--eslint-only"],
  });
  assert.ok(!browserWithNodeGlobal.ok, "a browser-only package must reject the Node process global");
  assert.ok(browserWithNodeGlobal.diagnostics.some(({ ruleId, location, message }) => ruleId === "no-undef" &&
    location?.file === "packages/browser/src/index.js" && /process/.test(message)),
  JSON.stringify(browserWithNodeGlobal.diagnostics, null, 2));

  const rootOnly = path.join(scratch, "strict-isolation");
  jsonFile(rootOnly, "package.json", { name: "strict-root", private: true, type: "module", workspaces: ["apps/*"], dependencies: { "root-only-tool": "1.0.0" } });
  jsonFile(rootOnly, "apps/client/package.json", { name: "@strict/client", private: true, type: "module" });
  jsonFile(rootOnly, "node_modules/root-only-tool/package.json", { name: "root-only-tool", version: "1.0.0", type: "module", exports: "./index.js" });
  write(rootOnly, "node_modules/root-only-tool/index.js", "export const value = true;\n");
  write(rootOnly, "apps/client/src/index.js", 'import "root-only-tool";\nexport const value = true;\n');
  jsonFile(rootOnly, ".monoatlas/knip.json", { workspaces: { ".": { entry: ["tools/check.mjs"], project: ["tools/**/*.mjs"] }, "apps/*": { entry: ["src/index.js!"], project: ["src/**/*.js!"] } } });
  write(rootOnly, "tools/check.mjs", "export const check = true;\n");
  const { bin, version } = rawKnipRuntime(providersPath);
  const strictProbe = run(process.execPath, [bin, "--reporter", "json", "--no-progress", "--include", "unlisted", "--strict", "--config", path.join(rootOnly, ".monoatlas/knip.json")], rootOnly, [1]);
  assert.ok(JSON.parse(strictProbe.stdout).issues.some(({ file, unlisted = [] }) => file === "apps/client/src/index.js" && unlisted.some(({ name }) => name === "root-only-tool")));
  assert.throws(() => analyze({ config: ".monoatlas/missing-knip.json" }), /could not be found/);
  write(fixtureRoot, ".monoatlas/broken-knip.json", "{ invalid json\n");
  assert.throws(() => analyze({ config: ".monoatlas/broken-knip.json" }), /Knip|JSON|config/i);

  passed = true;
  const npmVersion = run(npm, ["--version"], consumer).stdout.trim();
  const receiptPath = process.env.MONOATLAS_KNIP_RECEIPT_PATH;
  if (receiptPath) {
    const target = path.resolve(repository, receiptPath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${JSON.stringify({
      apiVersion: "monoatlas.quality-knip-consumer/v1",
      status: "passed",
      versions: { node: process.version, npm: npmVersion, analyzer: analyzerVersion, cli: cliVersion, knip: version },
      checks: ["installed-canonical-cli-config-reader", "comprehensive", "production", "strict", "mode-and-runtime-version-ledger",
        "partial-analysis-rejected-before-execution",
        "jsonc-config", "workspace-tool-jsonc-comments-and-trailing-commas", "root-and-workspace-diagnostics", "source-mapping", "generated-output-excluded", "unresolved-and-unused",
        "rule-exception-and-ignore-suppression", "autoload-entry-override", "vitest-plugin-default-entry",
        "vitest-plugin-entry-replacement", "vitest-plugin-entry-explicit-union", "public-v2-browser-package-runtime",
        "browser-global-accepted", "node-global-rejected", "strict-unlisted-isolation-raw-knip",
        "installed-cli-inline-suppression-overrides-rejected"],
      limitations: ["Knip --strict unlisted output is intentionally excluded from the MonoAtlas provider because native DEPS-003 owns that public contract.",
        "Knip completed status records retain coverage unknown; clean output is not proof of file coverage."],
    }, null, 2)}\n`);
  }
  console.log(`PASS installed analyzer and CLI Knip matrix (analyzer ${analyzerVersion}, CLI ${cliVersion}, Knip ${version})`);
} finally {
  if (passed || process.env.MONOATLAS_ACCEPTANCE_KEEP_ON_FAILURE !== "1") {
    fs.rmSync(scratch, { recursive: true, force: true });
  } else {
    console.error(`Retained Knip acceptance workspace at ${scratch}`);
  }
}
