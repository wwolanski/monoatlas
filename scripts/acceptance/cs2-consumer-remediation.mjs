import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { repositoryModelConfig } from "./fixtures/repository-model.mjs";
import { nativeTypeScriptDevDependencies } from "./fixtures/typescript.mjs";
import { resolvePackageManager } from "./package-manager.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cs2-remediation-"));
const consumer = path.join(scratch, "consumer");
const npm = resolvePackageManager("npm");
const offline = process.env.REPOATLAS_ACCEPTANCE_OFFLINE !== "0";
const timeoutMs = Number(process.env.REPOATLAS_ACCEPTANCE_TIMEOUT_MS ?? 240_000);
const keepOnFailure = process.env.REPOATLAS_ACCEPTANCE_KEEP_ON_FAILURE === "1";
const outputArgument = process.argv.indexOf("--output");
const outputValue = outputArgument < 0 ? null : process.argv[outputArgument + 1];
const output = outputValue ? path.resolve(outputValue) : null;
const evidence = {
  apiVersion: "repoatlas.cs2-consumer-remediation/v1",
  startedAt: new Date().toISOString(),
  node: process.version,
  offline,
  artifacts: [],
  scenarios: [],
  passed: false,
};

function assertSupportedNode() {
  const [major] = parseVersion(process.versions.node);
  assert.ok(major === 24 && isAtLeast(process.versions.node, "24.22.1") ||
    major === 26 && isAtLeast(process.versions.node, "26.12.1"),
    `RepoAtlas acceptance requires Node >=24.22.1 <25 || >=26.12.1 <27; found ${process.version}`);
}

function run(command, args, cwd, acceptedStatuses = [0]) {
  const descriptor = typeof command === "object";
  const executable = descriptor ? command.executable : command;
  const commandArgs = descriptor ? [...command.args, ...args] : args;
  const result = spawnSync(executable, commandArgs, {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: timeoutMs,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false" },
  });
  if (result.error) throw result.error;
  assert.ok(acceptedStatuses.includes(result.status),
    `${executable} ${commandArgs.join(" ")} exited ${result.status}\nstdout:\n${result.stdout ?? ""}\nstderr:\n${result.stderr ?? ""}`);
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function npmArgs(args) {
  return [...args, "--no-audit", "--no-fund", ...(offline ? ["--offline"] : [])];
}

function parseVersion(version) {
  const match = /^([0-9]+)\.([0-9]+)\.([0-9]+)/.exec(version ?? "");
  assert.ok(match, `Expected a concrete semver version; found ${version ?? "missing"}`);
  return match.slice(1).map(Number);
}

function isAtLeast(version, minimum) {
  const actual = parseVersion(version);
  const expected = parseVersion(minimum);
  for (let index = 0; index < expected.length; index += 1) {
    if (actual[index] !== expected[index]) return actual[index] > expected[index];
  }
  return true;
}

function minimumDeclaredVersion(range, label) {
  const match = /^(?:\^|~|>=?)?(\d+\.\d+\.\d+)/.exec(range ?? "");
  assert.ok(match, `${label} must use a concrete lower-bound version; found ${range ?? "missing"}`);
  return match[1];
}

function dependencyVersions(tree, selected, output = []) {
  for (const [name, dependency] of Object.entries(tree.dependencies ?? {})) {
    if (selected.has(name)) output.push({ name, version: dependency.version });
    dependencyVersions(dependency, selected, output);
  }
  return output;
}

function write(root, relative, contents) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}

function writeJson(root, relative, value) {
  return write(root, relative, `${JSON.stringify(value, null, 2)}\n`);
}

function pack(sourceDirectory, label) {
  const destination = path.join(scratch, "tarballs");
  fs.mkdirSync(destination, { recursive: true });
  const result = run(npm, ["pack", "--json", "--pack-destination", destination], sourceDirectory);
  let metadata;
  try {
    metadata = JSON.parse(result.stdout)[0];
  } catch (error) {
    throw new Error(`npm pack did not return JSON for ${label}:\n${result.stdout}`, { cause: error });
  }
  const filename = path.join(destination, metadata.filename);
  assert.ok(fs.existsSync(filename), `npm pack did not create ${filename}`);
  const artifact = {
    name: label,
    filename: metadata.filename,
    version: metadata.version,
    size: fs.statSync(filename).size,
    sha256: crypto.createHash("sha256").update(fs.readFileSync(filename)).digest("hex"),
  };
  evidence.artifacts.push(artifact);
  return filename;
}

