import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { repositoryModelConfig } from "./fixtures/repository-model.mjs";
import { nativeTypeScriptDevDependencies } from "./fixtures/typescript.mjs";
import { packageArchive } from "./package-archive.mjs";
import { loadSeedConfiguration } from "./fixtures/seeded-configuration.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-repository-review-"));
const toolsRoot = path.join(scratch, "installed-consumer");
const npm = path.join(path.dirname(process.execPath), process.platform === "win32" ? "npm.cmd" : "npm");
const offline = process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1";
const keepScratch = process.env.MONOATLAS_KEEP_REPOSITORY_REVIEW === "1";
const evidence = {
  apiVersion: "monoatlas.repository-review-acceptance/v1",
  installedConsumer: toolsRoot,
  offline,
  artifacts: [],
  scenarios: [],
};

function run(executable, args, cwd, acceptedStatuses = [0], timeout = 600_000) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 48 * 1024 * 1024,
    timeout,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false" },
  });
  if (result.error) throw result.error;
  assert.ok(acceptedStatuses.includes(result.status),
    `${executable} ${args.join(" ")} exited ${result.status}\nstdout:\n${result.stdout ?? ""}\nstderr:\n${result.stderr ?? ""}`);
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

function record(id, detail = {}) {
  evidence.scenarios.push({ id, status: "passed", ...detail });
}

function sha256(filename) {
  return createHash("sha256").update(fs.readFileSync(filename)).digest("hex");
}

function installConsumer() {
  fs.mkdirSync(toolsRoot, { recursive: true });
  jsonFile(toolsRoot, "package.json", { name: "monoatlas-repository-review-consumer", version: "1.0.0", private: true, type: "module" });
  const tarballs = ["analyzer", "cli"].map((name) => {
    const { filename, metadata: packed } = packageArchive(name, scratch);
    assert.ok(fs.existsSync(filename), `npm pack did not create ${name} tarball`);
    return { name, filename, sha256: sha256(filename), size: fs.statSync(filename).size, files: (packed.files ?? []).map(({ path: file }) => file) };
  });
  run(npm, ["install", ...(offline ? ["--offline"] : []), "--ignore-scripts", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...tarballs.map(({ filename }) => filename)], toolsRoot);
  const consumerRequire = createRequire(path.join(toolsRoot, "package.json"));
  const analyzerPackage = path.join(toolsRoot, "node_modules/@monoatlas/analyzer/package.json");
  const cli = path.join(toolsRoot, "node_modules/@monoatlas/cli/bin/matlas.js");
  const architecture = consumerRequire.resolve("@monoatlas/analyzer/architecture");
  const configuration = consumerRequire.resolve("@monoatlas/analyzer/config");
  assert.ok(fs.existsSync(cli), "CLI must load from installed tarball");
  assert.ok(architecture.startsWith(path.join(toolsRoot, "node_modules/@monoatlas/analyzer")), "architecture API must resolve inside installed consumer");
  evidence.artifacts.push(...tarballs.map(({ name, filename, sha256: digest, size, files }) => ({
    name, filename: path.basename(filename), sha256: digest, size, fileCount: files.length,
  })));
  evidence.versions = {
    node: process.version,
    npm: run(npm, ["--version"], toolsRoot).stdout.trim(),
    analyzer: JSON.parse(fs.readFileSync(analyzerPackage, "utf8")).version,
    cli: JSON.parse(fs.readFileSync(path.join(toolsRoot, "node_modules/@monoatlas/cli/package.json"), "utf8")).version,
  };
  return { cli, architecture, configuration, tarballs: tarballs.map(({ filename }) => filename) };
}

function configForFixture() {
  const config = repositoryModelConfig({
    apps: [{ id: "client", workspaceId: "client", root: "apps/client", units: ["orders"] }],
    servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }],
    packages: [{ id: "contracts", workspaceId: "contracts", root: "packages/contracts", name: "@example/contracts", capabilities: ["browser", "node"] }],
    unmanaged: [],
  });
  for (const tool of ["eslint", "typecheck", "knip"]) config.tooling.tools[tool].enabled = false;
  config.tooling.rules["DEPS-003"] = true;
  config.tooling.tools.output.format = "json";
  config.tooling.typescript.projects = ["apps/client/tsconfig.json", "services/api/tsconfig.json", "packages/contracts/tsconfig.json"];
  config.tooling.typescript.lintProject = "packages/contracts/tsconfig.json";
  config.tooling.tools.typecheck.projects = ["packages/contracts/tsconfig.json"];
  return config;
}

