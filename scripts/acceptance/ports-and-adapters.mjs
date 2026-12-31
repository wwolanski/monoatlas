import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { packageArchive } from "./package-archive.mjs";
import { loadSeedConfiguration, updateSeedConfiguration } from "./fixtures/seeded-configuration.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
let configApi;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-ports-and-adapters-"));
const consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const rule = "BOUNDARY-039";
const orders = "client/src/features/orders";
const billing = "client/src/features/billing";
let cli = path.join(repository, "packages/cli/bin/matlas.js");
let passed = false;
const seedWarningReceipt = [];

function isCommentOnly(contents) {
  return contents.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").trim() === "";
}

function run(executable, args, cwd = consumer, status = 0) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 180_000,
    env: { ...process.env, CI: "1", NO_COLOR: "1" },
  });
  if (result.error) throw result.error;
  if (result.status !== status) {
    assert.equal(result.status, status, `${executable} ${args.join(" ")}\n${result.stdout.slice(0, 12000)}\n${result.stderr.slice(0, 12000)}`);
  }
  return result.stdout;
}

function write(relativePath, contents) {
  const target = path.join(consumer, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return target;
}

function command(args, status = 0, cwd = consumer) {
  return JSON.parse(run(process.execPath, [cli, ...args, "--format", "json", "--full"], cwd, status));
}

function lint(status = 0, cwd = consumer) {
  const result = command(["lint", "--eslint-only"], status, cwd);
  assert.deepEqual(result.errors, [], "the consumer must not fail because an analyzer or provider failed");
  return result;
}

function nativeLint(status = 1, cwd = consumer) {
  return command(["lint"], status, cwd);
}

function diagnosticsFor(result, relativePath) {
  return result.diagnostics.filter(({ location }) => location?.file === relativePath);
}

function assertSeedDiagnostics(result, seedRoot, scenario, { nativeFindings = [] } = {}) {
  assert.deepEqual(result.errors, [], `${scenario} seed check must have no MonoAtlas errors`);
  const deadWarnings = result.diagnostics.filter(({ ruleId }) => ruleId === "DEAD-001");
  const paths = deadWarnings.map(({ severity, location, evidence, provider }) => {
    assert.equal(severity, "warning", `${scenario} DEAD-001 findings must remain warnings`);
    assert.equal(evidence?.issueType, "files", `${scenario} DEAD-001 findings must report file evidence`);
    assert.equal(provider?.id, "knip", `${scenario} DEAD-001 findings must come from Knip`);
    assert.equal(provider?.rule, "files", `${scenario} DEAD-001 findings must report Knip's files check`);
    const relative = location?.file?.replaceAll("\\", "/");
    assert.match(relative ?? "", /^client\/src\//,
      `${scenario} DEAD-001 location must be a generated client source starter: ${relative}`);
    assert.match(relative, /\.(?:[cm]?[jt]sx?)$/i,
      `${scenario} DEAD-001 location must be a generated source file: ${relative}`);
    assert.equal(evidence?.item?.name, relative, `${scenario} DEAD-001 evidence must match its generated source path`);
    const contents = fs.readFileSync(path.join(seedRoot, relative), "utf8");
    assert.ok(isCommentOnly(contents),
      `${scenario} DEAD-001 location must still be a comment-only optional starter: ${relative}`);
    return relative;
  }).sort();
  const nativeRuleIds = new Set(["API-027", "API-028", "API-029", "BOUNDARY-077"]);
  const nativePortDiagnostics = result.diagnostics.filter(({ ruleId }) => nativeRuleIds.has(ruleId))
    .map(({ ruleId, severity, location, evidence, provider }) => ({ ruleId, severity,
      file: location?.file ?? null, provider: provider?.id ?? null, providerRule: provider?.rule ?? null,
      assessment: evidence?.assessment?.status ?? evidence?.assessment?.outcome ?? null }));
  const expectedNativePortDiagnostics = nativeFindings.map(({ ruleId, file, assessment }) => ({
    ruleId, severity: "error", file, provider: "monoatlas",
    providerRule: ruleId === "API-029" ? "extension-realization" : "port-realization", assessment,
  }));
  assert.deepEqual(nativePortDiagnostics, expectedNativePortDiagnostics,
    `${scenario} must report only the exact native architecture obligations expected for this optional starter state`);
  const dependencyWarnings = result.diagnostics.filter(({ ruleId }) => ruleId !== "DEAD-001" && !nativeRuleIds.has(ruleId));
  const expectedDependencyWarning = [];
  assert.deepEqual(dependencyWarnings.map(({ ruleId, severity, location, evidence, provider }) => ({
    ruleId,
    severity,
    file: location?.file ?? null,
    issueType: evidence?.issueType ?? null,
    dependency: evidence?.item?.name ?? null,
    provider: provider?.id ?? null,
    providerRule: provider?.rule ?? null,
  })), expectedDependencyWarning,
  `${scenario} must not retain an unused test-helper dependency warning`);
  assert.equal(new Set(paths).size, paths.length, `${scenario} DEAD-001 warning paths must be unique`);
  seedWarningReceipt.push({
    scenario,
    count: result.diagnostics.length,
    paths,
    diagnostics: result.diagnostics.map(({ ruleId, severity, location, evidence, provider }) => ({
      ruleId,
      severity,
      file: location?.file ?? null,
      issueType: evidence?.issueType ?? null,
      item: evidence?.item?.name ?? null,
      provider: provider?.id ?? null,
      providerRule: provider?.rule ?? null,
      providerVersion: provider?.version ?? null,
    })).sort((left, right) => `${left.ruleId}:${left.file}`.localeCompare(`${right.ruleId}:${right.file}`)),
  });
}

function assertOneRule(result, relativePath, ruleId) {
  const diagnostics = diagnosticsFor(result, relativePath);
  assert.deepEqual(diagnostics.map(({ ruleId: actual }) => actual), [ruleId],
    `expected only ${ruleId} at ${relativePath}; received ${JSON.stringify(diagnostics)}`);
  return diagnostics[0];
}

function assertApi006Execution(result, relativePath, coverage, reason) {
  const records = result.execution.records.filter((entry) => entry.ruleId === "API-006" &&
    entry.scope.paths.includes(relativePath));
  assert.equal(records.length, 1, `expected one public API-006 execution record for ${relativePath}`);
  const [record] = records;
  assert.equal(record.status, "completed", `API-006 must complete for ${relativePath}`);
  assert.equal(record.scope.coverage, coverage, `API-006 coverage for ${relativePath}`);
  if (reason) assert.ok(record.scope.description.includes(reason),
    `API-006 uncertainty for ${relativePath} must identify ${reason}`);
  return record;
}

function assertExecution(result, relativePath, coverage) {
  const record = result.execution.records.find((entry) => entry.ruleId === rule &&
    entry.scope.paths.includes(relativePath));
  assert.ok(record, `expected execution evidence for ${rule} at ${relativePath}`);
  assert.equal(record.status, "completed");
  assert.equal(record.scope.coverage, coverage);
  assert.ok(record.scope.description.length > 0);
  return record;
}

function saveConfig(mutator) {
  return updateSeedConfiguration(configApi, consumer, mutator);
}

function featureArchitecture(config, applicationId, featureName) {
  const feature = config.applications[applicationId].architecture.features[featureName];
  feature.extensions ??= {};
  feature.decisions ??= {};
  return feature;
}

function snapshotFiles(ignoredPaths = new Set()) {
  const snapshot = new Map();
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(target);
      else {
        const relative = path.relative(consumer, target);
        if (![...ignoredPaths].some((ignored) => relative === ignored || relative.startsWith(`${ignored}/`))) {
          snapshot.set(relative, createHash("sha256").update(fs.readFileSync(target)).digest("hex"));
        }
      }
    }
  };
  visit(consumer);
  return snapshot;
}

function assertSameSnapshot(before, after, label) {
  assert.deepEqual([...after.keys()].sort(), [...before.keys()].sort(), `${label} must not create or remove files`);
  for (const [relative, contents] of before) {
    assert.equal(after.get(relative), contents, `${label} must not modify ${relative}`);
  }
}