function configForConsumer() {
  const config = repositoryModelConfig({
    apps: [{ id: "client", workspaceId: "client", root: "apps/client", units: ["orders"] }],
    servers: [], packages: [], unmanaged: [],
  });
  config.externalPackages = {
    "@fixture/lib": {
      version: "1.2.3",
      entries: {
        ".": { capabilities: ["browser", "node"], kind: "runtime" },
        "./node": { capabilities: ["node"], kind: "runtime" },
        "./tooling": { capabilities: ["tooling"], kind: "tooling" },
      },
    },
    "@fixture/mismatch": {
      version: "1.2.4",
      entries: { ".": { capabilities: ["browser", "node"], kind: "runtime" } },
    },
  };
  config.tooling.tools.output.format = "json";
  for (const name of ["eslint", "typecheck", "knip"]) config.tooling.tools[name].enabled = false;
  return config;
}

function installPackedConsumer() {
  fs.mkdirSync(consumer, { recursive: true });
  const sourceAnalyzerManifest = JSON.parse(fs.readFileSync(path.join(repository, "packages/analyzer/package.json"), "utf8"));
  const pluginRange = sourceAnalyzerManifest.dependencies["eslint-plugin-boundaries"];
  const elementsRange = sourceAnalyzerManifest.dependencies["@boundaries/elements"];
  assert.equal(pluginRange, "7.2.1",
    "analyzer's eslint-plugin-boundaries dependency must stay pinned to the tested private adapter API");
  assert.ok(isAtLeast(minimumDeclaredVersion(pluginRange, "eslint-plugin-boundaries"), "7.2.1"),
    `analyzer's minimum eslint-plugin-boundaries version must be patched: ${pluginRange}`);
  assert.ok(isAtLeast(minimumDeclaredVersion(elementsRange, "@boundaries/elements"), "3.1.2"),
    `analyzer's minimum @boundaries/elements version must be patched: ${elementsRange}`);
  evidence.manifestConstraints = { "eslint-plugin-boundaries": pluginRange, "@boundaries/elements": elementsRange };
  writeJson(consumer, "package.json", {
    name: "repoatlas-cs2-remediation-consumer", version: "1.0.0", private: true, type: "module",
    devDependencies: nativeTypeScriptDevDependencies,
  });
  const analyzer = pack(path.join(repository, "packages/analyzer"), "analyzer");
  const cliPackage = pack(path.join(repository, "packages/cli"), "cli");
  run(npm, npmArgs(["install", "--ignore-scripts", "--no-save", "--no-package-lock", analyzer, cliPackage]), consumer);

  const dependencyTreeResult = run(npm, ["ls", "--all", "--json"], consumer);
  const dependencyTree = JSON.parse(dependencyTreeResult.stdout);
  const checkedDependencies = dependencyVersions(dependencyTree,
    new Set(["eslint-plugin-boundaries", "@boundaries/elements", "handlebars"]));
  const plugins = checkedDependencies.filter(({ name }) => name === "eslint-plugin-boundaries");
  const elements = checkedDependencies.filter(({ name }) => name === "@boundaries/elements");
  const handlebars = checkedDependencies.filter(({ name }) => name === "handlebars");
  assert.ok(plugins.length > 0 && plugins.every(({ version }) => isAtLeast(version, "7.2.1")),
    `packed consumer must exclude eslint-plugin-boundaries below 7.2.1: ${JSON.stringify(plugins)}`);
  assert.ok(plugins.some(({ version }) => version === "7.2.1"),
    `packed consumer must install the adapter-tested eslint-plugin-boundaries 7.2.1: ${JSON.stringify(plugins)}`);
  assert.ok(elements.length > 0 && elements.every(({ version }) => isAtLeast(version, "3.1.2")),
    `packed consumer must exclude @boundaries/elements below 3.1.2: ${JSON.stringify(elements)}`);
  assert.ok(handlebars.length > 0 && handlebars.every(({ version }) => isAtLeast(version, "4.7.10")),
    `packed consumer must exclude Handlebars below 4.7.10 without a consumer override: ${JSON.stringify(handlebars)}`);
  assert.ok(!Object.hasOwn(JSON.parse(fs.readFileSync(path.join(consumer, "package.json"), "utf8")), "overrides"),
    "packed consumer dependency proof must not rely on a root npm override");
  evidence.patchedDependencyTree = checkedDependencies;

  const cli = path.join(consumer, "node_modules/@repoatlas/cli/bin/repoatlas.js");
  const analyzerManifest = path.join(consumer, "node_modules/@repoatlas/analyzer/package.json");
  assert.ok(fs.existsSync(cli), "CLI must resolve from its installed tarball");
  assert.ok(fs.existsSync(analyzerManifest), "analyzer must resolve from its installed tarball");
  const help = run(process.execPath, [cli, "--help"], consumer);
  assert.match(help.stdout, /repoatlas|Usage|Commands/i, "installed CLI must start and show global help");
  evidence.cliHelp = "passed";
  evidence.versions = {
    analyzer: JSON.parse(fs.readFileSync(analyzerManifest, "utf8")).version,
    cli: JSON.parse(fs.readFileSync(path.join(consumer, "node_modules/@repoatlas/cli/package.json"), "utf8")).version,
  };
  return cli;
}