function createAnalysisWorkspace(root, config) {
  jsonFile(root, "package.json", {
    name: "monoatlas-review-analysis-fixture", version: "1.0.0", private: true, type: "module",
    workspaces: ["apps/*", "services/*", "packages/*"], dependencies: { "@example/contracts": "1.0.0" },
    devDependencies: nativeTypeScriptDevDependencies,
  });
  for (const [relative, name] of [["apps/client", "@example/client"], ["services/api", "@example/api"], ["packages/contracts", "@example/contracts"]]) {
    const manifest = { name, version: "1.0.0", private: true, type: "module" };
    if (relative === "packages/contracts") manifest.exports = { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" } };
    jsonFile(root, `${relative}/package.json`, manifest);
    jsonFile(root, `${relative}/tsconfig.json`, { compilerOptions: { rootDir: "src", outDir: "dist" }, include: ["src"] });
  }
  write(root, "apps/client/src/features/orders/domain/order.ts",
    'import type { OrderContract } from "@example/contracts";\nimport { runtimeContract } from "@example/contracts";\nexport const orderId: string = \'ready\';\n' +
    "export const loadOptional = (specifier: string) => import(specifier);\nvoid (null as unknown as OrderContract);\n");
  write(root, "services/api/src/index.ts", "export const serverReady: boolean = true;\n");
  write(root, "packages/contracts/src/index.ts", "export interface OrderContract { readonly id: string }\n");
  write(root, "packages/contracts/dist/index.d.ts", "export interface OrderContract { readonly id: string }\n");
  write(root, ".gitignore", "node_modules/\n");
  jsonFile(root, ".monoatlas/config.yaml", config);
}

function cliJson(cli, cwd, args, acceptedStatuses = [0, 1]) {
  const result = run(process.execPath, [cli, ...args, "--format", "json", "--full"], cwd, acceptedStatuses);
  try { return { ...result, json: JSON.parse(result.stdout) }; }
  catch (error) { throw new Error(`Installed CLI did not emit JSON for ${args.join(" ")}\n${result.stdout}\n${result.stderr}`, { cause: error }); }
}

function verifyOverloadedContext(cli, root, api) {
  const config = configForFixture();
  config.packages.contracts.contract = api.renderPackageBlueprint({
    name: "@example/contracts", blueprint: "contracts", distribution: "publishable", examples: false,
  }).contract;
  jsonFile(root, ".monoatlas/config.yaml", config);
  const file = "packages/contracts/src/index.ts";
  const consumer = "apps/client/src/features/orders/domain/order.ts";
  const signatures = ["export function parseOrder(value: string): string;", "export function parseOrder(value: number): number;"];
  write(root, file, [...signatures, "export function parseOrder(value: string | number) { return value; }"].join("\n"));
  write(root, consumer, 'import { parseOrder } from "@example/contracts";\nexport const orderId = parseOrder(1);\n');
  const args = ["--symbol", "parseOrder"];
  for (const target of [[], [file]]) {
    const result = cliJson(cli, root, ["context", ...target, ...args], [0]).json;
    assert.equal(result.status, "resolved");
    assert.equal(result.declaration.path, file);
    assert.equal(result.declaration.line, 3);
    assert.deepEqual(result.declaration.overloads, signatures.map((signature, i) => ({ signature, line: i + 1, column: 17 })));
    assert.equal(result.declarations.length, 1);
    assert.equal(result.owner.packageId, "contracts");
    assert.ok(result.publicEntries.some(({ key, source }) => key === "." && source === file));
    assert.ok(result.consumers.includes(consumer));
  }
  const text = run(process.execPath, [cli, "context", file, ...args, "--format", "text"], root).stdout;
  assert.ok(text.includes(`${file}:3 (implementation)`));
  assert.ok(signatures.every((signature, i) => text.includes(`${file}:${i + 1}:17  ${signature}`)));
  write(root, "services/api/src/index.ts", "export function parseOrder() {}\n");
  const ambiguous = cliJson(cli, root, ["context", ...args], [1]).json;
  assert.equal(ambiguous.status, "ambiguous");
  assert.equal(ambiguous.candidates.length, 2);
  assert.equal(cliJson(cli, root, ["context", file, ...args], [0]).json.declaration.line, 3);
  record("installed context groups overloads and preserves distinct implementations");
}

function configForSeed(api) {
  const config = repositoryModelConfig({
    apps: [
      { id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] },
      { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["users"] },
    ],
    servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }],
    packages: [{ id: "contracts", workspaceId: "contracts", root: "packages/contracts", name: "@example/contracts", capabilities: ["browser", "node"] }],
    unmanaged: [],
  });
  const blueprint = api.renderPackageBlueprint({ name: "@example/contracts", blueprint: "contracts", distribution: "source", examples: false });
  config.packages.contracts.contract = blueprint.contract;
  config.packages.contracts.capabilities = blueprint.capabilities;
  config.packages.contracts.policy = blueprint.policy;
  for (const tool of ["eslint", "typecheck", "knip"]) config.tooling.tools[tool].enabled = false;
  return config;
}