try {
  fs.mkdirSync(consumer);
  run("git", ["init", "--quiet"]);
  command(["seed", "--feature", "orders"]);

  const tarballs = ["analyzer", "cli"].map(name => packageArchive(name, scratch).filename);
  const analyzerTarballSha256 = createHash("sha256").update(fs.readFileSync(tarballs[0])).digest("hex");
  run(npm, ["install", ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), "--no-audit", "--no-fund", "--no-package-lock", ...tarballs]);
  cli = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
  assert.ok(fs.existsSync(cli), "acceptance must run the installed CLI tarball");

  const consumerRequire = createRequire(path.join(consumer, "package.json"));
  configApi = consumerRequire("@monoatlas/analyzer/config");

  // Keep two feature owners in one consumer so the feature-level switch can be
  // compared with an otherwise identical feature that remains opted out.
  assert.equal(fs.existsSync(path.join(consumer, orders, "application/ports")), false,
    "the default seed must not add a ports directory while ports-and-adapters is off");
  write(`${billing}/index.ts`, `/** Public entrypoint for the opted-out sibling feature. */\nexport {};\n`);
  saveConfig((config) => {
    config.applications.client.architecture.features.billing = structuredClone(
      featureArchitecture(config, "client", "orders"));
    const billingArchitecture = featureArchitecture(config, "client", "billing");
    billingArchitecture.extensions["ports-and-adapters"] = false;
    billingArchitecture.decisions["ports-and-adapters-layout"] = null;
    const importControl = config.tooling.rules["IMPORT-002"] ?? {};
    config.tooling.rules["IMPORT-002"] = {
      enabled: true,
      severity: "error",
      exceptions: [],
      ...importControl,
      options: { ...importControl.options, relativePolicy: "allow-within-module" },
    };
  });
  fs.mkdirSync(path.join(consumer, billing, "application/use-cases"), { recursive: true });
  fs.mkdirSync(path.join(consumer, billing, "infrastructure"), { recursive: true });

  const initialConfig = loadSeedConfiguration(configApi, consumer).parsed;
  assert.equal(initialConfig.applications.client.architecture.extensions["ports-and-adapters"], false,
    "explicit ports must be disabled by default");
  assert.equal(initialConfig.applications.client.architecture.features.orders.extensions["ports-and-adapters"], false,
    "the seeded feature must inherit the disabled default");
  const { createSeedDesign } = await import(pathToFileURL(
    consumerRequire.resolve("@monoatlas/analyzer/architecture")).href);
  for (const starters of [true, false]) {
    const seedRoot = path.join(scratch, `seed-without-examples-${starters ? "starters" : "minimal"}`);
    fs.mkdirSync(seedRoot);
    run("git", ["init", "--quiet"], seedRoot);
    const design = createSeedDesign({
      runtime: "react-vite",
      featureNames: ["orders", "billing"],
      architecture: { features: {
        orders: { extensions: { "ports-and-adapters": true } },
        billing: { extensions: { "ports-and-adapters": false } },
      } },
      selection: { starters, examples: [] },
    });
    fs.writeFileSync(path.join(seedRoot, "design.json"), `${JSON.stringify(design, null, 2)}\n`);
    command(["seed", "--design", "design.json"], 0, seedRoot);
    if (starters) {
      const generatedClient = JSON.parse(fs.readFileSync(path.join(seedRoot, "client/package.json"), "utf8"));
      const dependencies = ["@playwright/test", "@testing-library/user-event"].flatMap((name) => {
        const version = generatedClient.devDependencies?.[name];
        return typeof version === "string" ? [`${name}@${version}`] : [];
      });
      assert.equal(dependencies.length, 2, "starter-enabled package metadata must declare its optional Playwright and user-event test dependencies");
      run(npm, ["install", ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []),
        "--no-audit", "--no-fund", "--no-save", "--no-package-lock", ...dependencies]);
    }
    for (const boundary of ["application/ports", "infrastructure/adapters"]) {
      assert.equal(fs.existsSync(path.join(seedRoot, billing, boundary)), false,
        `disabled ${boundary} must remain absent for the other owner`);
    }
    const portDirectory = path.join(seedRoot, orders, "application/ports");
    const portFile = path.join(portDirectory, "operations-port.ts");
    const adapterDirectory = path.join(seedRoot, orders, "infrastructure/adapters");
    assert.equal(fs.existsSync(portDirectory), starters,
      `the optional port directory follows the starter choice, starters=${starters}`);
    assert.equal(fs.existsSync(portFile), starters,
      `the operation port starter follows the starter choice, starters=${starters}`);
    assert.equal(fs.existsSync(adapterDirectory), false,
      `an empty optional adapter directory is omitted, starters=${starters}`);
    fs.symlinkSync(path.join(consumer, "node_modules"), path.join(seedRoot, "node_modules"), "junction");
    run(npm, ["run", "build"], seedRoot);
    const checkedSeed = command(["check"], 1, seedRoot);
    assertSeedDiagnostics(checkedSeed, seedRoot, `empty-example-seed-starters-${starters}`, { nativeFindings: [
      { ruleId: "API-027", file: `${orders}/application/ports`, assessment: "observed" },
    ] });
  }

  for (const enabled of [false, true]) {
    const seedRoot = path.join(scratch, enabled ? "seed-ports-and-adapters-on" : "seed-ports-and-adapters-off");
    fs.mkdirSync(seedRoot);
    run("git", ["init", "--quiet"], seedRoot);
    const design = createSeedDesign({
      runtime: "react-vite",
      featureNames: enabled ? ["orders", "billing"] : ["orders"],
      architecture: { features: {
        orders: {
          extensions: { "ports-and-adapters": enabled, "backend-integration": enabled },
          decisions: { "ports-and-adapters-layout": enabled ? "flat" : null },
        },
        ...(enabled ? { billing: {
          extensions: { "ports-and-adapters": true, "backend-integration": enabled },
          decisions: { "ports-and-adapters-layout": "flat" },
        } } : {}),
      } },
      selection: { examples: [{ id: "injected-operation", owner: "orders" }] },
    });
    fs.writeFileSync(path.join(seedRoot, "design.json"), `${JSON.stringify(design, null, 2)}\n`);
    command(["seed", "--design", "design.json"], 0, seedRoot);
    const seedConfig = loadSeedConfiguration(configApi, seedRoot).parsed;
    assert.equal(seedConfig.applications.client.architecture.features.orders.extensions["ports-and-adapters"], enabled,
      `generated seed config must preserve ports-and-adapters=${enabled} for the feature`);
    assert.equal(seedConfig.applications.client.architecture.features.orders.decisions["ports-and-adapters-layout"], enabled ? "flat" : null);
    const generatedPorts = path.join(seedRoot, "client/src/features/orders/application/ports");
    assert.equal(fs.existsSync(generatedPorts), enabled,
      `generated seed must ${enabled ? "include" : "omit"} application/ports when explicit ports is ${enabled ? "on" : "off"}`);
    const featureRoot = path.join(seedRoot, "client/src/features/orders");
    const contract = path.join(featureRoot, enabled
      ? "application/ports/_injected-operation-port.types.example.ts"
      : "application/use-cases/_injected-operation.types.example.ts");
    const adapterDirectory = enabled ? "infrastructure/adapters" : "infrastructure/storage";
    for (const generatedPath of [
      contract,
      path.join(featureRoot, "application/use-cases/_injected-operation.example.ts"),
      path.join(featureRoot, adapterDirectory, enabled ? "_in-memory-operation-adapter.example.ts" : "_in-memory-operation.example.ts"),
      path.join(featureRoot, "composition/_injected-operation.example.ts"),
    ]) {
      assert.ok(fs.existsSync(generatedPath), `selected seed example must generate ${path.relative(seedRoot, generatedPath)}`);
    }
    if (enabled) {
      const httpAdapterPath = path.join(featureRoot, "infrastructure/adapters/_http-operation-adapter.example.ts");
      assert.ok(fs.existsSync(httpAdapterPath), "backend integration opt-in should add the optional HTTP example adapter");
    }

    // Reuse the installed consumer dependency tree. This keeps both generated
    // seed modes on the same package versions without a second registry install.
    fs.symlinkSync(path.join(consumer, "node_modules"), path.join(seedRoot, "node_modules"), "junction");
    run(npm, ["run", "build"], seedRoot);
    const checkedSeed = command(["check"], enabled ? 1 : 0, seedRoot);
    assertSeedDiagnostics(checkedSeed, seedRoot, `injected-operation-seed-ports-${enabled}`, { nativeFindings: enabled ? [
      { ruleId: "API-027", file: `${billing}/application/ports`, assessment: "observed" },
      { ruleId: "API-029", file: `${billing}/infrastructure/api`, assessment: "missing" },
      { ruleId: "API-029", file: `${orders}/infrastructure/api`, assessment: "missing" },
    ] : [] });
    if (enabled) {
      // Client port facts are not part of the public analyzeRepository projection;
      // assert installed client behavior through API-006 lint diagnostics and execution evidence.
      const adaptersDirectory = path.join(featureRoot, "infrastructure/adapters");
      const indexedPortRelative = `${orders}/application/ports/_indexed-admin-port.types.ts`;
      const aliasPortRelative = `${orders}/application/ports/_alias-admin-port.types.ts`;
      const indexedPortPath = path.join(seedRoot, indexedPortRelative);
      const aliasPortPath = path.join(seedRoot, aliasPortRelative);
      fs.writeFileSync(indexedPortPath, `
        export interface AdminOperations { getConfig(): Promise<{ enabled: boolean }> }
        export type AdminOperationsAlias = AdminOperations;
        export interface IndexedAdminPort { getConfig: AdminOperationsAlias["getConfig"] }
        export interface ComputedStringOperations { ["getConfig"](): Promise<{ enabled: boolean }> }
        export interface ComputedStringAdminPort { getConfig: ComputedStringOperations["getConfig"] }
        export type AdminOperationName = keyof AdminOperations;
        export interface DeferredAdminPort { getConfig: AdminOperations[AdminOperationName] }
        export interface StringIndexedOperations { [name: string]: () => Promise<{ enabled: boolean }> }
        export interface StringIndexedAdminPort { getConfig: StringIndexedOperations["getConfig"] }
        export interface NumericIndexedOperations { [index: number]: () => Promise<{ enabled: boolean }> }
        export interface NumericIndexedAdminPort { getConfig: NumericIndexedOperations["0"] }
        export interface NumericLiteralOperations { 0: () => Promise<{ enabled: boolean }> }
        export interface NumericLiteralAdminPort { getConfig: NumericLiteralOperations["0"] }
        declare const symbolicOperation: unique symbol;
        export interface SymbolicComputedOperations { [symbolicOperation]: () => Promise<{ enabled: boolean }>; getConfig: () => Promise<{ enabled: boolean }> }
        export interface SymbolicComputedAdminPort { getConfig: SymbolicComputedOperations["getConfig"] }
        export interface CallableObjectAdminPort { getConfig: { (): Promise<{ enabled: boolean }> } }
        export interface DataOnlyAdminPort { label: string }
        export interface NestedCallableDataPort { getConfig: { handler(): Promise<void> } }
        export interface StringIndexedData { [name: string]: { handler(): Promise<void> } }
        export interface StringIndexedDataPort { getConfig: StringIndexedData["getConfig"] }
        export interface StringDataOperations { getConfig: string }
        export interface StringDataAdminPort { getConfig: StringDataOperations["getConfig"] }
        export type ConfigOperation = AdminOperations["getConfig"];
      `);
      fs.writeFileSync(aliasPortPath, `
        import type { IndexedAdminPort } from "@/features/orders/application/ports/_indexed-admin-port.types.js";
        export type LocalAdminPort = IndexedAdminPort;
      `);
      fs.appendFileSync(path.join(featureRoot, "index.ts"), `\nexport type { LocalAdminPort as ReexportedAdminPort } from "./application/ports/_alias-admin-port.types.js";\n`);
      const foreignPortsDirectory = path.join(seedRoot, "client/src/features/billing/application/ports");
      fs.mkdirSync(foreignPortsDirectory, { recursive: true });
      fs.writeFileSync(path.join(foreignPortsDirectory, "_foreign-admin-port.types.ts"),
        `export interface ForeignAdminPort { persist(): Promise<void> }`);
      fs.mkdirSync(adaptersDirectory, { recursive: true });

      const positiveAdaptersRelative = `${orders}/infrastructure/adapters/_positive-admin-adapters.ts`;
      fs.writeFileSync(path.join(seedRoot, positiveAdaptersRelative), `
        import type { LocalAdminPort } from "@/features/orders/application/ports/_alias-admin-port.types.js";
        import type { IndexedAdminPort, ComputedStringAdminPort, CallableObjectAdminPort, StringIndexedAdminPort } from "@/features/orders/application/ports/_indexed-admin-port.types.js";
        import type { ReexportedAdminPort } from "@/features/orders/index.js";
        export function createIndexedAdminAdapter(): IndexedAdminPort { throw new Error(); }
        export function createComputedStringAdminAdapter(): ComputedStringAdminPort { throw new Error(); }
        export function createCallableObjectAdminAdapter(): CallableObjectAdminPort { throw new Error(); }
        export function createStringIndexedAdminAdapter(): StringIndexedAdminPort { throw new Error(); }
        export function createLocalAliasAdminAdapter(): LocalAdminPort { throw new Error(); }
        export function createReexportedAdminAdapter(): ReexportedAdminPort { throw new Error(); }
      `);
      const uncertainAdapters = [
        ["_indexed-return-admin-adapter.ts", "ConfigOperation", "createIndexedReturnAdminAdapter", "unsupported-adapter-type-wrapper"],
        ["_deferred-admin-adapter.ts", "DeferredAdminPort", "createDeferredAdminAdapter", "unresolved-indexed-port-operation"],
        ["_numeric-index-admin-adapter.ts", "NumericIndexedAdminPort", "createNumericIndexedAdminAdapter", "unresolved-indexed-port-operation"],
        ["_numeric-member-admin-adapter.ts", "NumericLiteralAdminPort", "createNumericLiteralAdminAdapter", "unresolved-indexed-port-operation"],
        ["_symbolic-computed-admin-adapter.ts", "SymbolicComputedAdminPort", "createSymbolicComputedAdminAdapter", "unresolved-indexed-port-operation"],
      ];
      const uncertainAdapterPaths = new Map();
      for (const [filename, typeName, factoryName, reason] of uncertainAdapters) {
        const relative = `${orders}/infrastructure/adapters/${filename}`;
        const abs = path.join(seedRoot, relative);
        fs.writeFileSync(abs, `import type { ${typeName} } from "@/features/orders/application/ports/_indexed-admin-port.types.js"; export function ${factoryName}(): ${typeName} { throw new Error(); }\n`);
        uncertainAdapterPaths.set(relative, reason);
      }
      const invalidAdaptersRelative = `${orders}/infrastructure/adapters/_invalid-admin-adapters.ts`;
      fs.writeFileSync(path.join(seedRoot, invalidAdaptersRelative), `
        import type { DataOnlyAdminPort, NestedCallableDataPort, StringIndexedDataPort, StringDataAdminPort } from "@/features/orders/application/ports/_indexed-admin-port.types.js";
        export function createDataOnlyAdminAdapter(): DataOnlyAdminPort { throw new Error(); }
        export function createNestedCallableDataAdminAdapter(): NestedCallableDataPort { throw new Error(); }
        export function createStringIndexedDataAdminAdapter(): StringIndexedDataPort { throw new Error(); }
        export function createStringDataAdminAdapter(): StringDataAdminPort { throw new Error(); }
      `);
      const foreignAdapterRelative = `${orders}/infrastructure/adapters/_foreign-owner-admin-adapter.ts`;
      fs.writeFileSync(path.join(seedRoot, foreignAdapterRelative), `
        import type { ForeignAdminPort } from "@/features/billing/application/ports/_foreign-admin-port.types.js";
        export function createForeignOwnerAdminAdapter(): ForeignAdminPort { throw new Error(); }
      `);

      // eslint-only keeps this focused on public API-006 evidence; the full generated seed check above remains status 0.
      const api006Run = lint(1, seedRoot);
      const api006Findings = api006Run.diagnostics.filter(({ ruleId }) => ruleId === "API-006");
      const invalidPaths = [invalidAdaptersRelative, invalidAdaptersRelative, invalidAdaptersRelative, invalidAdaptersRelative, foreignAdapterRelative].sort();
      assert.deepEqual(api006Findings.map(({ location }) => location?.file).sort(), invalidPaths,
        "only data-only and foreign-owner adapter declarations must produce API-006 findings");
      assert.deepEqual(api006Run.diagnostics.filter(({ ruleId, location }) => ruleId === "API-006" && location?.file === positiveAdaptersRelative), [],
        "the positive indexed-access, alias, and computed-member adapters satisfy API-006");
      assertApi006Execution(api006Run, positiveAdaptersRelative, "observed");
      assertApi006Execution(api006Run, invalidAdaptersRelative, "observed");
      assertApi006Execution(api006Run, foreignAdapterRelative, "observed");
      for (const [relative, reason] of uncertainAdapterPaths) {
        assert.deepEqual(api006Run.diagnostics.filter(({ ruleId, location }) => ruleId === "API-006" && location?.file === relative), [],
          `${relative} must remain uncertain without an API-006 violation`);
        assertApi006Execution(api006Run, relative, "unknown", reason);
      }
    }
    const runtimeProbe = run(process.execPath, ["--input-type=module", "--eval", `
      import assert from "node:assert/strict";
      import path from "node:path";
      import { createServer } from "vite";
      const appRoot = path.resolve("client");
      const server = await createServer({ root: appRoot, configFile: path.join(appRoot, "vite.config.js"), server: { middlewareMode: true }, appType: "custom" });
      try {
        const featureEntry = path.relative(server.config.root,
          path.resolve("client/src/features/orders/index.ts")).split(path.sep).join("/");
        const feature = await server.ssrLoadModule("/" + featureEntry);
        assert.equal(await feature.runInMemoryInjectedOperation(), "injected operation");
        ${enabled ? `
        const httpPath = path.relative(server.config.root,
          path.resolve("client/src/features/orders/infrastructure/adapters/_http-operation-adapter.example.ts")).split(path.sep).join("/");
        const { createHttpOperationAdapter } = await server.ssrLoadModule("/" + httpPath);
        const useCasePath = path.relative(server.config.root,
          path.resolve("client/src/features/orders/application/use-cases/_injected-operation.example.ts")).split(path.sep).join("/");
        const memoryPath = path.relative(server.config.root,
          path.resolve("client/src/features/orders/infrastructure/adapters/_in-memory-operation-adapter.example.ts")).split(path.sep).join("/");
        const { runInjectedOperation } = await server.ssrLoadModule("/" + useCasePath);
        const { createInMemoryOperationAdapter } = await server.ssrLoadModule("/" + memoryPath);
        const input = { key: "http", value: "operation" };
        const runContract = async (port) => {
          await runInjectedOperation(port, input);
          await assert.rejects(runInjectedOperation(port, { key: "empty", value: "" }), /value must not be empty/);
          const controller = new AbortController();
          const pending = runInjectedOperation(port, { key: "cancelled", value: "must not persist" }, { signal: controller.signal });
          controller.abort();
          await assert.rejects(pending, { name: "AbortError" });
        };
        const memory = createInMemoryOperationAdapter();
        await runContract(memory);
        assert.equal(memory.read({ key: input.key }), input.value);
        assert.equal(memory.read({ key: "cancelled" }), undefined, "cancellation must not persist the in-flight memory write");
        let successfulRequestOptions;
        let observedSignal;
        const http = createHttpOperationAdapter(async (_url, options) => {
          observedSignal = options.signal;
          if (options.signal) return new Promise((_resolve, reject) => {
            options.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
          });
          successfulRequestOptions = options;
          return { ok: true, status: 204 };
        });
        await runContract(http);
        assert.deepEqual(JSON.parse(successfulRequestOptions.body), input);
        assert.ok(observedSignal instanceof AbortSignal, "HTTP cancellation must pass its signal to the request adapter");
        const failed = createHttpOperationAdapter(async () => ({ ok: false, status: 503 }));
        await assert.rejects(runInjectedOperation(failed, input), /status 503/);
        ` : ""}
      } finally {
        await server.close();
      }
    `], seedRoot);
    assert.equal(runtimeProbe, "", "generated feature public entry must execute its injected in-memory operation");
  }

  const directionalSeedRoot = path.join(scratch, "seed-ports-and-adapters-directional");
  fs.mkdirSync(directionalSeedRoot);
  run("git", ["init", "--quiet"], directionalSeedRoot);
  const directionalDesign = createSeedDesign({
    runtime: "react-vite",
    featureNames: ["orders"],
    architecture: { features: { orders: {
      extensions: { "ports-and-adapters": true },
      decisions: { "ports-and-adapters-layout": "directional" },
    } } },
    selection: { starters: true, examples: [] },
  });
  fs.writeFileSync(path.join(directionalSeedRoot, "design.json"), `${JSON.stringify(directionalDesign, null, 2)}\n`);
  command(["seed", "--design", "design.json"], 0, directionalSeedRoot);
  const directionalFeatureRoot = path.join(directionalSeedRoot, "client/src/features/orders");
  assert.ok(fs.existsSync(path.join(directionalFeatureRoot, "application/ports/out")),
    "the selected outbound port starter must materialize its parent boundary");
  for (const relativePath of ["application/ports/in", "infrastructure/adapters/in", "infrastructure/adapters/out"]) {
    assert.equal(fs.existsSync(path.join(directionalFeatureRoot, relativePath)), false,
      `empty optional directional boundary ${relativePath} must not need a marker directory`);
  }
  assert.ok(fs.existsSync(path.join(directionalFeatureRoot, "application/ports/out/operations-port.ts")),
    "the optional port starter must be generated under ports/out for the directional layout");
  fs.symlinkSync(path.join(consumer, "node_modules"), path.join(directionalSeedRoot, "node_modules"), "junction");
  run(npm, ["run", "build"], directionalSeedRoot);
  assertSeedDiagnostics(command(["check"], 1, directionalSeedRoot), directionalSeedRoot, "directional-ports-seed", {
    nativeFindings: [{ ruleId: "API-027", file: `${orders}/application/ports`, assessment: "observed" }],
  });

  const useCasePath = `${orders}/application/use-cases/load-order.mjs`;
  const validPortPath = `${orders}/application/ports/order-operations-port.ts`;
  const validAdapterPath = `${orders}/infrastructure/adapters/orders-adapter.mts`;
  const memoryAdapterPath = `${orders}/infrastructure/adapters/orders-memory-adapter.mjs`;
  const compositionPath = `${orders}/composition/orders.mjs`;
  const badTypePath = `${orders}/infrastructure/adapters/bad-type-adapter.mts`;
  const portDependencyPath = `${orders}/application/ports/bad-application-dependency-port.mts`;
  const technicalDependencyPath = `${orders}/infrastructure/api/bad-port-dependency.mts`;
  const privateAdapterPath = `${orders}/ui/components/private-adapter-import.ts`;
  const undeclaredAdapterPath = `${orders}/infrastructure/adapters/undeclared-adapter.ts`;
  const offTypePath = `${billing}/infrastructure/storage/type-import.mts`;
  const reverseOrdersPath = `${orders}/application/use-cases/reverse-import.mjs`;
  const reverseBillingPath = `${billing}/application/use-cases/reverse-import.mjs`;

  write(useCasePath, `export async function loadOrder(loadOrderById, id) {
  return loadOrderById(id);
}
`);
  write(validPortPath, `export interface OrderOperations {
  loadOrder(id: string): Promise<{ id: string }>;
}
`);
  write(validAdapterPath, `import type { OrderOperations } from "../../application/ports/order-operations-port.js";

export const ordersAdapter: OrderOperations = {
  loadOrder(id) { return Promise.resolve({ id }); },
};
`);
  write(memoryAdapterPath, `export function createMemoryOrdersAdapter() {
  return { async loadOrderById(id) { return { id, total: 42 }; } };
}
`);
  write(compositionPath, `import { loadOrder } from "../application/use-cases/load-order.mjs";
import { createMemoryOrdersAdapter } from "../infrastructure/adapters/orders-memory-adapter.mjs";

export function createOrdersComposition() {
  const adapter = createMemoryOrdersAdapter();
  return { loadOrder: (id) => loadOrder(adapter.loadOrderById, id) };
}
`);
  write(badTypePath, `import type { loadOrder } from "../../application/use-cases/load-order.mjs";
export type WrongApplicationContract = typeof loadOrder;
`);
  write(portDependencyPath, `import type { loadOrder } from "../use-cases/load-order.mjs";
export type PortMustNotImportUseCase = typeof loadOrder;
`);
  write(technicalDependencyPath, `import type { OrderOperations } from "../../application/ports/order-operations-port.js";
export type TechnicalClientMustNotImportPort = OrderOperations;
`);
  assert.ok(fs.existsSync(path.join(consumer, validPortPath)), "technical API dependency fixture must target an existing application port");
  write(privateAdapterPath, `import { createUndeclaredAdapter } from "../../infrastructure/adapters/undeclared-adapter.js";
export const leakedAdapter = createUndeclaredAdapter();
`);
  write(undeclaredAdapterPath, `export function createUndeclaredAdapter(): { readonly ready: boolean } { return { ready: true }; }
`);
  write(offTypePath, `import type { loadOrder } from "../../application/use-cases/load-order.mjs";
export type ExistingApplicationType = typeof loadOrder;
`);
  write(reverseOrdersPath, `import { createMemoryOrdersAdapter } from "../../infrastructure/adapters/orders-memory-adapter.mjs";
export const adapter = createMemoryOrdersAdapter();
`);
  write(`${billing}/infrastructure/storage/billing-adapter.mjs`, `export function createBillingAdapter() { return {}; }
`);
  write(reverseBillingPath, `import { createBillingAdapter } from "../../infrastructure/storage/billing-adapter.mjs";
export const adapter = createBillingAdapter();
`);

  const requestPath = "configure-orders-ports.request.json";
  const planPath = "configure-orders-ports.plan.json";
  write(requestPath, `${JSON.stringify({
    kind: "configure-ports-and-adapters",
    feature: "orders",
    scope: { kind: "application", applicationId: "client" },
    extensions: { "ports-and-adapters": true },
    decisions: { "ports-and-adapters-layout": "flat" },
  }, null, 2)}\n`);
  const beforePlan = snapshotFiles();
  const plan = command(["plan", requestPath, "--save", planPath]);
  assert.equal(plan.status, "requires-work");
  assert.deepEqual(plan.scope, {
    kind: "application",
    application: "client",
    module: "feature",
    feature: "orders",
    path: orders,
  }, "the lifecycle plan must target the requested application-owned feature");
  assert.ok(plan.tasks.length > 0, "port configuration retains semantic migration tasks");
  assert.ok(plan.operations.length > 0, "port configuration updates its declared architecture");
  assert.deepEqual(plan.operations.map(({ kind, path }) => ({ kind, path })), [
    { kind: "update-config", path: ".monoatlas/config.yaml" },
  ],
    "port configuration changes only the architecture declaration; it does not move or rewrite implementation files");
  const targetClient = plan.targetContract.applications.client;
  assert.deepEqual(Object.keys(targetClient.architecture.features).sort(), ["billing", "orders"],
    "the target contract must retain both explicitly declared application features");
  assert.equal(Object.hasOwn(targetClient, "units"), false,
    "the canonical target must omit the private top-level application units projection");
  assert.equal(targetClient.architecture.extensions?.["ports-and-adapters"] ?? false, false,
    "feature opt-in must not enable the application-wide default");
  assert.equal(targetClient.architecture.features.orders.extensions["ports-and-adapters"], true);
  assert.equal(targetClient.architecture.features.orders.decisions["ports-and-adapters-layout"], "flat");
  assert.equal(targetClient.architecture.features.billing.extensions["ports-and-adapters"], false,
    "the target contract must preserve the sibling feature's opt-out");
  assert.equal(targetClient.architecture.features.billing.decisions["ports-and-adapters-layout"], null);

  const preview = command(["apply", planPath, "--dry-run"]);
  assert.equal(preview.ok, true);
  assert.equal(preview.status, "dry-run");
  assert.equal(preview.verification.status, "not-run");
  assertSameSnapshot(beforePlan, snapshotFiles(new Set([planPath])), "configure-ports-and-adapters dry-run");

  const application = command(["apply", planPath]);
  assert.equal(application.ok, true);
  assert.equal(application.status, "requires-work");
  assert.equal(application.verification.status, "not-run");
  const appliedConfig = loadSeedConfiguration(configApi, consumer).authored;
  assert.equal(Object.hasOwn(appliedConfig.applications.client, "units"), false,
    "applying a feature transition must keep canonical config free of private top-level units");
  assert.equal(appliedConfig.applications.client.architecture.extensions?.["ports-and-adapters"] ?? false, false,
    "feature opt-in must not enable the repository-wide default");
  assert.equal(appliedConfig.applications.client.architecture.features.orders.extensions["ports-and-adapters"], true);
  assert.equal(appliedConfig.applications.client.architecture.features.orders.decisions["ports-and-adapters-layout"], "flat");
  assert.equal(appliedConfig.applications.client.architecture.features.billing.extensions["ports-and-adapters"], false,
    "applying one feature transition must preserve its opted-out sibling");
  const afterApply = snapshotFiles(new Set([planPath, ".monoatlas/changes"]));
  assert.deepEqual([...afterApply.keys()].sort(), [...beforePlan.keys()].sort(),
    "port configuration must preserve the consumer file set");
  for (const [relative, contents] of beforePlan) {
    if ([".monoatlas/config/applications.yaml", ".monoatlas/config/applications/client.yaml"].includes(relative)) continue;
    assert.deepEqual(afterApply.get(relative), contents, `port configuration must preserve ${relative}`);
  }
  const repeated = command(["apply", planPath]);
  assert.equal(repeated.ok, true);
  assert.equal(repeated.status, "requires-work");
  assert.equal(repeated.alreadyApplied, true);
  assert.equal(repeated.verification.status, "not-run");
  assertSameSnapshot(afterApply, snapshotFiles(new Set([planPath, ".monoatlas/changes"])),
    "reapplying a port plan");

  const runtimeProbe = run(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import { createOrdersComposition } from ${JSON.stringify(`./${compositionPath}`)};
    const orders = createOrdersComposition();
    assert.deepEqual(await orders.loadOrder("order-7"), { id: "order-7", total: 42 });
  `], consumer);
  assert.equal(runtimeProbe, "", "the injected operation must run with an in-memory adapter");

  // Select unrelated API options needed by the boundary fixtures. The port
  // extension itself was enabled through the installed consumer change lifecycle.
  saveConfig((config) => {
    const ordersArchitecture = featureArchitecture(config, "client", "orders");
    ordersArchitecture.extensions["backend-integration"] = true;
    ordersArchitecture.decisions["api-operations"] = "flat";
    ordersArchitecture.decisions["api-contracts"] = "dto";
  });
  const enabledConfig = loadSeedConfiguration(configApi, consumer).authored;
  assert.equal(Object.hasOwn(enabledConfig.applications.client, "units"), false);
  assert.equal(enabledConfig.applications.client.architecture.extensions?.["ports-and-adapters"] ?? false, false,
    "feature opt-in must not enable the repository-wide default");
  assert.equal(enabledConfig.applications.client.architecture.features.orders.extensions["ports-and-adapters"], true);
  assert.equal(enabledConfig.applications.client.architecture.features.orders.extensions["backend-integration"], true,
    "the technical API fixture needs its optional backend-integration boundary selected");
  assert.equal(enabledConfig.applications.client.architecture.features.billing.extensions["ports-and-adapters"], false);

  let result = lint(1);
  assert.deepEqual(diagnosticsFor(result, badTypePath).map(({ ruleId }) => ruleId), [rule],
    "infrastructure type imports from application use cases must violate the enabled explicit-port boundary");
  assertOneRule(result, portDependencyPath, "BOUNDARY-040");
  assertOneRule(result, technicalDependencyPath, "BOUNDARY-041");
  assert.deepEqual(diagnosticsFor(result, privateAdapterPath).map(({ ruleId }) => ruleId).sort(), ["BOUNDARY-006", "BOUNDARY-042"],
    "adapter privacy should add BOUNDARY-042 while the existing UI-to-infrastructure BOUNDARY-006 remains active");
  assertOneRule(result, undeclaredAdapterPath, "API-006");
  assertExecution(result, badTypePath, "observed");
  assert.deepEqual(diagnosticsFor(result, validAdapterPath), [],
    "infrastructure may import a type from the owning feature application/ports directory");
  assert.deepEqual(diagnosticsFor(result, useCasePath), [],
    "the policy must not require an interface, an adapter, or runtime implementation proof");
  assert.deepEqual(diagnosticsFor(result, reverseOrdersPath).map(({ ruleId }) => ruleId).sort(), ["BOUNDARY-004", "BOUNDARY-042"],
    "application-to-infrastructure imports keep BOUNDARY-004 and adapter privacy adds BOUNDARY-042, without BOUNDARY-039");
  assert.deepEqual(diagnosticsFor(result, offTypePath), [],
    "the same application type import remains permitted when its feature extension is off");
  assert.deepEqual(diagnosticsFor(result, reverseBillingPath).map(({ ruleId }) => ruleId), ["BOUNDARY-004"],
    "application-to-infrastructure imports keep BOUNDARY-004 for opted-out features, without BOUNDARY-039");

  // Existing technology boundaries stay fixed when explicit ports is enabled.
  const reactPath = `${orders}/application/use-cases/technology-react.ts`;
  const axiosPath = `${orders}/application/use-cases/technology-http.ts`;
  write(reactPath, 'import type { ReactNode } from "react";\nexport type OrderView = ReactNode;\n');
  write(axiosPath, 'import type { AxiosResponse } from "axios";\nexport type OrderResponse = AxiosResponse<{ id: string }>;\n');
  const reactDirectory = path.join(consumer, "node_modules/react");
  const axiosDirectory = path.join(consumer, "node_modules/axios");
  fs.mkdirSync(reactDirectory, { recursive: true });
  fs.mkdirSync(axiosDirectory, { recursive: true });
  fs.writeFileSync(path.join(reactDirectory, "package.json"), JSON.stringify({ name: "react", version: "0.0.0-acceptance", types: "index.d.ts" }));
  fs.writeFileSync(path.join(reactDirectory, "index.d.ts"), "export type ReactNode = unknown;\n");
  fs.writeFileSync(path.join(axiosDirectory, "package.json"), JSON.stringify({ name: "axios", version: "0.0.0-acceptance", types: "index.d.ts" }));
  fs.writeFileSync(path.join(axiosDirectory, "index.d.ts"), "export interface AxiosResponse<T = unknown> { readonly data: T; }\n");
  result = lint(1);
  assertOneRule(result, reactPath, "BOUNDARY-035");
  assertOneRule(result, axiosPath, "BOUNDARY-036");
  assertOneRule(result, badTypePath, rule);
  const legacyRules = new Set([
    "BOUNDARY-004", "BOUNDARY-005", "BOUNDARY-006", "BOUNDARY-008", "BOUNDARY-013", "API-001",
    "BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-037", "BOUNDARY-038",
  ]);
  const enabledLegacyResults = result.diagnostics.filter(({ ruleId }) => legacyRules.has(ruleId))
    .map(({ ruleId, location, severity, message }) => ({ ruleId, file: location?.file, severity, message }));

  // The same type dependency becomes permitted when the target feature opts out.
  write("disable-orders-ports.request.json", `${JSON.stringify({
    kind: "configure-ports-and-adapters",
    feature: "orders",
    scope: { kind: "application", applicationId: "client" },
    extensions: { "ports-and-adapters": false },
  }, null, 2)}\n`);
  const disablePlan = command(["plan", "disable-orders-ports.request.json", "--save", "disable-orders-ports.plan.json"]);
  assert.equal(disablePlan.status, "requires-work");
  assert.ok(disablePlan.operations.length > 0);
  assert.ok(disablePlan.operations.every((operation) => operation.kind === "update-config"));
  const beforeDisable = snapshotFiles(new Set(["disable-orders-ports.plan.json"]));
  const beforeDisableFiles = snapshotFiles(new Set(["disable-orders-ports.plan.json", ".monoatlas/changes"]));
  const disablePreview = command(["apply", "disable-orders-ports.plan.json", "--dry-run"]);
  assert.equal(disablePreview.ok, true);
  assert.equal(disablePreview.status, "dry-run");
  assertSameSnapshot(beforeDisable, snapshotFiles(new Set(["disable-orders-ports.plan.json"])), "previewing the disable plan");
  const disableApplication = command(["apply", "disable-orders-ports.plan.json"]);
  assert.equal(disableApplication.ok, true);
  assert.equal(disableApplication.status, "requires-work");
  assert.equal(disableApplication.verification.status, "not-run");
  const disabledConfig = loadSeedConfiguration(configApi, consumer).authored;
  assert.equal(Object.hasOwn(disabledConfig.applications.client, "units"), false);
  assert.equal(disabledConfig.applications.client.architecture.features.orders.extensions["ports-and-adapters"], false);
  assert.equal(disabledConfig.applications.client.architecture.features.orders.decisions["ports-and-adapters-layout"], null);
  assert.equal(disabledConfig.applications.client.architecture.features.billing.extensions["ports-and-adapters"], false);
  const afterDisable = snapshotFiles(new Set(["disable-orders-ports.plan.json", ".monoatlas/changes"]));
  assert.deepEqual([...afterDisable.keys()].sort(), [...beforeDisableFiles.keys()].sort());
  for (const [relative, contents] of beforeDisableFiles) {
    if ([".monoatlas/config/applications.yaml", ".monoatlas/config/applications/client.yaml"].includes(relative)) continue;
    assert.deepEqual(afterDisable.get(relative), contents, `disabling ports must preserve ${relative}`);
  }
  result = lint(1);
  assert.deepEqual(diagnosticsFor(result, badTypePath), [], "the explicit-port diagnostic must disappear when disabled");
  for (const relativePath of [portDependencyPath, technicalDependencyPath, privateAdapterPath, undeclaredAdapterPath]) {
    const expected = relativePath === privateAdapterPath ? ["BOUNDARY-006"] : [];
    assert.deepEqual(diagnosticsFor(result, relativePath).map(({ ruleId }) => ruleId), expected,
      `ports-and-adapters controls must be inactive for ${relativePath}`);
  }
  assert.deepEqual(diagnosticsFor(result, offTypePath), []);
  assertOneRule(result, reactPath, "BOUNDARY-035");
  assertOneRule(result, axiosPath, "BOUNDARY-036");
  const disabledLegacyResults = result.diagnostics.filter(({ ruleId }) => legacyRules.has(ruleId))
    .map(({ ruleId, location, severity, message }) => ({ ruleId, file: location?.file, severity, message }));
  assert.deepEqual(disabledLegacyResults, enabledLegacyResults,
    "existing BOUNDARY-004/005/006/008/013, API-001, and BOUNDARY-035–038 results must not change with this extension");

  // Enable again to exercise the full consumer-facing controls and inspection.
  saveConfig((config) => {
    const ordersArchitecture = featureArchitecture(config, "client", "orders");
    ordersArchitecture.extensions["ports-and-adapters"] = true;
    ordersArchitecture.decisions["ports-and-adapters-layout"] = "flat";
  });
  const inspected = command(["inspect-rule", rule]);
  assert.match(JSON.stringify(inspected), new RegExp(rule));
  assert.match(JSON.stringify(inspected), /summary|reason|fix/i);
  const inspectedPath = command(["inspect", badTypePath]);
  assert.equal(inspectedPath.coverage.analysis.status, "not-run",
    "read-only inspection must not claim that BOUNDARY-039 executed");
  assert.ok(inspectedPath.context.rules.includes(rule), "inspection should expose BOUNDARY-039 in the path context");
  assert.equal(inspectedPath.coverage.rules.find(({ ruleId }) => ruleId === rule)?.status, "not-run");

  const warningPath = badTypePath;
  saveConfig((config) => {
    config.tooling.rules[rule] = {
      enabled: true,
      severity: "warning",
      options: {},
      exceptions: [],
    };
  });
  result = lint(1);
  assert.equal(assertOneRule(result, warningPath, rule).severity, "warning",
    "the public rule severity control must be honored");
  saveConfig((config) => {
    config.tooling.rules[rule].severity = "error";
    config.tooling.rules[rule].exceptions = [badTypePath];
  });
  result = lint(1);
  assert.deepEqual(diagnosticsFor(result, badTypePath), [], "the configured path exception must suppress BOUNDARY-039");
  saveConfig((config) => {
    config.tooling.rules[rule].enabled = false;
    config.tooling.rules[rule].exceptions = [];
  });
  result = lint(1);
  assert.deepEqual(diagnosticsFor(result, badTypePath), [], "disabled BOUNDARY-039 must not report diagnostics");

  const directionalSnapshotExclusions = new Set([".monoatlas/changes", ".monoatlas/config/applications.yaml",
    ".monoatlas/config/applications/client.yaml",
    "configure-billing-directional.request.json", "configure-billing-directional.plan.json"]);
  const beforeDirectionalPlan = snapshotFiles(directionalSnapshotExclusions);
  write("configure-billing-directional.request.json", `${JSON.stringify({
    kind: "configure-ports-and-adapters",
    feature: "billing",
    scope: { kind: "application", applicationId: "client" },
    extensions: { "ports-and-adapters": true },
    decisions: { "ports-and-adapters-layout": "directional" },
  }, null, 2)}\n`);
  const directionalPlan = command(["plan", "configure-billing-directional.request.json", "--save", "configure-billing-directional.plan.json"]);
  assert.equal(directionalPlan.status, "requires-work");
  assert.ok(directionalPlan.tasks.some(({ code }) => code === "review-port-adapter-layout"),
    "layout changes must require a human review of file assignment and composition");
  assert.deepEqual(directionalPlan.operations.map(({ kind, path }) => ({ kind, path })), [
    { kind: "update-config", path: ".monoatlas/config.yaml" },
  ], "directional layout planning must never infer source-file moves");
  const directionalApply = command(["apply", "configure-billing-directional.plan.json"]);
  assert.equal(directionalApply.ok, true);
  const directionalConfig = loadSeedConfiguration(configApi, consumer).authored;
  assert.equal(directionalConfig.applications.client.architecture.features.billing.extensions["ports-and-adapters"], true);
  assert.equal(directionalConfig.applications.client.architecture.features.billing.decisions["ports-and-adapters-layout"], "directional");
  assert.equal(directionalConfig.applications.client.architecture.features.orders.decisions["ports-and-adapters-layout"], "flat",
    "changing the sibling feature layout must preserve the flat owner");
  assertSameSnapshot(beforeDirectionalPlan, snapshotFiles(directionalSnapshotExclusions),
    "changing the directional layout");

  const billingInPort = `${billing}/application/ports/in/create-billing-port.ts`;
  const billingOutPort = `${billing}/application/ports/out/save-billing-port.ts`;
  const billingInboundAdapter = `${billing}/infrastructure/adapters/in/create-billing-adapter.ts`;
  const billingOutboundAdapter = `${billing}/infrastructure/adapters/out/save-billing-adapter.ts`;
  const billingComposition = `${billing}/composition/billing.ts`;
  const wrongAdapterDirection = `${billing}/infrastructure/adapters/out/wrong-direction-adapter.ts`;
  const crossAdapterDirection = `${billing}/infrastructure/adapters/out/cross-direction-adapter.ts`;
  const implementationPortDependency = `${billing}/application/ports/in/implementation-dependency-port.ts`;
  const oppositePortDependency = `${billing}/application/ports/in/opposite-port-dependency-port.ts`;
  const unclassifiedPort = `${billing}/application/ports/unclassified-port.ts`;
  const unboundInboundAdapter = `${billing}/infrastructure/adapters/in/unbound-adapter.ts`;
  write(billingInPort, `export interface CreateBillingPort { (input: { amount: number }): Promise<void> }\n`);
  write(billingOutPort, `export interface SaveBillingPort { save(amount: number): Promise<void> }\n`);
  write(billingInboundAdapter, `import type { CreateBillingPort } from "../../../application/ports/in/create-billing-port.js";\nexport function createBillingAdapter(createBilling: CreateBillingPort): () => Promise<void> { return () => createBilling({ amount: 1 }); }\n`);
  write(billingOutboundAdapter, `import type { SaveBillingPort } from "../../../application/ports/out/save-billing-port.js";\nexport const saveBillingAdapter: SaveBillingPort = { async save() {} };\n`);
  write(billingComposition, `import { createBilling } from "../application/use-cases/create-billing.js";\nimport { createBillingAdapter } from "../infrastructure/adapters/in/create-billing-adapter.js";\nexport const billing = createBillingAdapter(createBilling());\n`);
  write(`${billing}/application/use-cases/create-billing.ts`, `export function createBilling(): (input: { amount: number }) => Promise<void> { return (input: { amount: number }) => { void input; return Promise.resolve(); }; }\n`);
  write(wrongAdapterDirection, `import type { CreateBillingPort } from "../../../application/ports/in/create-billing-port.js";\nexport type WrongDirection = CreateBillingPort;\n`);
  write(crossAdapterDirection, `import "../in/create-billing-adapter.js";\n`);
  write(implementationPortDependency, `import type { createBilling } from "../../use-cases/create-billing.js";\nexport type ImplementationDependency = typeof createBilling;\n`);
  write(oppositePortDependency, `import type { SaveBillingPort } from "../out/save-billing-port.js";\nexport type OppositeDirection = SaveBillingPort;\n`);
  write(unclassifiedPort, `export interface UnclassifiedPort { run(): void }\n`);
  write(unboundInboundAdapter, `export function unboundInboundAdapter(): { readonly ready: boolean } { return { ready: true }; }\n`);
  const wronglyNamedPort = `${billing}/application/ports/in/command-contract.ts`;
  const wronglyNamedAdapter = `${billing}/infrastructure/adapters/in/command-handler.ts`;
  write(wronglyNamedPort, `export interface CommandContractPort { run(): void }\n`);
  write(wronglyNamedAdapter, `import type { CreateBillingPort } from "../../../application/ports/in/create-billing-port.js";\nexport function commandHandlerAdapter(command: CreateBillingPort): () => Promise<void> { return () => command({ amount: 1 }); }\n`);

  result = lint(1);
  for (const [relativePath, ruleId] of [
    [wrongAdapterDirection, "BOUNDARY-059"],
    [crossAdapterDirection, "BOUNDARY-060"],
    [implementationPortDependency, "BOUNDARY-061"],
    [oppositePortDependency, "BOUNDARY-062"],
    [unclassifiedPort, "STRUCTURE-008"],
    [unboundInboundAdapter, "API-010"],
    [wronglyNamedPort, "STRUCTURE-009"],
    [wronglyNamedAdapter, "STRUCTURE-010"],
  ]) assertOneRule(result, relativePath, ruleId);
  for (const relativePath of [billingInPort, billingOutPort, billingInboundAdapter, billingOutboundAdapter, billingComposition]) {
    assert.deepEqual(diagnosticsFor(result, relativePath), [], `valid directional contract and wiring must pass: ${relativePath}`);
  }

  const billingStoreApplication = `${billing}/application/use-cases/create-billing-storage.ts`;
  const billingPublicEntry = `${billing}/index.ts`;
  const createBillingApplication = `${billing}/application/use-cases/create-billing.ts`;
  const billingStoreAdapter = `${billing}/infrastructure/adapters/out/save-billing-adapter.ts`;
  const directBindingComposition = `${billing}/composition/configure-billing-storage-direct.ts`;
  const localBindingComposition = `${billing}/composition/configure-billing-storage-local.ts`;
  const missingBindingComposition = `${billing}/composition/configure-billing-storage-missing.ts`;
  const dynamicBindingComposition = `${billing}/composition/configure-billing-storage-dynamic.ts`;
  const mismatchedBindingComposition = `${billing}/composition/configure-billing-storage-mismatched.ts`;
  write(billingStoreApplication, `import type { SaveBillingPort } from "../ports/out/save-billing-port.js";
export function createBillingStorage(dependencies: { store: SaveBillingPort }): (amount: number) => Promise<void> { return dependencies.store.save; }
`);
  write(billingPublicEntry, `export { createBillingStorage as createBilling } from "./application/use-cases/create-billing-storage.js";\n`);
  write(billingStoreAdapter, `import type { SaveBillingPort } from "../../../application/ports/out/save-billing-port.js";
export const saveBillingAdapter: SaveBillingPort = { async save() {} };
`);
  write(directBindingComposition, `import { createBillingStorage } from "../application/use-cases/create-billing-storage.js";
import { saveBillingAdapter } from "../infrastructure/adapters/out/save-billing-adapter.js";
export function configureBillingStorageDirect(): (amount: number) => Promise<void> { return createBillingStorage({ store: saveBillingAdapter }); }
`);
  write(localBindingComposition, `import { createBillingStorage } from "../application/use-cases/create-billing-storage.js";
import { saveBillingAdapter } from "../infrastructure/adapters/out/save-billing-adapter.js";
export function configureBillingStorageLocal(): (amount: number) => Promise<void> { const store = saveBillingAdapter; return createBillingStorage({ store }); }
`);
  write(missingBindingComposition, `import { createBillingStorage } from "../application/use-cases/create-billing-storage.js";
export function configureBillingStorageMissing(): (amount: number) => Promise<void> { return createBillingStorage({}); }
`);
  write(dynamicBindingComposition, `import { createBillingStorage } from "../application/use-cases/create-billing-storage.js";

import type { SaveBillingPort } from "../application/ports/out/save-billing-port.js";
export function configureBillingStorageDynamic(extras: { store?: SaveBillingPort }): (amount: number) => Promise<void> { return createBillingStorage({ ...extras }); }
`);
  write(`${billing}/application/ports/out/archive-billing-port.ts`,
    "export interface ArchiveBillingPort { save(amount: number): Promise<void> }\n");
  write(`${billing}/infrastructure/adapters/out/archive-billing-adapter.ts`,
    `import type { ArchiveBillingPort } from "../../../application/ports/out/archive-billing-port.js";
export const archiveBillingAdapter: ArchiveBillingPort = { async save() {} };
`);
  write(mismatchedBindingComposition, `import { createBillingStorage } from "../application/use-cases/create-billing-storage.js";
import { archiveBillingAdapter } from "../infrastructure/adapters/out/archive-billing-adapter.js";
import { saveBillingAdapter } from "../infrastructure/adapters/out/save-billing-adapter.js";
export function configureBillingStorageVariant(useArchive: boolean): (amount: number) => Promise<void> {
  const store = useArchive ? archiveBillingAdapter : saveBillingAdapter;
  return createBillingStorage({ store });
}
`);

  const configuredBindings = [
    { file: directBindingComposition, export: "configureBillingStorageDirect" },
    { file: localBindingComposition, export: "configureBillingStorageLocal" },
    { file: missingBindingComposition, export: "configureBillingStorageMissing" },
    { file: dynamicBindingComposition, export: "configureBillingStorageDynamic" },
    { file: mismatchedBindingComposition, export: "configureBillingStorageVariant" },
  ];
  const bindingsBeforeOptIn = nativeLint(1);
  const missingImplementation = diagnosticsFor(bindingsBeforeOptIn, billingInPort).find(({ ruleId }) => ruleId === "API-011");
  assert.equal(missingImplementation?.severity, "error");
  assert.match(missingImplementation.message, /CreateBillingPort/);
  const leakedPort = diagnosticsFor(bindingsBeforeOptIn, billingPublicEntry).find(({ ruleId }) => ruleId === "API-012");
  assert.equal(leakedPort?.severity, "error");
  assert.match(leakedPort.message, /createBilling.*SaveBillingPort/);
  for (const [ruleId, file] of [["API-011", billingInPort], ["API-012", billingPublicEntry]]) {
    assert.ok(bindingsBeforeOptIn.execution.records.some((entry) => entry.ruleId === ruleId &&
      entry.status === "completed" && entry.scope.coverage === "observed" && entry.scope.paths.includes(file)));
    const inspected = command(["inspect", file]);
    assert.ok(inspected.ruleApplications.some((application) => application.ruleId === ruleId &&
      application.applicability === "applicable" &&
      application.target.paths.some((target) => file === target || file.startsWith(`${target}/`))),
    `inspection must apply ${ruleId} at ${file}`);
    const definition = command(["inspect-rule", ruleId]);
    assert.match(JSON.stringify(definition), /"reason":/);
    assert.match(JSON.stringify(definition), /"fix":/);
  }
  saveConfig((config) => {
    config.tooling.rules["API-011"] = { enabled: false, severity: null, options: {}, exceptions: [] };
    config.tooling.rules["API-012"] = { enabled: true, severity: null, options: {}, exceptions: [billingPublicEntry] };
  });
  const controlledContracts = nativeLint(1);
  assert.deepEqual(controlledContracts.errors, bindingsBeforeOptIn.errors);
  assert.deepEqual(controlledContracts.diagnostics.filter(({ ruleId }) => ["API-011", "API-012"].includes(ruleId)), []);
  assert.ok(controlledContracts.execution.records.some(({ ruleId, status }) => ruleId === "API-011" && status === "disabled"));
  assert.ok(controlledContracts.execution.records.some(({ ruleId, status }) => ruleId === "API-012" && status === "excepted"));
  write(createBillingApplication, `import type { CreateBillingPort } from "../ports/in/create-billing-port.js";
export function createBilling(): CreateBillingPort { return async ({ amount }) => { void amount; }; }
`);
  write(billingPublicEntry, `export { billing as createBilling } from "./composition/billing.js";\n`);
  assert.deepEqual(bindingsBeforeOptIn.diagnostics.filter(({ ruleId }) => ruleId === "BOUNDARY-063"), [],
    "composition port-binding enforcement must remain off until entries are explicitly configured");
  saveConfig((config) => {
    delete config.tooling.rules["API-011"];
    delete config.tooling.rules["API-012"];
    config.tooling.rules["BOUNDARY-063"] = {
      enabled: true,
      severity: "error",
      options: { entries: configuredBindings },
      exceptions: [],
    };
  });
  const configuredBindingsResult = nativeLint(1);
  assert.ok(!diagnosticsFor(configuredBindingsResult, billingInPort).some(({ ruleId }) => ruleId === "API-011"));
  assert.ok(!diagnosticsFor(configuredBindingsResult, billingPublicEntry).some(({ ruleId }) => ruleId === "API-012"));
  assert.deepEqual(configuredBindingsResult.errors.map(({ stage, code, field, specifier }) => ({ stage, code, field, specifier })),
    bindingsBeforeOptIn.errors.map(({ stage, code, field, specifier }) => ({ stage, code, field, specifier })),
    "enabling BOUNDARY-063 must not add analysis or provider errors to the existing native lint errors");
  assert.deepEqual(diagnosticsFor(configuredBindingsResult, directBindingComposition).filter(({ ruleId }) => ruleId === "BOUNDARY-063"), [],
    "a directly supplied adapter must satisfy the configured composition binding");
  assert.deepEqual(diagnosticsFor(configuredBindingsResult, localBindingComposition).filter(({ ruleId }) => ruleId === "BOUNDARY-063"), [],
    "a local const holding a declared adapter must satisfy the configured composition binding");
  assert.deepEqual(diagnosticsFor(configuredBindingsResult, missingBindingComposition).map(({ ruleId }) => ruleId), ["BOUNDARY-063"],
    "a confirmed missing required port field must report BOUNDARY-063");
  assert.deepEqual(diagnosticsFor(configuredBindingsResult, dynamicBindingComposition).filter(({ ruleId }) => ruleId === "BOUNDARY-063")
    .map(({ severity }) => severity), ["warning"], "a dynamic spread must surface one warning");
  const mismatched = assertOneRule(configuredBindingsResult, mismatchedBindingComposition, "BOUNDARY-063");
  assert.equal(mismatched.severity, "error");
  assert.equal(mismatched.evidence.status, "mismatched");
  assert.equal(mismatched.evidence.dependency, "store");
  const directBindingContext = command(["context", "--symbol", "configureBillingStorageDirect"]);
  const directBinding = directBindingContext.portsAndAdapters.bindings.find(({ status }) => status === "bound");
  assert.ok(directBinding, "context queried by composition export must include its recognized binding");
  assert.equal(directBinding.dependency, "store");
  assert.ok(directBinding.ports.some((port) => port.includes("#SaveBillingPort")));
  assert.ok(directBinding.candidates.some(({ kind, symbolId }) => kind === "adapter" && symbolId.includes("#saveBillingAdapter")),
    "context must connect the application operation and port to the selected adapter");
  assert.ok(directBindingContext.portsAndAdapters.symbols.some(({ id }) => id === directBinding.operation),
    "context must include the bound application operation symbol");
  const directBindingText = run(process.execPath, [cli, "context", "--symbol", "configureBillingStorageDirect", "--full"]);
  assert.match(directBindingText, /Observed outbound port bindings/);
  assert.match(directBindingText, /SaveBillingPort/);
  assert.match(directBindingText, /saveBillingAdapter/);
  const unknownBindingRecords = configuredBindingsResult.execution.records.filter((entry) => entry.ruleId === "BOUNDARY-063" &&
    entry.scope.paths.includes(dynamicBindingComposition));
  assert.equal(unknownBindingRecords.length, 1, "the configured dynamic composition must produce one execution record");
  assert.equal(unknownBindingRecords[0].scope.coverage, "unknown",
    "native execution coverage must preserve unresolved dynamic binding evidence");

  write(mismatchedBindingComposition, `import { createBillingStorage } from "../application/use-cases/create-billing-storage.js";
import { saveBillingAdapter } from "../infrastructure/adapters/out/save-billing-adapter.js";
export function configureBillingStorageVariant(): (amount: number) => Promise<void> {
  const store = saveBillingAdapter;
  return createBillingStorage({ store });
}
`);
  const repairedBinding = nativeLint(1);
  assert.deepEqual(diagnosticsFor(repairedBinding, mismatchedBindingComposition), []);
  const otherDiagnostics = (report) => report.diagnostics.filter(({ ruleId }) => ruleId !== "BOUNDARY-063")
    .map(({ ruleId, severity, location, message }) => [ruleId, severity, location?.file, message]);
  assert.deepEqual(otherDiagnostics(repairedBinding), otherDiagnostics(configuredBindingsResult));
  assert.deepEqual(repairedBinding.errors, configuredBindingsResult.errors);

  const inspectedDirectionalRule = command(["inspect-rule", "BOUNDARY-059"]);
  assert.match(JSON.stringify(inspectedDirectionalRule), /BOUNDARY-059/);
  const inspectedDirectionalPath = command(["inspect", wrongAdapterDirection]);
  assert.ok(inspectedDirectionalPath.context.rules.includes("BOUNDARY-059"),
    "path inspection must show the directional rule that covers the source file");
  saveConfig((config) => {
    config.tooling.rules["BOUNDARY-059"] = {
      enabled: true,
      severity: "error",
      options: {},
      exceptions: [wrongAdapterDirection],
    };
  });
  result = lint(1);
  assert.deepEqual(diagnosticsFor(result, wrongAdapterDirection), [],
    "a configured path exception must suppress the directional boundary diagnostic");
  assertOneRule(result, crossAdapterDirection, "BOUNDARY-060");
  saveConfig((config) => { delete config.tooling.rules["BOUNDARY-059"]; });

  const customPublicEntry = `${billing}/business.ts`;
  const leakingExport = 'export { createBillingStorage as createBilling } from "./application/use-cases/create-billing-storage.js";\n';
  write(billingPublicEntry, leakingExport);
  write(customPublicEntry, leakingExport);
  write(`${billing}/runtime.ts`, 'export { billing } from "./composition/billing.js";\n');
  saveConfig((config) => {
    config.tooling.rules["BOUNDARY-007"] = { enabled: true, severity: null, options: { entrypoints: ["runtime.ts", "business.ts"] }, exceptions: [] };
  });
  const customPublicContract = nativeLint(1);
  assert.deepEqual(customPublicContract.diagnostics.filter(({ ruleId }) => ruleId === "API-012")
    .map(({ location }) => location.file), [customPublicEntry]);
  const customPublicInspection = command(["inspect", customPublicEntry]);
  assert.ok(customPublicInspection.ruleApplications.some(({ ruleId, applicability, target }) =>
    ruleId === "API-012" && applicability === "applicable" && target.paths.includes(customPublicEntry)));

  passed = true;
  console.log(`Installed ports-and-adapters consumer acceptance passed. Analyzer tarball SHA-256: ${analyzerTarballSha256}. Seed DEAD-001 receipt: ${JSON.stringify(seedWarningReceipt)}`);
} finally {
  if (process.env.MONOATLAS_ACCEPTANCE_KEEP === "1" || !passed) console.log(`Consumer and evidence retained at ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