function installFakeExternalPackages() {
  const packages = [
    {
      name: "@fixture/lib", version: "1.2.3",
      exports: { ".": "./index.js", "./node": "./node.js", "./tooling": "./tooling.js", "./unlisted": "./unlisted.js" },
    },
    { name: "@fixture/mismatch", version: "1.2.3", exports: { ".": "./index.js" } },
    { name: "@fixture/no-metadata", version: "1.2.3", exports: { ".": "./index.js" } },
  ];
  for (const entry of packages) {
    const packageRoot = path.join(consumer, "node_modules", entry.name);
    writeJson(consumer, path.relative(consumer, path.join(packageRoot, "package.json")), {
      name: entry.name, version: entry.version, type: "module", exports: entry.exports,
    });
    for (const target of Object.values(entry.exports)) {
      write(consumer, path.relative(consumer, path.join(packageRoot, target)), "export const fixture = true;\n");
    }
  }
}

function writeWorkspace({ config, control } = {}) {
  const effective = config ?? configForConsumer();
  if (control) effective.tooling.rules[control.ruleId] = control.value;
  writeJson(consumer, "package.json", {
    name: "repoatlas-cs2-remediation-consumer", version: "1.0.0", private: true,
    workspaces: ["apps/*"],
    devDependencies: nativeTypeScriptDevDependencies,
    dependencies: {
      "@repoatlas/analyzer": evidence.versions.analyzer,
      "@repoatlas/cli": evidence.versions.cli,
    },
  });
  writeJson(consumer, "apps/client/package.json", {
    name: "@fixture/client", version: "1.0.0", private: true, type: "module",
    dependencies: {
      "@fixture/lib": "1.2.3",
      "@fixture/mismatch": "1.2.3",
      "@fixture/no-metadata": "1.2.3",
    },
  });
  writeJson(consumer, ".repoatlas/config.yaml", effective);
  writeJson(consumer, ".repoatlas/tsconfig.json", { files: ["./fixture.ts"] });
  write(consumer, ".repoatlas/fixture.ts", "export {}\n");
  for (const [filename, specifier] of [
    ["valid.js", "@fixture/lib"],
    ["node-only.js", "@fixture/lib/node"],
    ["tooling.js", "@fixture/lib/tooling"],
    ["unlisted-subpath.js", "@fixture/lib/unlisted"],
    ["version-mismatch.js", "@fixture/mismatch"],
    ["missing-metadata.js", "@fixture/no-metadata"],
  ]) {
    write(consumer, `apps/client/src/${filename}`, `import { fixture } from ${JSON.stringify(specifier)};\nvoid fixture;\n`);
  }
}

function check(cli) {
  const result = run(process.execPath, [cli, "check", "--format", "json", "--full"], consumer, [0, 1]);
  let report;
  try {
    report = JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`Installed CLI check did not emit JSON:\n${result.stdout}\n${result.stderr}`, { cause: error });
  }
  assert.equal(report.apiVersion, "repoatlas.analysis/v2");
  assert.deepEqual(report.errors, [], `consumer check should have no execution errors: ${JSON.stringify(report.errors)}`);
  assert.ok(report.graph && Array.isArray(report.graph.edges), "public CLI report must expose installed-consumer dependency edges");
  assert.ok(Array.isArray(report.graph.unknown), "public CLI graph must preserve unknown external-package evidence");
  return report;
}

function scenario(name, cli, verify) {
  const report = check(cli);
  verify(report);
  evidence.scenarios.push({
    name,
    status: report.status,
    diagnostics: report.diagnostics.map(({ ruleId, location }) => ({ ruleId, file: location?.file })),
    unknown: report.graph.unknown.map(({ path: file, reason }) => ({ path: file, reason })),
  });
  return report;
}

