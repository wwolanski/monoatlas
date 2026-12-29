import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { checkOperationContracts, checkPublicExports, checkTestingInputs } from "./fixtures/operation-contracts.mjs";
import { assertSeedProviderOutcome } from "./fixtures/seed-provider-outcome.mjs";
import { assertIsolatedTemporaryRoot } from "./isolated-scratch.mjs";
import { resolvePackageManager } from "./package-manager.mjs";
import { selfArchitectureSources } from "./fixtures/self-architecture.mjs";
import { repositoryModelConfig } from "./fixtures/repository-model.mjs";
import { packageArchive } from "./package-archive.mjs";
import { loadSeedConfiguration, updateSeedConfiguration } from "./fixtures/seeded-configuration.mjs";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(scriptDirectory, "../..");
const fixtureDirectory = path.join(scriptDirectory, "fixtures");
const scratch = fs.mkdtempSync(path.join(assertIsolatedTemporaryRoot(), "monoatlas-acceptance-"));
const temporaryRoot = path.join(scratch, "consumer");
const toolsRoot = path.join(scratch, "tools");
const cliPath = path.join(toolsRoot, "node_modules/@monoatlas/cli/bin/matlas.js");
const timeout = Number(process.env.MONOATLAS_ACCEPTANCE_TIMEOUT_MS ?? 180_000);
const keepOnFailure = process.env.MONOATLAS_ACCEPTANCE_KEEP_ON_FAILURE === "1";
let failed = false;
let configApi;