function snapshot(root) {
  const entries = new Map();
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (["node_modules", ".git"].includes(entry.name)) continue;
      const filename = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(filename);
      else entries.set(path.relative(root, filename), fs.readFileSync(filename));
    }
  };
  visit(root);
  return entries;
}

try {
  const { cli, architecture, configuration, tarballs } = installConsumer();
  const api = await import(pathToFileURL(architecture).href);
  for (const name of ["readAnalysisReviewReport", "compareAnalysisReports", "compareRepositoryDesigns", "getRepositoryDesignGraphs", "createRepositoryDesign", "createRepositorySeedProject"]) {
    assert.equal(typeof api[name], "function", `installed architecture API must export ${name}`);
  }
  assert.equal(api.createRepositoryDesign instanceof Function, true);
  record("installed browser-safe architecture exports resolve from tarball", { exports: ["readAnalysisReviewReport", "compareAnalysisReports", "compareRepositoryDesigns", "getRepositoryDesignGraphs", "createRepositorySeedProject"] });

  const fixtureRoot = path.join(scratch, "analysis-workspace");
  fs.mkdirSync(fixtureRoot);
  createAnalysisWorkspace(fixtureRoot, configForFixture());
  run(npm, ["install", "--ignore-scripts", "--no-audit", "--no-fund", ...(offline ? ["--offline"] : [])], fixtureRoot);
  const check = cliJson(cli, fixtureRoot, ["check"]);
  const report = check.json;
  assert.equal(report.apiVersion, "monoatlas.analysis/v2");
  assert.ok(report.configuration?.fingerprint, "real CLI analysis report must include configuration fingerprint");
  assert.ok(report.freshness && Object.hasOwn(report.freshness, "fingerprint"), "real CLI analysis report must include input fingerprint evidence");
  assert.ok(Array.isArray(report.diagnostics) && Array.isArray(report.errors) && Array.isArray(report.unknown));
  assert.ok(Array.isArray(report.execution?.records));
  assert.ok(report.errors.some(({ code }) => code === "missing-artifact"), "fixture must produce a real workspace graph error");
  assert.ok(report.graph.unknown.length > 0, "fixture must produce real unknown import evidence");
  for (const tool of ["eslint", "knip", "typecheck"]) {
    assert.ok(report.execution.records.some((record) => {
      const provider = record.executor?.provider === "typescript" ? "typecheck" : record.executor?.provider;
      return provider === tool && ["disabled", "not-run", "not-selected"].includes(record.status);
    }),
      `CLI report must preserve disabled ${tool} control evidence: ${JSON.stringify(report.execution.records)}`);
  }
  assert.ok(report.graph?.nodes?.length && report.graph.edges, "CLI check must produce observed v2 workspace graph");
  const imported = api.readAnalysisReviewReport(report);
  assert.equal(imported.validation.status, "valid", JSON.stringify(imported.validation));
  assert.equal(imported.source.apiVersion, "monoatlas.analysis/v2");
  assert.equal(imported.source.analyzerVersion, report.analyzerVersion ?? null);
  assert.equal(imported.source.configFingerprint, report.configuration.fingerprint);
  assert.equal(imported.source.inputFingerprint, report.freshness.fingerprint);
  assert.deepEqual(imported.analysis.diagnostics, report.diagnostics);
  assert.deepEqual(imported.analysis.errors, report.errors);
  assert.deepEqual(imported.analysis.unknown, report.unknown);
  assert.deepEqual(imported.analysis.execution, report.execution);
  assert.deepEqual(imported.graphs.imports.edges, report.graph.edges);
  assert.deepEqual(imported.graphs.imports.unknown, report.graph.unknown);
  assert.deepEqual(imported.graphs.imports.errors, report.graph.errors);
  record("installed report importer accepts real CLI analysis/v2", {
    status: report.status,
    configFingerprint: report.configuration.fingerprint,
    inputFingerprint: report.freshness.fingerprint,
    diagnostics: report.diagnostics.length,
    errors: report.errors.length,
    unknown: report.unknown.length,
    controls: report.execution.records.filter((record) => ["disabled", "not-run", "not-selected"].includes(record.status)).length,
  });

  const reportDirectory = path.join(scratch, "analysis-reports");
  const contextResult = cliJson(cli, fixtureRoot, ["context", "packages/contracts/src/index.ts", "--symbol", "OrderContract"]);
  const context = contextResult.json;
  assert.equal(context.apiVersion, "monoatlas.agent-context/v1");
  assert.equal(context.status, "resolved");
  assert.equal(context.declaration.name, "OrderContract");
  assert.equal(context.declaration.path, "packages/contracts/src/index.ts");
  assert.equal(context.owner.packageId, "contracts");
  assert.ok(context.consumers.includes("apps/client/src/features/orders/domain/order.ts"),
    `context must identify the actual cross-owner importer: ${JSON.stringify(context.consumers)}`);
  assert.ok(Array.isArray(context.publicEntries));
  assert.ok(Array.isArray(context.verification.relatedTests));
  const component = "apps/client/src/features/orders/ui/components/order-card.tsx";
  write(fixtureRoot, component, "export function OrderCard() { return null; }\n");
  const policyReport = cliJson(cli, fixtureRoot, ["context", "--symbol", "OrderCard"], [0]).json;
  assert.ok(policyReport.verification.applicableRules.some((rule) => rule.ruleId === "BOUNDARY-006" &&
    rule.importSource.sourceType === "feature-ui" && rule.applicability === "applicable"));
  assert.ok(!policyReport.verification.applicableRules.some((rule) => rule.ruleId === "BOUNDARY-022"));
  const policyText = run(process.execPath, [cli, "context", component, "--full"], fixtureRoot).stdout;
  assert.match(policyText, /BOUNDARY-006 \(violation severity: error\)/);
  assert.doesNotMatch(policyText, /BOUNDARY-022|\(unknown, error\)/);
  const missingContext = cliJson(cli, fixtureRoot, ["context", "packages/contracts/src/index.ts", "--symbol", "MissingContract"]);
  assert.equal(missingContext.json.status, "not-found", "context must report an exact symbol miss instead of silently using the path");
  record("installed context query resolves a symbol and its managed consumer", {
    symbol: context.declaration.qualifiedName,
    owner: context.owner.packageId,
    consumers: context.consumers,
    verificationStatus: context.verification.status,
    unknownSymbolStatus: missingContext.json.status,
  });

  write(fixtureRoot, "packages/contracts/dist/index.js", "export {};\n");
  write(fixtureRoot, "apps/client/src/features/orders/domain/order.ts",
    'import type { OrderContract } from "@example/contracts";\n' +
    "export const orderId: string = \"ready\";\nvoid (null as unknown as OrderContract);\n");
  run("git", ["init", "--quiet"], fixtureRoot);
  run("git", ["add", "-A"], fixtureRoot);
  run("git", ["-c", "user.name=MonoAtlas Acceptance", "-c", "user.email=monoatlas@example.invalid",
    "commit", "--quiet", "-m", "base"], fixtureRoot);
  const baseRevision = run("git", ["rev-parse", "HEAD"], fixtureRoot).stdout.trim();
  const emptySince = cliJson(cli, fixtureRoot, ["check", "--since", baseRevision]).json;
  assert.equal(emptySince.apiVersion, "monoatlas.analysis-skip/v1");
  assert.equal(emptySince.status, "not-run");
  assert.equal(emptySince.reason, "no-changed-paths");
  assert.equal(Object.hasOwn(emptySince, "execution"), false, "empty --since must skip analysis providers");
  write(fixtureRoot, "apps/client/src/features/orders/domain/order.ts",
    'import type { OrderContract } from "@example/contracts";\n' +
    "export const orderId: string = \"changed\";\nvoid (null as unknown as OrderContract);\n");
  const changedSince = cliJson(cli, fixtureRoot, ["check", "--since", baseRevision], [0, 1, 2]).json;
  assert.equal(changedSince.apiVersion, "monoatlas.analysis/v2");
  assert.equal(changedSince.scope.mode, "affected");
  assert.equal(changedSince.scope.requested.baseRevision, baseRevision);
  assert.deepEqual(changedSince.scope.requested.paths, ["apps/client/src/features/orders/domain/order.ts"]);
  assert.ok(changedSince.scope.selectedWorkspaceIds.includes("client"));
  assert.ok(!changedSince.scope.selectedWorkspaceIds.includes("api"),
    `known client-only change should leave the API workspace outside its scope: ${JSON.stringify(changedSince.scope)}`);
  record("installed --since skips empty diffs and resolves changed paths against a commit", {
    emptyStatus: emptySince.status,
    baseRevision,
    changedPaths: changedSince.scope.requested.paths,
    selectedWorkspaceIds: changedSince.scope.selectedWorkspaceIds,
    fallbackReasons: changedSince.scope.fallbackReasons,
  });

  write(fixtureRoot, "apps/client/src/features/orders/domain/order.ts",
    'import type { OrderContract } from "@example/contracts";\n' +
    "export const orderId: string = \"ready\";\nvoid (null as unknown as OrderContract);\n");
  const beforeReviewResult = cliJson(cli, fixtureRoot, ["check"], [0, 1]);
  assert.deepEqual(beforeReviewResult.json.errors, [], "comparison baseline must have complete provider evidence");
  assert.equal(beforeReviewResult.json.graph.apiVersion, "monoatlas.workspace-graph/v1");
  assert.equal(beforeReviewResult.json.graph.adapterVersion, 1);
  assert.deepEqual(beforeReviewResult.json.graph.errors, []);
  assert.deepEqual(beforeReviewResult.json.graph.unknown, [], "comparison baseline must have complete dependency evidence");
  const beforeReportPath = jsonFile(reportDirectory, "before.json", beforeReviewResult.json);
  const changedReviewConfig = structuredClone(configForFixture());
  changedReviewConfig.tooling.rules["DEPS-003"] = false;
  jsonFile(fixtureRoot, ".monoatlas/config.yaml", changedReviewConfig);
  write(fixtureRoot, "services/api/src/index.ts",
    'import type { OrderContract } from "@example/contracts";\n' +
    "export const serverReady: boolean = true;\nexport const currentContract: OrderContract = { id: \"ready\" };\n");
  const afterResult = cliJson(cli, fixtureRoot, ["check"], [0, 1, 2]);
  assert.equal(afterResult.json.apiVersion, "monoatlas.analysis/v2");
  assert.deepEqual(afterResult.json.errors, [], "comparison result must have complete provider evidence");
  const afterReportPath = jsonFile(reportDirectory, "after.json", afterResult.json);
  const review = cliJson(cli, fixtureRoot, ["review", beforeReportPath, afterReportPath]).json;
  assert.equal(review.apiVersion, "monoatlas.analysis-comparison/v1");
  const installedComparison = api.compareAnalysisReports(beforeReviewResult.json, afterResult.json);
  assert.equal(installedComparison.apiVersion, "monoatlas.analysis-comparison/v1");
  assert.equal(installedComparison.validation.status, "valid", "installed public API must compare two real CLI reports");
  assert.equal(installedComparison.status, review.status, "public API and installed CLI must agree on comparison status");
  assert.ok(installedComparison.policyChanges.changed.some((change) => change.before.ruleId === "DEPS-003" && change.after.ruleId === "DEPS-003"),
    `installed public API must identify the changed policy control: ${JSON.stringify(installedComparison.policyChanges)}`);
  assert.ok(installedComparison.dependencies.introduced.some((edge) => edge.path === "services/api/src/index.ts"),
    `installed public API must identify the real consumer edge: ${JSON.stringify(installedComparison.dependencies)}`);
  assert.deepEqual(installedComparison.policyChanges, review.policyChanges, "installed public API and CLI review must report the same policy comparison");
  assert.deepEqual(installedComparison.dependencies, review.dependencies, "installed public API and CLI review must report the same dependency comparison");
  const serializedComparison = api.compareAnalysisReports(JSON.stringify(beforeReviewResult.json), JSON.stringify(afterResult.json));
  assert.deepEqual(serializedComparison, installedComparison, "installed public API must accept serialized real reports as used by the browser");
  assert.ok(review.policyChanges.changed.some((change) => change.before.ruleId === "DEPS-003" && change.after.ruleId === "DEPS-003"),
    `review must expose a policy change even when findings are absent: ${JSON.stringify(review.policyChanges)}`);
  assert.ok(review.dependencies.introduced.some((edge) => edge.path === "services/api/src/index.ts"),
    `review must identify the newly observed consumer edge: ${JSON.stringify(review.dependencies)}`);
  assert.ok(review.verification.completedRulePaths.sharedCount > 0);
  assert.deepEqual(installedComparison.verification.completedRulePaths, review.verification.completedRulePaths);
  assert.ok(Array.isArray(review.verification.changed));
  assert.ok(Array.isArray(review.limitations));
  record("installed compareAnalysisReports matches CLI review for real object and serialized reports", {
    policyChanges: review.policyChanges.changed.length,
    dependenciesAdded: review.dependencies.introduced.length,
    verificationChanges: review.verification.changed.length,
    limitations: review.limitations.length,
  });

  // Mutate one recorded identity field at a time; the installed CLI must retain
  // the evidence boundary even when the reports otherwise describe the same run.
  const baseline = structuredClone(beforeReviewResult.json);
  const provider = baseline.toolchain.providers.find((entry) => typeof entry.version === "string" && typeof entry.manifest === "string");
  assert.ok(provider, "fixture must expose a versioned provider and installation path");
  const baselinePath = jsonFile(reportDirectory, "toolchain-baseline.json", baseline);
  const identical = cliJson(cli, fixtureRoot, ["review", baselinePath, baselinePath]).json;
  assert.equal(identical.freshness.toolchain.status, "matching");
  for (const kind of ["version", "path", "missing"]) {
    const changed = structuredClone(baseline);
    const target = changed.toolchain.providers.find((entry) => entry.name === provider.name);
    if (kind === "version") target.version += ".changed";
    if (kind === "path") target.manifest += ".moved";
    if (kind === "missing") delete changed.freshness.toolchainFingerprint;
    else changed.freshness.toolchainFingerprint += ".changed";
    const changedPath = jsonFile(reportDirectory, `toolchain-${kind}.json`, changed);
    const comparison = cliJson(cli, fixtureRoot, ["review", baselinePath, changedPath]).json;
    assert.equal(comparison.findings.status, "partial");
    assert.equal(comparison.freshness.toolchain.status, kind === "missing" ? "unknown" : "changed");
    assert.equal(comparison.freshness.toolchain.versionsChanged, kind === "version");
    assert.equal(comparison.freshness.toolchain.locationsChanged, kind === "path");
    assert.deepEqual(comparison.verification.completedRulePaths, identical.verification.completedRulePaths);
  }
  record("installed review identifies toolchain version, location, and missing fingerprint evidence");

  const withoutRevision = api.readAnalysisReviewReport(report, { expectedConfigFingerprint: report.configuration.fingerprint });
  assert.equal(withoutRevision.freshness.configuration.status, "current");
  assert.equal(withoutRevision.freshness.input.status, "unknown", "input freshness cannot be asserted without an independent revision");
  assert.equal(withoutRevision.freshness.status, "unknown");
  const staleConfig = api.readAnalysisReviewReport(report, { expectedConfigFingerprint: "changed-config-fingerprint" });
  assert.equal(staleConfig.freshness.configuration.status, "stale");
  assert.equal(staleConfig.freshness.status, "stale");
  const explicitUnknown = api.readAnalysisReviewReport({ ...report, freshness: { status: "unknown", fingerprint: null } }, {
    expectedConfigFingerprint: report.configuration.fingerprint,
  });
  assert.equal(explicitUnknown.freshness.status, "unknown");
  assert.deepEqual(explicitUnknown.analysis.errors, report.errors);
  assert.deepEqual(explicitUnknown.analysis.unknown, report.unknown);
  record("report freshness requires independent input revision and detects config changes");
  verifyOverloadedContext(cli, fixtureRoot, api);

  const seedRoot = path.join(scratch, "seed-workspace");
  fs.mkdirSync(seedRoot);
  const seedConfig = configForSeed(api);
  const design = api.createRepositoryDesign(seedConfig);
  assert.equal(design.apiVersion, "monoatlas.repository-design/v2");
  assert.equal(design.config.architectureVersion, 3);
  const declaredGraphs = api.getRepositoryDesignGraphs(design.config);
  assert.equal(declaredGraphs.imports.status, "not-run");
  assert.equal(declaredGraphs.execution.status, "not-run");
  const changedConfig = structuredClone(seedConfig);
  changedConfig.packages.contracts.policy.enabled = false;
  const comparison = api.compareRepositoryDesigns(design, api.createRepositoryDesign(changedConfig));
  assert.equal(comparison.status, "changed");
  assert.equal(comparison.consumers.before.status, "unknown");
  const apiProject = api.createRepositorySeedProject(design);
  assert.deepEqual(apiProject.config, design.config);
  assert.deepEqual(api.readRepositoryConfiguration(apiProject.config), seedConfig);
  assert.ok(apiProject.fingerprint);
  assert.ok(apiProject.entries.some(({ repositoryOwners }) => repositoryOwners?.some(({ kind }) => kind === "application")));
  assert.ok(apiProject.entries.some(({ repositoryOwners }) => repositoryOwners?.some(({ kind }) => kind === "server")));
  assert.ok(apiProject.entries.some(({ repositoryOwners }) => repositoryOwners?.some(({ kind }) => kind === "package")));
  jsonFile(seedRoot, "design.json", design);
  const beforeDryRun = snapshot(seedRoot);
  const dryRunOutput = cliJson(cli, seedRoot, ["seed", "--design", "design.json", "--dry-run"]).json;
  const dryRun = dryRunOutput.seed ?? dryRunOutput;
  assert.deepEqual(snapshot(seedRoot), beforeDryRun, "seed dry-run must not write project entries");
  assert.equal(dryRun.fingerprint, apiProject.fingerprint);
  assert.deepEqual(dryRun.design.config, apiProject.config);
  assert.deepEqual(dryRun.projection, apiProject.entries);
  assert.deepEqual(dryRun.entries, apiProject.entries);
  const writtenOutput = cliJson(cli, seedRoot, ["seed", "--design", "design.json"]).json;
  const written = writtenOutput.seed ?? writtenOutput;
  assert.equal(written.fingerprint, apiProject.fingerprint);
  assert.deepEqual(written.design.config, apiProject.config);
  assert.deepEqual(written.projection, apiProject.entries);
  assert.deepEqual(written.entries, apiProject.entries);
  const configApi = await import(pathToFileURL(configuration).href);
  const seedDeclaration = loadSeedConfiguration(configApi, seedRoot).authored;
  assert.equal(seedDeclaration.architectureVersion, 4);
  assert.deepEqual(seedDeclaration, apiProject.authoredConfig);
  assert.deepEqual(api.readRepositoryConfiguration(seedDeclaration), seedConfig);
  for (const entry of apiProject.entries.filter(({ kind }) => kind === "file")) {
    assert.equal(fs.readFileSync(path.join(seedRoot, entry.path), "utf8"), entry.content, `seed writer must write ${entry.path}`);
  }
  run(npm, ["install", ...(offline ? ["--offline"] : []), "--no-audit", "--no-fund", "--no-save", "--no-package-lock", ...tarballs], seedRoot);
  run(npm, ["run", "build"], seedRoot);
  run(npm, ["test"], seedRoot);
  const tsc = path.join(seedRoot, "node_modules/@typescript/native/bin/tsc");
  run(process.execPath, [tsc, "--noEmit", "-p", seedConfig.tooling.paths.tsconfig], seedRoot);
  run(process.execPath, [tsc, "--noEmit", "-p", seedConfig.tooling.typescript.lintProject], seedRoot);
  record("multi-owner installed seed builds, tests and typechecks", { clients: 2, servers: 1, packages: 1,
    build: "passed", tests: "passed", rootTypecheck: "passed", lintProjectTypecheck: "passed" });
  const protectedEntry = apiProject.entries.find(({ kind, path: relative }) => kind === "file" && relative !== ".monoatlas/config.yaml");
  assert.ok(protectedEntry, "seed projection must include a generated file to protect");
  write(seedRoot, protectedEntry.path, "user-owned content\n");
  const beforeRejectedOverwrite = snapshot(seedRoot);
  const overwrite = run(process.execPath, [cli, "seed", "--design", "design.json", "--format", "json"], seedRoot, [1]);
  assert.match(overwrite.stderr + overwrite.stdout, /exist|overwrite|already/i, "seed must reject overwriting existing project entries");
  assert.deepEqual(snapshot(seedRoot), beforeRejectedOverwrite, "rejected seed must preserve the conflicting user file");
  record("multi-owner repository design API and installed CLI seed agree", {
    owners: ["client applications", "server", "package"], entries: apiProject.entries.length, fingerprint: apiProject.fingerprint,
    dryRunAndWriteMatch: true, overwriteRejected: true, designComparison: comparison.status,
  });

  const help = run(process.execPath, [cli, "help", "seed"], seedRoot, [0]);
  assert.match(help.stdout + help.stderr, /seed --design|--design/i);
  const badArgs = run(process.execPath, [cli, "seed", "--unsupported-r9-flag"], seedRoot, [1]);
  assert.match(badArgs.stderr + badArgs.stdout, /unknown|option|usage/i);
  record("installed CLI seed help and argument errors are scoped");

  const ownerProbe = structuredClone(beforeReviewResult.json);
  const completed = ownerProbe.execution.records.find((entry) => entry.owner?.kind === "application" &&
    entry.status === "completed" && entry.scope?.paths?.length);
  assert.ok(completed, "the installed report must include a completed application record");
  const referenceProbe = structuredClone(ownerProbe);
  referenceProbe.execution.records = [{ ...completed, owner: "application:" + completed.owner.applicationId }];
  ownerProbe.execution.records = [completed];
  const grouped = api.compareAnalysisReports(ownerProbe, referenceProbe).verification.completedRulePathsByOwner;
  assert.equal(grouped.owners.length, 1);
  assert.equal(grouped.owners[0].sharedCount, new Set(completed.scope.paths).size);
  assert.deepEqual(grouped.unbound, { before: 0, after: 0 });
  record("qualified testing references and structured application owners share evidence");

  console.log(JSON.stringify({ ...evidence, status: "passed" }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ ...evidence, status: "failed", error: error.stack ?? String(error) }, null, 2));
  process.exitCode = 1;
} finally {
  if (!keepScratch) fs.rmSync(scratch, { recursive: true, force: true });
}