function hasDiagnostic(report, ruleId, filename) {
  return report.diagnostics.some((entry) => entry.ruleId === ruleId && entry.location?.file === filename);
}

function hasUnknown(report, filename, reasonPattern) {
  return report.graph.unknown.some((entry) => entry.path === filename && reasonPattern.test(entry.reason ?? ""));
}

function verifyUpstreamEslintFindings(cli) {
  const root = path.join(consumer, "lint-probe");
  const config = repositoryModelConfig({ apps: [], servers: [], packages: [], unmanaged: [] });
  for (const name of ["eslint", "typecheck", "knip"]) config.tooling.tools[name].enabled = name === "eslint";
  config.tooling.typescript.projects = [];
  config.tooling.tools.typecheck.projects = [];
  writeJson(root, "package.json", { name: "eslint-evidence-probe", version: "1.0.0", private: true, type: "module" });
  writeJson(root, ".repoatlas/config.yaml", config);
  writeJson(root, ".repoatlas/tsconfig.json", { compilerOptions: { allowJs: true }, include: ["../src/*.js"] });
  write(root, "src/sanitizer.js", String.raw`export const pattern = /\x00/;
export const escape = /\:/;
export function callback({}) {}
`);
  write(root, "src/callback.js", "export function other({}) {}\n");
  const failed = run(process.execPath, [cli, "lint", "--format", "json", "--full"], root, [1]);
  const report = JSON.parse(failed.stdout);
  assert.equal(report.status, "error");
  assert.deepEqual(report.diagnostics.filter(({ ruleId }) => ruleId === "QUALITY-002").map(({ ruleId, provider, severity, message, location }) =>
    ({ ruleId, provider, severity, message, location })), [{
    ruleId: "QUALITY-002",
    provider: { id: "eslint", rule: "no-control-regex" },
    severity: "error",
    message: "Unexpected control character(s) in regular expression: \\x00.",
    location: { file: "src/sanitizer.js", line: 1, column: 24 },
  }], "the registered control-character finding remains a public diagnostic");
  assert.deepEqual(report.errors, [], "ordinary installed upstream findings are diagnostics, not provider failures");
  for (const [ruleId, messageId, file, line, column, message] of [
    ["no-useless-escape", "unnecessaryEscape", "src/sanitizer.js", 2, 24, "Unnecessary escape character"],
    ["no-empty-pattern", "unexpected", "src/sanitizer.js", 3, 26, "Unexpected empty object pattern"],
    ["no-empty-pattern", "unexpected", "src/callback.js", 1, 23, "Unexpected empty object pattern"],
  ]) {
    assert.ok(report.diagnostics.some((entry) => entry.ruleId === ruleId && entry.evidence.messageId === messageId &&
      entry.location.file === file && entry.location.line === line && entry.location.column === column &&
      entry.message.includes(message) && entry.provider.id === "eslint" && entry.provider.rule === ruleId),
    JSON.stringify(report.diagnostics));
  }
  assert.ok(report.execution.records.some(({ executor, status, scope }) => executor.provider === "eslint" && status === "completed" && scope.coverage === "observed"));

  write(root, "src/sanitizer.js", "export const invalid = ;\n");
  const parserFailure = run(process.execPath, [cli, "lint", "--format", "json", "--full"], root, [1]);
  const invalid = JSON.parse(parserFailure.stdout);
  assert.ok(invalid.errors.some(({ stage, message }) => stage === "eslint" && message.includes("Parsing error")),
    "a genuine parser failure must retain its operational error and message");
  assert.ok(invalid.execution.records.some(({ executor, status, scope }) => executor.provider === "eslint" && status === "failed" && scope.coverage === "unknown"));

  write(root, "src/sanitizer.js", "export const repaired = true;\n");
  write(root, "src/callback.js", "export function other() {}\n");
  const repaired = JSON.parse(run(process.execPath, [cli, "lint", "--format", "json", "--full"], root).stdout);
  assert.deepEqual(repaired.errors, []);
  assert.ok(repaired.execution.records.some(({ executor, status, scope }) => executor.provider === "eslint" && status === "completed" && scope.coverage === "observed"));
  evidence.scenarios.push({ name: "mapped and upstream ESLint findings retain located diagnostics while parser failures retain unknown execution coverage", status: "passed",
    ordinaryViolationExit: failed.status, ordinaryCoverage: "observed", parserFailureExit: parserFailure.status,
    parserFailureCoverage: "unknown", repairedExit: 0 });
}