function run(executable, args, cwd, expectedStatus = 0) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout,
    env: { ...process.env, CI: "1", NO_COLOR: "1" },
  });
  if (result.error) throw result.error;
  assert.equal(
    result.status,
    expectedStatus,
    `${executable} ${args.join(" ")} exited ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  return result.stdout.trim();
}

function readJsonOutput(args, { expectedStatus = 0, full = true } = {}) {
  const argumentsWithFormat = [...args, "--format", "json", ...(full ? ["--full"] : [])];
  const output = run(process.execPath, [cliPath, ...argumentsWithFormat], temporaryRoot, expectedStatus);
  try {
    return JSON.parse(output);
  } catch (error) {
    throw new Error(`Expected JSON from matlas ${args.join(" ")}: ${error.message}\n${output}`);
  }
}

function projectInstalledConfiguration(config) {
  const program = `import process from "node:process";
import { authorRepositoryConfiguration, readRepositoryConfiguration } from "@monoatlas/analyzer/architecture";
const model = readRepositoryConfiguration(JSON.parse(process.argv[1]));
process.stdout.write(JSON.stringify({ model, authored: authorRepositoryConfiguration(model) }));`;
  return JSON.parse(run(process.execPath, ["--input-type=module", "-e", program, JSON.stringify(config)], toolsRoot));
}

function installCli() {
  const npm = resolvePackageManager("npm");
  fs.mkdirSync(toolsRoot);
  fs.writeFileSync(path.join(toolsRoot, "package.json"), JSON.stringify({ name: "monoatlas-lifecycle-tools", private: true }));
  const tarballs = ["analyzer", "cli"].map(name => packageArchive(name, scratch).filename);
  run(npm.executable, [...npm.args, "install", "--ignore-scripts", "--no-audit", "--no-fund",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs], toolsRoot);
  configApi = createRequire(path.join(toolsRoot, "package.json"))("@monoatlas/analyzer/config");
  assert.ok(fs.existsSync(cliPath), `Installed CLI entrypoint not found: ${cliPath}`);
}

function checkCliDiscoveryAndOutput() {
  const help = run(process.execPath, [cliPath, "--help"], temporaryRoot);
  assert.match(help, /Usage:\n {2}matlas check \[options\]/);
  assert.match(help, /More commands:\n[\s\S]*matlas help explore/);

  const discovery = readJsonOutput(["rules"], { full: false });
  assert.equal(discovery.apiVersion, "monoatlas.rule-discovery/v3");
  assert.equal(discovery.pagination.offset, 0);
  assert.equal(discovery.rules.length, discovery.pagination.limit);
  assert.equal(discovery.pagination.nextOffset, discovery.rules.length);
  assert.ok(discovery.pagination.total > discovery.rules.length);
  for (const rule of discovery.rules) {
    assert.deepEqual(Object.keys(rule).sort(), ["id", "summary"]);
    assert.ok(rule.summary.trim());
  }
  const secondPage = readJsonOutput(["rules", "--offset", String(discovery.pagination.nextOffset)]);
  assert.equal(secondPage.pagination.total, discovery.pagination.total);
  assert.equal(secondPage.pagination.offset, discovery.pagination.nextOffset);
  assert.ok(secondPage.rules.length > 0 && secondPage.rules.length <= discovery.pagination.limit);
  assert.ok(secondPage.rules.every(({ id }) => !discovery.rules.some((rule) => rule.id === id)));
  const search = readJsonOutput(["rules", "--search", "TYPE-004", "--limit", "1"], { full: false });
  assert.deepEqual(search.rules.map(({ id }) => id), ["TYPE-004"]);
  assert.equal(search.pagination.nextOffset, null);
  console.log("PASS installed rules discovery returns compact, paginated search results");

  const previewCommand = ["seed", "--feature", "orders", "--dry-run"];
  const overview = readJsonOutput(previewCommand, { full: false });
  assert.equal(overview.apiVersion, "monoatlas.output-overview/v1");
  assert.equal(overview.command, "seed");
  assert.ok(overview.fields.some(({ pointer }) => pointer === "/files"));
  const full = readJsonOutput(previewCommand);
  assert.equal(full.apiVersion, "monoatlas.seed/v2");
  assert.ok(full.projection.length > 0);
  assert.ok(JSON.stringify(overview).length < JSON.stringify(full).length);

  const reportPath = path.join(scratch, "seed preview report.json");
  const exportArguments = [cliPath, ...previewCommand, "--output", reportPath];
  const receipt = JSON.parse(run(process.execPath, exportArguments, temporaryRoot));
  assert.equal(receipt.apiVersion, "monoatlas.output-file/v1");
  assert.equal(receipt.path, reportPath);
  assert.deepEqual(JSON.parse(fs.readFileSync(reportPath, "utf8")), full);
  run(process.execPath, exportArguments, temporaryRoot, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(reportPath, "utf8")), full);

  const selectFiles = ["report", reportPath, "--select", "/files", "--limit", "5"];
  const files = readJsonOutput(selectFiles, { full: false });
  assert.equal(files.apiVersion, "monoatlas.output-page/v1");
  assert.equal(files.pointer, "/files");
  assert.equal(files.total, full.files.length);
  assert.equal(files.offset, 0);
  assert.equal(files.nextOffset, 5);
  assert.deepEqual(files.value, full.files.slice(0, 5));
  const moreFiles = readJsonOutput([...selectFiles, "--offset", String(files.nextOffset)], { full: false });
  assert.equal(moreFiles.offset, files.nextOffset);
  assert.deepEqual(moreFiles.value, full.files.slice(5, 10));
  assert.equal(fs.existsSync(path.join(temporaryRoot, ".monoatlas/config.yaml")), false);
  console.log("PASS installed CLI previews, exports, and pages through a complete seed report");
}

function checkProjectGuide() {
  const guide = path.join(temporaryRoot, ".monoatlas", "AGENTS.md");
  const contents = fs.readFileSync(guide, "utf8");
  assert.match(contents, /codegraph_explore[\s\S]*matlas context --symbol createPostgresStore/);
  assert.match(contents, /^# Working with MonoAtlas/m);
  assert.match(contents, /npm exec --no -- matlas check[\s\S]*## Other commands/);
  assert.match(contents, /## Other commands[\s\S]*`context PATH`/);
  assert.match(contents, /check --since HEAD/);
  const init = () => run(process.execPath, [cliPath, "init", "--no-install-scripts"], temporaryRoot);
  fs.rmSync(guide);
  const initialization = init();
  assert.match(initialization, /Repository checks: matlas check/);
  assert.match(initialization, /CLI reference: \.monoatlas\/AGENTS\.md/);
  assert.equal(fs.readFileSync(guide, "utf8"), contents);
  const authoredGuide = "# Local repository instructions\n\nPreserve the consumer's own instructions.\n";
  fs.writeFileSync(guide, authoredGuide);
  init();
  assert.equal(fs.readFileSync(guide, "utf8"), authoredGuide);
  console.log("PASS installed seed adds project guidance and init preserves authored instructions");
}

function writeFixture(relativePath, fixtureName) {
  const target = path.join(temporaryRoot, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(fixtureDirectory, fixtureName), target);
}

function diagnosticKeys(analysis) {
  return analysis.diagnostics
    .map(({ ruleId, location }) => `${location?.file ?? "<repository>"}:${ruleId}`)
    .sort();
}

function appendRuleControl(ruleId, control) {
  const configuration = loadSeedConfiguration(configApi, temporaryRoot);
  const files = [[".monoatlas/config.yaml", fs.readFileSync(path.join(temporaryRoot, ".monoatlas/config.yaml"), "utf8")],
    ...configuration.configurationMounts.map(({ file }) => [file, fs.readFileSync(path.join(temporaryRoot, file), "utf8")])];
  updateSeedConfiguration(configApi, temporaryRoot, (parsed) => {
    parsed.tooling.rules ??= {};
    parsed.tooling.rules[ruleId] = typeof control === "boolean" ? control : { enabled: true, severity: null, options: {}, exceptions: [], ...control };
  });
  return () => files.forEach(([file, contents]) => fs.writeFileSync(path.join(temporaryRoot, file), contents));
}

function checkCodeGraphOptIns(cleanCheck) {
  const entries = [
    ["TOOLING-011", "!**/application/ports/out/"],
    ["TOOLING-012", "!**/infrastructure/adapters/out/"],
  ];
  const ids = entries.map(([id]) => id);
  const records = (analysis) => analysis.execution.records.filter(({ ruleId }) => ids.includes(ruleId));
  const diagnostics = (analysis) => analysis.diagnostics.filter(({ ruleId }) => ids.includes(ruleId));
  const completed = records(cleanCheck);
  assert.deepEqual(completed.map(({ ruleId }) => ruleId).sort(), ids);
  assert.ok(completed.every(({ status, owner, scope }) => status === "completed" &&
    owner.kind === "repository" && scope.coverage === "observed" && scope.paths.includes(".gitignore")));
  assert.deepEqual(diagnostics(cleanCheck), []);
  const gitignore = path.join(temporaryRoot, ".gitignore");
  const generated = fs.readFileSync(gitignore, "utf8");
  for (const [id, pattern] of entries) {
    assert.ok(generated.split("\n").includes(pattern));
    const inspection = run(process.execPath, [cliPath, "inspect-rule", id], temporaryRoot);
    assert.ok(inspection.includes(pattern) && inspection.includes("codegraph-source-index"));
  }
  fs.unlinkSync(gitignore);
  const missing = readJsonOutput(["check", "--checks-only"]);
  assert.deepEqual(diagnostics(missing).map(({ ruleId, severity, location, evidence }) =>
    [ruleId, severity, location.file, evidence.missingPattern]),
    entries.map(([id, pattern]) => [id, "warning", ".gitignore", pattern]));
  const restorePort = appendRuleControl(ids[0], false);
  const restoreAdapter = appendRuleControl(ids[1], { exceptions: [".gitignore"] });
  try {
    const controlled = readJsonOutput(["check", "--checks-only"]);
    assert.deepEqual(diagnostics(controlled), []);
    assert.deepEqual(Object.fromEntries(records(controlled).map(({ ruleId, status }) => [ruleId, status])),
      { [ids[0]]: "disabled", [ids[1]]: "excepted" });
  } finally {
    restoreAdapter();
    restorePort();
  }
  const existing = "out/\n# Local repository entries\n";
  fs.writeFileSync(gitignore, existing);
  const init = () => run(process.execPath, [cliPath, "init", "--no-install-scripts"], temporaryRoot);
  assert.match(init(), /Added CodeGraph source indexing opt-ins to \.gitignore/);
  const initialized = fs.readFileSync(gitignore, "utf8");
  assert.ok(initialized.startsWith(existing));
  assert.ok(entries.every(([, pattern]) => initialized.split("\n").includes(pattern)));
  init();
  assert.equal(fs.readFileSync(gitignore, "utf8"), initialized);
  fs.writeFileSync(gitignore, generated);
  console.log("PASS installed CodeGraph opt-in checks honor repository controls and init adds the entries idempotently");
}

function checkLintSelection(projection) {
  const typeRuleIds = ["TYPE-001", "TYPE-003", "TYPE-004"];
  const ownedTypes = (records) => records.filter((record) =>
    record.owner?.applicationId === "client" && typeRuleIds.includes(record.ruleId));
  const assertTypesCompleted = (analysis) => {
    const records = ownedTypes(analysis.execution.records);
    assert.deepEqual(records.map(({ ruleId }) => ruleId).sort(), typeRuleIds);
    assert.ok(records.every(({ status, scope }) => status === "completed" &&
      scope.coverage === "observed" && scope.paths.some((file) => file.startsWith("client/src/"))));
    const owner = analysis.coverage.owners.find(({ owner }) => owner.applicationId === "client");
    assert.ok(owner?.selected, "the application must be selected in the measured owner coverage");
    assert.deepEqual(ownedTypes(owner.records), records);
  };
  const eslintRecords = (analysis) => analysis.execution.records.filter(({ executor }) => executor.provider === "eslint");

  const defaults = readJsonOutput(["check"]);
  assertSeedProviderOutcome(defaults, { root: temporaryRoot, projections: [projection] });
  assertTypesCompleted(defaults);
  assert.ok(eslintRecords(defaults).some(({ owner, status, scope }) =>
    owner.applicationId === "client" && status === "completed" && scope.coverage === "observed" && scope.paths.length > 0));

  const eslintOnly = readJsonOutput(["check", "--eslint-only"]);
  assertSeedProviderOutcome(eslintOnly, { root: temporaryRoot });
  assert.deepEqual(ownedTypes(eslintOnly.execution.records), [], "ESLint-only must not execute type-locality");
  assert.ok(eslintRecords(eslintOnly).some(({ owner, status }) => owner.applicationId === "client" && status === "completed"));
  const eslintOnlyOwner = eslintOnly.coverage.owners.find(({ owner }) => owner.applicationId === "client");
  assert.deepEqual(ownedTypes(eslintOnlyOwner.records), [], "ESLint-only coverage must not claim a type-locality execution");

  const checksOnly = readJsonOutput(["lint", "--checks-only"]);
  assertSeedProviderOutcome(checksOnly, { root: temporaryRoot, participantProjections: [projection] });
  assertTypesCompleted(checksOnly);
  assert.ok(eslintRecords(checksOnly).length > 0);
  assert.ok(eslintRecords(checksOnly).every(({ status }) => status === "not-selected"));
  console.log("PASS default, ESLint-only, and repository-owned lint checks select the expected executors");
}

function writeModuleExtensionCases(corrected) {
  const files = {
    "client/src/features/orders/domain/extension-esm.mjs": corrected
      ? 'import { value } from "@/features/orders/domain/extension-target.mjs";\nvoid value;\n'
      : 'import { value } from "@/features/orders/domain/extension-target";\nvoid value;\n',
    "client/src/features/orders/domain/extension-commonjs.cjs": corrected
      ? 'import { value } from "@/features/orders/domain/extension-target.cjs";\nvoid value;\n'
      : 'import { value } from "@/features/orders/domain/extension-target";\nvoid value;\n',
    "client/src/features/orders/domain/extension-esm.mts": corrected
      ? 'import { value } from "@/features/orders/domain/extension-target.mjs";\nvoid value;\n'
      : 'import { value } from "@/features/orders/domain/extension-target";\nvoid value;\n',
    "client/src/features/orders/domain/extension-commonjs.cts": corrected
      ? 'import { value } from "@/features/orders/domain/extension-target.cjs";\nvoid value;\n'
      : 'import { value } from "@/features/orders/domain/extension-target";\nvoid value;\n',
    "client/src/features/orders/domain/extension-target.mjs": 'export const value = "esm";\n',
    "client/src/features/orders/domain/extension-target.cjs": 'exports.value = "commonjs";\n',
    "client/src/features/orders/domain/extension-target.mts": 'export const value = "esm-typescript";\n',
    "client/src/features/orders/domain/extension-target.cts": 'export const value = "commonjs-typescript";\n',
  };
  for (const [relativePath, content] of Object.entries(files)) {
    const target = path.join(temporaryRoot, relativePath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
}

function checkModuleExtensions() {
  writeModuleExtensionCases(false);
  const negative = readJsonOutput(["lint", "--eslint-only"], { expectedStatus: 1 });
  const expected = [
    "client/src/features/orders/domain/extension-commonjs.cjs:IMPORT-001",
    "client/src/features/orders/domain/extension-commonjs.cjs:import-x/no-unresolved",
    "client/src/features/orders/domain/extension-commonjs.cts:IMPORT-001",
    "client/src/features/orders/domain/extension-commonjs.cts:import-x/no-unresolved",
    "client/src/features/orders/domain/extension-esm.mjs:IMPORT-001",
    "client/src/features/orders/domain/extension-esm.mjs:import-x/no-unresolved",
    "client/src/features/orders/domain/extension-esm.mts:IMPORT-001",
    "client/src/features/orders/domain/extension-esm.mts:import-x/no-unresolved",
  ].sort();
  assertSeedProviderOutcome(negative, { root: temporaryRoot, additionalDiagnosticKeys: expected });
  assert.deepEqual(diagnosticKeys(negative), expected);

  writeModuleExtensionCases(true);
  const corrected = readJsonOutput(["lint", "--eslint-only"]);
  assertSeedProviderOutcome(corrected, { root: temporaryRoot });
  for (const extension of ["mjs", "cjs", "mts", "cts"]) {
    assert.ok(fs.existsSync(path.join(temporaryRoot, `client/src/features/orders/domain/extension-esm.${extension}`))
      || fs.existsSync(path.join(temporaryRoot, `client/src/features/orders/domain/extension-commonjs.${extension}`)));
  }
  fs.rmSync(path.join(temporaryRoot, "client/src/features/orders/domain/extension-esm.mjs"));
  fs.rmSync(path.join(temporaryRoot, "client/src/features/orders/domain/extension-commonjs.cjs"));
  fs.rmSync(path.join(temporaryRoot, "client/src/features/orders/domain/extension-esm.mts"));
  fs.rmSync(path.join(temporaryRoot, "client/src/features/orders/domain/extension-commonjs.cts"));
  fs.rmSync(path.join(temporaryRoot, "client/src/features/orders/domain/extension-target.mjs"));
  fs.rmSync(path.join(temporaryRoot, "client/src/features/orders/domain/extension-target.cjs"));
  fs.rmSync(path.join(temporaryRoot, "client/src/features/orders/domain/extension-target.mts"));
  fs.rmSync(path.join(temporaryRoot, "client/src/features/orders/domain/extension-target.cts"));
  console.log("PASS .mjs, .cjs, .mts, and .cts import extension checks reject missing and accept emitted extensions");
}

function checkSelfArchitectureExtension() {
  const root = path.join(scratch, "self-architecture-consumer");
  const write = (file, content) => {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof content === "string" ? content : JSON.stringify(content));
  };
  const command = (args, status = 0) =>
    JSON.parse(run(process.execPath, [cliPath, ...args, "--format", "json", "--full"], root, status));
  const config = repositoryModelConfig({
    apps: [],
    servers: [],
    packages: [
      { id: "analyzer", workspaceId: "analyzer", root: "packages/analyzer", name: "fixture-analyzer", capabilities: ["node"] },
      { id: "cli", workspaceId: "cli", root: "packages/cli", name: "fixture-cli", capabilities: ["node"] },
      { id: "workspace-routes", workspaceId: "workspace-routes", root: "packages/workspace-routes",
        name: "fixture-workspace-routes", capabilities: ["browser", "node"] },
    ],
    unmanaged: [{ id: "web", workspaceId: "web", root: "apps/web", reason: "The fixture only exercises analyzer source." }],
  });
  for (const pkg of Object.values(config.packages)) pkg.policy.sourceLint = true;
  for (const name of ["eslint", "typecheck", "knip"]) config.tooling.tools[name].enabled = false;
  config.tooling.tools.typecheck.projects = [];
  config.tooling.typescript.projects = ["packages/analyzer/tsconfig.json"];
  write("packages/analyzer/tsconfig.json", {
    compilerOptions: { rootDir: "src", outDir: "dist", module: "NodeNext", allowJs: true },
    include: ["src/**/*"],
  });
  config.tooling.typescript.lintProject = null;
  write("package.json", {
    name: "self-architecture-consumer", private: true, type: "module", workspaces: ["packages/*", "apps/*"],
    devDependencies: { "@monoatlas/analyzer": "0.0.0-local", typescript: "*" },
  });
  write("packages/analyzer/package.json", {
    name: "fixture-analyzer", type: "module", imports: { "#src/*": "./src/*" },
    exports: { ".": "./src/index.js", "./architecture": "./src/public/architecture.js", "./registry": "./src/public/registry.js",
      "./run-events": { browser: "./src/public/run-events.js", default: "./src/public/run-events.js" } },
  });
  write("packages/cli/package.json", { name: "fixture-cli", type: "module" });
  write("packages/workspace-routes/package.json", {
    name: "fixture-workspace-routes", version: "0.0.0", type: "module", exports: { ".": "./src/index.js" },
  });
  write("packages/workspace-routes/src/index.js", "export const workspaceRoutes = {};");
  write("apps/web/package.json", { name: "fixture-web", private: true });
  const { authored: authoredConfig } = projectInstalledConfiguration(config);
  assert.deepEqual(projectInstalledConfiguration(authoredConfig).model, config,
    "self-architecture fixture must round-trip through the canonical owner config projection");
  write(".monoatlas/config.yaml", authoredConfig);
  fs.copyFileSync(path.join(repositoryRoot, ".gitignore"), path.join(root, ".gitignore"));
  fs.cpSync(path.join(repositoryRoot, ".monoatlas/rules/architecture"), path.join(root, ".monoatlas/rules/architecture"), { recursive: true });
  write(".monoatlas/index.js", [
    'import { defineRepoExtension } from "@monoatlas/analyzer/extension";',
    'import { architectureChecks, architectureRegistry } from "./rules/architecture/checks.js";',
    "export default defineRepoExtension({ registry: { architecture: architectureRegistry }, checks: architectureChecks });",
  ].join("\n"));
  fs.symlinkSync(path.join(toolsRoot, "node_modules"), path.join(root, "node_modules"), "junction");
  fs.mkdirSync(path.join(toolsRoot, "node_modules/@typescript"), { recursive: true });
  fs.symlinkSync(path.join(repositoryRoot, "node_modules/@typescript/native"), path.join(toolsRoot, "node_modules/@typescript/native"), "junction");

  const sources = selfArchitectureSources();
  for (const [file, contents] of Object.entries(sources)) {
    write(file, contents);
    // The fixture uses JS-compatible TypeScript. Mirror the emitted peers of its Node imports.
    if (file.endsWith(".ts")) write(file.replace("/src/", "/dist/").replace(/\.ts$/, ".js"), contents);
  }
  const result = command(["check"]);
  const rules = result.execution.records.filter(({ ruleId }) => ruleId?.startsWith("SELF-"));
  assert.equal(new Set(rules.map(({ ruleId }) => ruleId)).size, 27);
  assert.ok(rules.every(({ status }) => status === "completed"));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.diagnostics, []);

  const features = "packages/analyzer/src/features/";
  const violations = {
    "SELF-001": [features + "analysis/infrastructure/knip/peer.js",
      'import "#src/features/analysis/infrastructure/eslint/peer.js";'],
    "SELF-028": [features + "seed/index.ts", null],
    "SELF-029": [features + "analysis/composition/bypass.js", 'import { value } from "#src/features/diagnostics/domain/fixture.js";'],
    "SELF-030": [features + "analysis/domain/own.js", 'import { value } from "#src/features/analysis/index.js";'],
    "SELF-031": [features + "changes/composition/audience.js", 'import { value } from "#src/features/diagnostics/index.js";'],
  };
  const ids = Object.keys(violations);
  write(features + "analysis/infrastructure/eslint/peer.js", "export const peer = 1;");
  for (const [id, [file, content]] of Object.entries(violations)) {
    assert.equal(command(["inspect-rule", "--workspace", id]).rule.id, id);
    if (content === null) fs.unlinkSync(path.join(root, file));
    else write(file, content);
  }
  const violation = command(["check"], 1);
  assert.deepEqual(violation.errors, []);
  assert.deepEqual(violation.diagnostics.map(({ ruleId }) => ruleId).sort(), ids);
  for (const { ruleId, message } of violation.diagnostics) assert.ok(message.includes(violations[ruleId][0]), message);
  const controlled = (makeControl) => {
    for (const id of ids) config.tooling.rules[id] = makeControl(violations[id][0]);
    write(".monoatlas/config.yaml", projectInstalledConfiguration(config).authored);
    return command(["check"]);
  };
  const warnings = controlled(() => ({ enabled: true, severity: "warning", options: {}, exceptions: ["other.js"] }));
  assert.deepEqual(warnings.diagnostics.map(({ ruleId }) => ruleId).sort(), ids);
  assert.ok(warnings.diagnostics.every(({ severity }) => severity === "warning"));
  const excepted = controlled((file) => ({ enabled: true, severity: null, options: {}, exceptions: [file] }));
  assert.deepEqual(excepted.diagnostics, []);
  const disabled = controlled(() => false);
  assert.deepEqual(disabled.diagnostics, []);
  for (const id of ids) assert.ok(disabled.execution.records.some(({ ruleId, status }) => ruleId === id && status === "disabled"));
  for (const [id, [file, content]] of Object.entries(violations)) {
    delete config.tooling.rules[id];
    if (content === null) write(file, sources[file]);
    else fs.unlinkSync(path.join(root, file));
  }
  write(".monoatlas/config.yaml", projectInstalledConfiguration(config).authored);
  console.log("PASS installed feature boundaries, inspection and workspace rule controls");
  checkPublicExports({ root, config, write, command, projectInstalledConfiguration });
  checkTestingInputs({ root, config, write, command, projectInstalledConfiguration });
}

try {
  installCli();
  checkSelfArchitectureExtension();
  fs.mkdirSync(temporaryRoot);
  run("git", ["init", "--quiet"], temporaryRoot);
  checkCliDiscoveryAndOutput();

  const seed = readJsonOutput(["seed", "--feature", "orders"]);
  assert.equal(seed.apiVersion, "monoatlas.seed/v2");
  assert.equal(seed.dryRun, false);
  assert.ok(fs.existsSync(path.join(temporaryRoot, ".monoatlas/config.yaml")));
  const authoredConfig = loadSeedConfiguration(configApi, temporaryRoot).authored;
  assert.equal(authoredConfig.architectureVersion, 4, "installed seed must persist owner architecture v4");
  assert.ok(authoredConfig.applications.client.architecture.features.orders,
    "canonical client architecture must declare its features in the features map");
  assert.equal(Object.hasOwn(authoredConfig.applications.client, "units"), false,
    "canonical config must not persist the private top-level application units projection");
  assert.ok(projectInstalledConfiguration(authoredConfig).model.applications.client.architecture.features.orders,
    "the installed reader must project the canonical owner config back to its feature model");
  assert.ok(projectInstalledConfiguration(authoredConfig).model.applications.client.units.includes("orders"),
    "the installed reader must retain the private top-level unit projection");
  fs.symlinkSync(path.join(repositoryRoot, "node_modules"), path.join(temporaryRoot, "node_modules"), "junction");
  checkProjectGuide();
  console.log("PASS seed created the configured orders repository");

  const modelPath = "client/src/features/orders/domain/model.ts";
  const modelFile = path.join(temporaryRoot, modelPath);
  const indexPath = "client/src/features/orders/index.ts";
  const indexFile = path.join(temporaryRoot, indexPath);
  const generatedIndex = fs.readFileSync(indexFile, "utf8");
  const fixtureIndex = fs.readFileSync(path.join(fixtureDirectory, "orders-index.ts"), "utf8");
  writeFixture(modelPath, "domain-model.ts");
  const cleanModel = fs.readFileSync(modelFile);
  fs.writeFileSync(indexFile, `${generatedIndex}\n${fixtureIndex}`);
  const cleanCheck = readJsonOutput(["check"]);
  assertSeedProviderOutcome(cleanCheck, { root: temporaryRoot, projections: [seed.projection] });
  console.log("PASS legitimate feature source has only expected seed placeholder warnings");

  checkCodeGraphOptIns(cleanCheck);
  checkOperationContracts({ root: temporaryRoot, appendRuleControl, readJsonOutput, run });
  checkLintSelection(seed.projection);
  checkModuleExtensions();

  const componentPath = "client/src/features/orders/ui/components/order-component.ts";
  const violationPath = modelPath;
  writeFixture(componentPath, "ui-component.ts");
  fs.writeFileSync(
    modelFile,
    'import { component } from "@/features/orders/ui/components/order-component.js";\nexport const model = (() => { void component; return "order-1"; })();\n',
  );
  const negativeCheck = readJsonOutput(["check"], { expectedStatus: 1 });
  const seedWarningKeys = assertSeedProviderOutcome(negativeCheck, {
    root: temporaryRoot,
    projections: [seed.projection],
    additionalDiagnosticKeys: [`${violationPath}:BOUNDARY-003`],
  });
  const boundaryDiagnostic = negativeCheck.diagnostics.find((item) =>
    item.ruleId === "BOUNDARY-003" && item.location?.file === violationPath,
  );
  assert.deepEqual(diagnosticKeys(negativeCheck), [...seedWarningKeys, `${violationPath}:BOUNDARY-003`].sort());
  assert.ok(boundaryDiagnostic, "expected BOUNDARY-003 for a domain-to-UI import through tsconfig alias");
  assert.equal(boundaryDiagnostic.message, [
    "BOUNDARY-003: Domain must not depend on UI.",
    "Reason: Domain logic must remain independent of presentation frameworks and components.",
    "Fix: Move shared domain concepts into Domain and let UI depend on them, not the other way around.",
  ].join("\n"));
  assert.equal(boundaryDiagnostic.severity, "error");
  console.log("PASS aliased domain-to-UI import reports the expected BOUNDARY-003 diagnostic");

  const restoreConfig = appendRuleControl("BOUNDARY-003", { severity: "warning" });
  try {
    const controlledCheck = readJsonOutput(["check"]);
    const controlledWarningKeys = assertSeedProviderOutcome(controlledCheck, {
      root: temporaryRoot,
      projections: [seed.projection],
      additionalDiagnosticKeys: [`${violationPath}:BOUNDARY-003`],
    });
    assert.deepEqual(diagnosticKeys(controlledCheck), [...controlledWarningKeys, `${violationPath}:BOUNDARY-003`].sort());
    const controlledBoundary = controlledCheck.diagnostics.find((item) =>
      item.ruleId === "BOUNDARY-003" && item.location?.file === violationPath);
    assert.equal(controlledBoundary.severity, "warning");
  } finally {
    restoreConfig();
  }
  console.log("PASS configured BOUNDARY-003 warning severity is reflected in check output");

  fs.writeFileSync(modelFile, cleanModel);
  fs.rmSync(path.join(temporaryRoot, componentPath));
  fs.writeFileSync(indexFile, `${generatedIndex}\n${fixtureIndex}`);
  const restoredCheck = readJsonOutput(["check"]);
  assertSeedProviderOutcome(restoredCheck, { root: temporaryRoot, projections: [seed.projection] });
  console.log("PASS restored source has no unexpected diagnostics");

  const requestPath = "acceptance-add-feature.request.json";
  const planPath = "acceptance-add-feature.plan.json";
  fs.writeFileSync(path.join(temporaryRoot, requestPath), `${JSON.stringify({
    kind: "add-feature", feature: "billing", scope: { kind: "application", applicationId: "client" },
  }, null, 2)}\n`);
  const plan = readJsonOutput(["plan", requestPath, "--save", planPath]);
  assert.equal(plan.status, "reviewable");
  assert.ok(plan.operations.some((operation) => operation.path.includes("client/src/features/billing/")));
  const validation = readJsonOutput(["validate-plan", planPath]);
  assert.equal(validation.valid, true);
  const preview = readJsonOutput(["apply", planPath, "--dry-run"]);
  assert.equal(preview.ok, true);
  assert.equal(preview.dryRun, true);
  assert.deepEqual(preview.verification?.errors ?? [], []);
  assert.equal(fs.existsSync(path.join(temporaryRoot, "client/src/features/billing/index.ts")), false);
  const application = readJsonOutput(["apply", planPath]);
  assert.equal(application.ok, true);
  assert.equal(application.dryRun, false);
  assert.deepEqual(application.verification?.errors ?? [], []);
  assert.equal(fs.existsSync(path.join(temporaryRoot, "client/src/features/billing/index.ts")), true);
  const finalCheck = readJsonOutput(["check"]);
  assertSeedProviderOutcome(finalCheck, {
    root: temporaryRoot,
    projections: [seed.projection],
    operations: plan.operations.filter(({ path: file }) => file.startsWith("client/src/features/billing/")),
  });
  console.log("PASS plan, validation, dry-run, apply, and final check complete successfully");
  console.log("Acceptance lifecycle passed.");
} catch (error) {
  failed = true;
  console.error(`Acceptance lifecycle failed in ${temporaryRoot}`);
  throw error;
} finally {
  if (!failed || !keepOnFailure) fs.rmSync(scratch, { recursive: true, force: true });
  else console.error(`Kept acceptance files at ${scratch}`);
}