function runAcceptance() {
  assertSupportedNode();
  const cli = installPackedConsumer();
  installFakeExternalPackages();
  writeWorkspace();

  const nodePath = "apps/client/src/node-only.js";
  const toolingPath = "apps/client/src/tooling.js";
  const baseline = scenario("explicit external entry capabilities, unknown evidence, and independent boundaries", cli, (report) => {
    assert.ok(hasDiagnostic(report, "BOUNDARY-045", nodePath), "Node-only external runtime entry must trigger BOUNDARY-045");
    assert.ok(hasDiagnostic(report, "BOUNDARY-046", toolingPath), "tooling-only external entry must trigger BOUNDARY-046");
    assert.ok(!report.graph.unknown.some((entry) => entry.path === "apps/client/src/valid.js"),
      "version-matched browser/node root entry must have known capabilities");
    assert.ok(hasUnknown(report, "apps/client/src/version-mismatch.js", /installed version is 1\.2\.3/),
      "a declaration for a different installed version must stay unknown");
    assert.ok(hasUnknown(report, "apps/client/src/unlisted-subpath.js", /exact public entry/),
      "an installed but undeclared public subpath must stay unknown");
    assert.ok(hasUnknown(report, "apps/client/src/missing-metadata.js", /not declared/),
      "an installed package without externalPackages metadata must stay unknown");
    assert.ok(report.graph.edges.some((edge) => edge.path === "apps/client/src/valid.js" &&
      edge.specifier === "@fixture/lib" && edge.installedVersion === "1.2.3" && edge.status === "resolved"),
    "capability evidence must attach to a resolved installed package entry");
  });

  const disabled = structuredClone(configForConsumer());
  disabled.tooling.rules["BOUNDARY-045"] = false;
  writeWorkspace({ config: disabled });
  scenario("disabling BOUNDARY-045 leaves BOUNDARY-046 independent", cli, (report) => {
    assert.ok(!hasDiagnostic(report, "BOUNDARY-045", nodePath), "disabled BOUNDARY-045 must not report");
    assert.ok(hasDiagnostic(report, "BOUNDARY-046", toolingPath), "disabling BOUNDARY-045 must leave BOUNDARY-046 active");
  });

  const excepted = structuredClone(configForConsumer());
  excepted.tooling.rules["BOUNDARY-045"] = {
    enabled: true, severity: "error", exceptions: [nodePath], options: {},
  };
  writeWorkspace({ config: excepted });
  scenario("a BOUNDARY-045 path exception leaves BOUNDARY-046 independent", cli, (report) => {
    assert.ok(!hasDiagnostic(report, "BOUNDARY-045", nodePath), "the declared BOUNDARY-045 path exception must apply");
    assert.ok(hasDiagnostic(report, "BOUNDARY-046", toolingPath), "the BOUNDARY-045 exception must leave BOUNDARY-046 active");
  });

  verifyUpstreamEslintFindings(cli);

  evidence.baseline = {
    validEntryHasVersionEvidence: baseline.graph.edges.some((edge) => edge.path === "apps/client/src/valid.js" && edge.installedVersion === "1.2.3"),
    rootPackageHasNoOverrides: !Object.hasOwn(JSON.parse(fs.readFileSync(path.join(consumer, "package.json"), "utf8")), "overrides"),
  };
}

function saveEvidence() {
  evidence.finishedAt = new Date().toISOString();
  evidence.scratch = evidence.passed || keepOnFailure ? scratch : null;
  if (output) {
    const relative = path.relative(repository, output);
    assert.ok(path.isAbsolute(relative) || relative.startsWith(`..${path.sep}`),
      "--output must write outside the RepoAtlas checkout");
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`);
  }
  console.log(`CS2 consumer remediation evidence: ${JSON.stringify(evidence)}`);
  if (evidence.scratch) {
    if (!output) fs.writeFileSync(path.join(scratch, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`);
    console.log(`Consumer retained at ${scratch}`);
  } else {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

try {
  if (outputArgument >= 0 && !output) throw new Error("Usage: node scripts/acceptance/cs2-consumer-remediation.mjs [--output /tmp/evidence.json]");
  runAcceptance();
  evidence.passed = true;
} catch (error) {
  evidence.failure = { message: error.message, stack: error.stack };
  process.exitCode = 1;
} finally {
  saveEvidence();
}
