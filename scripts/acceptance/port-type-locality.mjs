import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { packageArchive } from "./package-archive.mjs";
import { loadSeedConfiguration, updateSeedConfiguration, writeSeedConfiguration } from "./fixtures/seeded-configuration.mjs";

import { authorRepositoryConfiguration } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "./fixtures/repository-model.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-port-type-locality-"));
const consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const offline = process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1";
const feature = "client/src/features/orders";
let cli = path.join(repository, "packages/cli/bin/matlas.js");
let configApi;
let passed = false;
const artifacts = [];

function run(executable, args, cwd = consumer, status = 0) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 180_000,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false" },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, status,
    `${executable} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

function write(relativePath, contents) {
  const target = path.join(consumer, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return target;
}

function snapshotConsumer() {
  const files = [];
  const visit = (relative = "") => {
    const directory = path.join(consumer, relative);
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
      if (!relative && [".git", "node_modules"].includes(entry.name)) continue;
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      const filename = path.join(consumer, name);
      const mode = fs.lstatSync(filename).mode & 0o777;
      if (entry.isSymbolicLink()) files.push([name, "link", fs.readlinkSync(filename), mode]);
      else if (entry.isDirectory()) {
        files.push([name, "directory", mode]);
        visit(name);
      } else files.push([name, "file", createHash("sha256").update(fs.readFileSync(filename)).digest("hex"), mode]);
    }
  };
  visit();
  return createHash("sha256").update(JSON.stringify(files)).digest("hex");
}

function command(args, status = 0) {
  return JSON.parse(run(process.execPath, [cli, ...args, "--format", "json", "--full"], consumer, status));
}

function rejectedWithoutChanges(args, description) {
  const before = snapshotConsumer();
  const result = spawnSync(process.execPath, [cli, ...args, "--format", "json", "--full"], {
    cwd: consumer,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 180_000,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false" },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 1, `${description} must exit with status 1: ${result.stdout}\n${result.stderr}`);
  if (result.stdout.trim()) {
    const report = JSON.parse(result.stdout);
    assert.ok(Array.isArray(report.errors) && report.errors.length > 0, `${description} must report a rejected command`);
  } else {
    assert.match(result.stderr, /^MonoAtlas failed: Unknown matlas check option: --fix\./,
      `${description} must report the plain-text check option error when JSON output cannot be produced`);
  }
  assert.equal(snapshotConsumer(), before, `${description} must not change consumer files`);
}

function lintChecks(status = 1) {
  const result = command(["lint", "--checks-only"], status);
  assert.deepEqual(result.errors, [], "installed consumer checks must complete without provider errors");
  return result;
}

function lintAdapters() {
  const result = command(["lint", "--eslint-only"], 1);
  assert.deepEqual(result.errors, [], "installed adapter checks must complete without provider errors");
  return result;
}

function diagnosticsFor(result, relativePath) {
  return result.diagnostics.filter(({ location }) => location?.file === relativePath);
}

function typeLocalityFindings(result, relativePath) {
  return diagnosticsFor(result, relativePath)
    .filter(({ ruleId }) => ["TYPE-001", "TYPE-003", "TYPE-004"].includes(ruleId))
    .map(({ ruleId, location }) => [ruleId, location.line])
    .sort((left, right) => left[1] - right[1] || left[0].localeCompare(right[0]));
}

function enablePorts(enabled) {
  updateSeedConfiguration(configApi, consumer, (config) => {
    const architecture = featureArchitecture(config, "client", "orders");
    architecture.extensions["ports-and-adapters"] = enabled;
    architecture.decisions["ports-and-adapters-layout"] = enabled ? "flat" : null;
  });
}

function featureArchitecture(config, applicationId, featureName) {
  const architecture = config.applications[applicationId].architecture.features[featureName];
  architecture.extensions ??= {};
  architecture.decisions ??= {};
  return architecture;
}

function pack(packageName) {
  const { filename } = packageArchive(packageName, scratch);
  artifacts.push({ package: packageName, sha256: createHash("sha256").update(fs.readFileSync(filename)).digest("hex") });
  return filename;
}

function verifyInstalledHelp() {
  for (const name of ["check", "lint"]) {
    const help = run(process.execPath, [cli, name, "--help"]);
    const normalizedHelp = help.replace(/\s+/g, " ").trim();
    assert.ok(normalizedHelp.includes("--cache and additional file patterns are rejected before execution; file selection and rule controls come from .monoatlas."),
      `${name} help must explain that file-selection arguments are rejected`);
    if (name === "check") {
      assert.ok(normalizedHelp.includes("--fix is available only with matlas lint."));
      assert.ok(!normalizedHelp.includes("matlas check --fix"));
    } else {
      assert.ok(normalizedHelp.includes("matlas lint --eslint-only --fix"),
        "lint help must retain the supported --eslint-only --fix invocation");
      assert.ok(normalizedHelp.includes("--fix cannot be combined with --checks-only."));
    }
    assert.ok(!help.includes("[eslint args]"));
  }
  const referenceHelp = run(process.execPath, [cli, "reference", "--help"]);
  assert.ok(referenceHelp.includes("Without .monoatlas/config.yaml"));
  assert.ok(referenceHelp.includes("unqualified architecture flags are rejected"));
  assert.ok(referenceHelp.includes("matlas help plan configure-state"));
  assert.equal(command(["reference"]).applications[0].id, "client");

  rejectedWithoutChanges(["check", "--fix"], "check --fix");
  rejectedWithoutChanges(["lint", "--checks-only", "--fix"], "lint --checks-only --fix");
  rejectedWithoutChanges(["check", "--cache"], "check --cache");
  rejectedWithoutChanges(["lint", "--eslint-only", "--cache"], "lint --eslint-only --cache");
  rejectedWithoutChanges(["check", "client/src/features/orders/domain/model.ts"], "check with an additional file pattern");
  rejectedWithoutChanges(["lint", "--eslint-only", "client/src/features/orders/domain/model.ts"], "lint with an additional file pattern");

  const configBefore = fs.readFileSync(path.join(consumer, ".monoatlas/config.yaml"), "utf8");
  run(process.execPath, [cli, "reference", "--feature", "orders"], consumer, 1);
  const fixed = command(["lint", "--eslint-only", "--fix"]);
  assert.deepEqual(fixed.errors, [], "lint --eslint-only --fix is a supported command");
  assert.equal(fs.readFileSync(path.join(consumer, ".monoatlas/config.yaml"), "utf8"), configBefore);
}

function verifyMixedProfiles(portPath, portSource) {
  const configuration = loadSeedConfiguration(configApi, consumer);
  const config = structuredClone(configuration.authored);
  const clientArchitecture = featureArchitecture(config, "client", "orders");
  clientArchitecture.extensions["ports-and-adapters"] = true;
  clientArchitecture.decisions["ports-and-adapters-layout"] = "flat";
  config.workspaces.admin = { root: "admin", manifest: "admin/package.json" };
  config.applications.admin = { ...structuredClone(config.applications.client), workspaceId: "admin",
    rules: { "TYPE-004": { enabled: false, severity: null, options: {}, exceptions: [] } } };
  config.applications.admin.architecture.features.orders.extensions["ports-and-adapters"] = false;
  config.applications.admin.architecture.features.orders.decisions["ports-and-adapters-layout"] = null;
  const server = authorRepositoryConfiguration(repositoryModelConfig({ apps: [], servers: [
    { id: "api", workspaceId: "api", root: "services/api", units: ["orders"] },
  ], packages: [], unmanaged: [] }));
  Object.assign(config.workspaces, server.workspaces);
  Object.assign(config.applications, server.applications);
  for (const [id, sourceRoot] of [["admin", "src"], ["api", "src"]]) {
    config.testingSystem.owners.push({
      owner: `application:${id}`,
      sourceRoots: [sourceRoot],
      testRoot: "tests",
      management: "unmanaged",
      reason: "TYPE-004 mixed-profile acceptance fixture only; this added application does not define an executable application test suite.",
    });
  }
  const portFiles = new Map([["client", portPath]]);

  for (const [id, root, units] of [["admin", "admin", "features"], ["api", "services/api", "modules"]]) {
    write(`${root}/package.json`, JSON.stringify({ name: `@acceptance/${id}`, private: true, type: "module" }));
    write(`${root}/tsconfig.json`, JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, module: "NodeNext", moduleResolution: "NodeNext", types: [],
        baseUrl: ".", paths: { [`@${id}/*`]: ["src/*"] } },
      include: ["src/**/*.ts"],
    }));
    const unit = `${root}/src/${units}/orders`;
    const ownPort = `${unit}/application/ports/order-reader-port.types.ts`;
    portFiles.set(id, ownPort);
    write(ownPort, portSource);
    write(`${unit}/infrastructure/adapters/order-reader-adapter.ts`, `import type { ReadOrderPort, ReadOrderQuery, ReadOrderResponse } from "@${id}/${units}/orders/application/ports/order-reader-port.types.js";
export function createOrderReaderAdapter(read: (query: ReadOrderQuery) => Promise<ReadOrderResponse>): ReadOrderPort { return { read }; }
`);
    write(`${unit}/application/use-cases/use-port-helper.ts`, `import type { SingleConsumerPortHelper } from "../ports/order-reader-port.types.js";
export function usePortHelper(value: SingleConsumerPortHelper): string { return value.cacheKey; }
`);
    config.tooling.typescript.manifest.push(`${root}/src/**/*.ts`);
    config.tooling.typescript.projects.push(`${root}/tsconfig.json`);
    config.tooling.tools.typecheck.projects.push(`${root}/tsconfig.json`);
  }
  const manifestPath = path.join(consumer, "package.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  manifest.workspaces.push("admin", "services/api");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  const writeMixedProfiles = () => {
    writeSeedConfiguration(consumer, configuration, config);
    for (const id of ["admin", "api"]) write(`.monoatlas/config/applications/${id}.yaml`, `${JSON.stringify(config.applications[id], null, 2)}\n`);
    write(".monoatlas/config/applications.yaml", ["client", "admin", "api"]
      .map((id) => `${id}: !include config/applications/${id}.yaml`).join("\n") + "\n");
  };
  writeMixedProfiles();

  let result = lintChecks();
  const expected = [["TYPE-004", 4], ["TYPE-003", 5]];
  assert.deepEqual(typeLocalityFindings(result, portPath), expected);
  assert.deepEqual(typeLocalityFindings(result, portFiles.get("api")), expected,
    "server module ports keep their independent ownership and native type checks");
  assert.deepEqual(typeLocalityFindings(result, portFiles.get("admin")), [["TYPE-003", 5]],
    "the second client's disabled TYPE-004 does not affect the first client or server");
  for (const [id, ownPort] of portFiles) {
    const records = result.execution.records.filter(({ ruleId, owner }) => owner?.applicationId === id && ["TYPE-001", "TYPE-003", "TYPE-004"].includes(ruleId));
    assert.equal(records.length, 3);
    assert.ok(records.every(({ ruleId, status, scope }) => id === "admin" && ruleId === "TYPE-004"
      ? status === "disabled" : status === "completed" && scope.coverage === "observed"));
    assert.equal(command(["inspect", ownPort]).owner.applicationId, id);
  }

  config.applications.admin.rules["TYPE-004"] = { enabled: true, severity: null, options: {}, exceptions: [portFiles.get("admin")] };
  writeMixedProfiles();
  result = lintChecks();
  assert.deepEqual(typeLocalityFindings(result, portFiles.get("admin")), [["TYPE-003", 5]],
    "a declaration-path exception still applies only to its own client after reference dispatch");
  assert.deepEqual(typeLocalityFindings(result, portPath), expected);
  assert.deepEqual(typeLocalityFindings(result, portFiles.get("api")), expected);

  config.applications.admin.architecture.features.orders.extensions ??= {};
  config.applications.admin.architecture.features.orders.decisions ??= {};
  config.applications.admin.architecture.features.orders.extensions["ports-and-adapters"] = true;
  config.applications.admin.architecture.features.orders.decisions["ports-and-adapters-layout"] = "flat";
  writeMixedProfiles();
  const adapters = lintAdapters();
  for (const [id, ownPort] of portFiles) {
    const adapter = ownPort.replace("application/ports/order-reader-port.types.ts", "infrastructure/adapters/order-reader-adapter.ts");
    assert.ok(!diagnosticsFor(adapters, adapter).some(({ ruleId }) => ruleId === "API-006"),
      `${id}'s adapter resolves its own port through its owning TypeScript aliases`);
    const records = (id === "api" ? result : adapters).execution.records;
    assert.ok(records.some(({ ruleId, owner, status, scope }) => ruleId === "API-006" && owner?.applicationId === id &&
      status === "completed" && scope.coverage === "observed" && scope.paths.includes(adapter)),
    `${id}'s API-006 executor must observe the adapter rather than merely omit a finding`);
  }
}

try {
  fs.mkdirSync(consumer);
  run("git", ["init", "--quiet"]);
  command(["seed", "--feature", "orders"]);

  const tarballs = [pack("analyzer"), pack("cli")];
  run(npm, ["install", ...(offline ? ["--offline"] : []), "--no-audit", "--no-fund", "--no-save", "--no-package-lock", ...tarballs]);
  cli = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
  configApi = createRequire(path.join(consumer, "package.json"))("@monoatlas/analyzer/config");
  assert.ok(fs.existsSync(cli), "acceptance must use the installed CLI tarball");
  verifyInstalledHelp();

  const portPath = `${feature}/application/ports/order-reader-port.types.ts`;
  const adapterPath = `${feature}/infrastructure/adapters/order-reader-adapter.ts`;
  const invalidAdapterPath = `${feature}/infrastructure/adapters/undeclared-adapter.ts`;
  const leakedAdapterPath = `${feature}/ui/components/leaked-adapter.ts`;
  const compositionPath = `${feature}/composition/order-reader-composition.ts`;
  const helperPath = `${feature}/application/use-cases/use-port-helper.ts`;
  const sharedShapePath = `${feature}/application/use-cases/shared-order-shape.ts`;
  const sharedReaderPath = `${feature}/application/use-cases/read-shared-order-shape.ts`;
  const sharedSummaryPath = `${feature}/composition/summarize-shared-order-shape.ts`;

  write(portPath, `export type ReadOrderQuery = { id: string };
export type ReadOrderResponse = { id: string; total: number };
export interface ReadOrderPort { read(query: ReadOrderQuery): Promise<ReadOrderResponse>; }
export type SingleConsumerPortHelper = { cacheKey: string };
export type UnusedPortType = { neverUsed: true };
`);
  write(adapterPath, `import type { ReadOrderPort, ReadOrderQuery, ReadOrderResponse } from "@/features/orders/application/ports/order-reader-port.types.js";

export function createOrderReaderAdapter(read: (query: ReadOrderQuery) => Promise<ReadOrderResponse>): ReadOrderPort {
  return { read };
}
`);
  write(invalidAdapterPath, `export function createUndeclaredAdapter(): { readonly ready: boolean } { return { ready: true }; }
`);
  write(leakedAdapterPath, `import { createUndeclaredAdapter } from "@/features/orders/infrastructure/adapters/undeclared-adapter.js";
export const leakedAdapter = createUndeclaredAdapter();
`);
  write(compositionPath, `import { createOrderReaderAdapter } from "@/features/orders/infrastructure/adapters/order-reader-adapter.js";

export function createOrderReaderComposition() {
  const reader = createOrderReaderAdapter(async query => ({ id: query.id, total: 42 }));
  return { readOrder: (id: string) => reader.read({ id }) };
}
`);
  write(helperPath, `import type { SingleConsumerPortHelper } from "@/features/orders/application/ports/order-reader-port.types.js";

export function usePortHelper(value: SingleConsumerPortHelper): string { return value.cacheKey; }
`);
  write(sharedShapePath, `export type SharedOrderShape = { id: string; total: number };
`);
  write(sharedReaderPath, `import type { SharedOrderShape } from "@/features/orders/application/use-cases/shared-order-shape.js";

export function readSharedOrderShape(value: SharedOrderShape): string { return value.id; }
`);
  write(sharedSummaryPath, `import type { SharedOrderShape } from "@/features/orders/application/use-cases/shared-order-shape.js";

export function summarizeSharedOrderShape(value: SharedOrderShape): number { return value.total; }
`);

  run(npm, ["run", "build"]);
  const portSource = fs.readFileSync(path.join(consumer, portPath), "utf8");
  const declarationLine = (name) => portSource.split("\n").findIndex((line) => line.includes(name)) + 1;

  enablePorts(true);
  let result = lintChecks();
  assert.deepEqual(typeLocalityFindings(result, portPath), [
    ["TYPE-004", declarationLine("SingleConsumerPortHelper")],
    ["TYPE-003", declarationLine("UnusedPortType")],
  ], "recognized ports and their named signature types remain in application/ports while ordinary single-consumer and dead-export rules still apply");
  assert.deepEqual(diagnosticsFor(result, adapterPath), [], "a typed adapter returning the declared port satisfies API-006");
  assert.deepEqual(diagnosticsFor(result, compositionPath), [], "composition infers and uses the adapter port without a duplicate annotation");
  assert.deepEqual(typeLocalityFindings(result, sharedShapePath), [["TYPE-001", 1]],
    "TYPE-001 still requires separation for a non-dedicated type shared by production files");
  const enabledAdapters = lintAdapters();
  assert.deepEqual(diagnosticsFor(enabledAdapters, adapterPath), [], "the valid adapter satisfies all ESLint architecture checks");
  assert.deepEqual(diagnosticsFor(enabledAdapters, invalidAdapterPath).map(({ ruleId }) => ruleId), ["API-006"],
    "API-006 independently rejects an adapter with no recognized port");
  assert.ok(diagnosticsFor(enabledAdapters, leakedAdapterPath).some(({ ruleId }) => ruleId === "BOUNDARY-042"),
    "type locality must not weaken adapter privacy");

  const typeRule = command(["inspect-rule", "TYPE-004"]);
  const typeRuleJson = JSON.stringify(typeRule);
  assert.ok(typeRuleJson.includes("Recognized application ports and named types in their signatures"));
  assert.ok(typeRuleJson.includes("applications.<id>.architecture.modules.<module>.extensions.ports-and-adapters"));
  assert.ok(typeRuleJson.includes("applications.<id>.architecture.features.<feature>.extensions.ports-and-adapters"));
  const typePathInspection = command(["inspect", portPath]);
  assert.equal(typePathInspection.ruleApplications.find(({ ruleId }) => ruleId === "TYPE-004")?.execution.status, "not-run");
  assert.equal(typePathInspection.coverage.rules.find(({ ruleId }) => ruleId === "TYPE-004")?.status, "not-run");

  enablePorts(false);
  result = lintChecks();
  assert.deepEqual(typeLocalityFindings(result, portPath), [
    ["TYPE-004", declarationLine("ReadOrderQuery")],
    ["TYPE-004", declarationLine("ReadOrderResponse")],
    ["TYPE-004", declarationLine("ReadOrderPort")],
    ["TYPE-004", declarationLine("SingleConsumerPortHelper")],
    ["TYPE-003", declarationLine("UnusedPortType")],
  ], "disabling ports restores ordinary type-locality behavior for the signature and helper types");
  assert.deepEqual(typeLocalityFindings(result, sharedShapePath), [["TYPE-001", 1]]);
  const disabledAdapters = lintAdapters();
  assert.deepEqual(diagnosticsFor(disabledAdapters, invalidAdapterPath), [], "API-006 is inactive when ports-and-adapters is disabled");
  assert.ok(!diagnosticsFor(disabledAdapters, leakedAdapterPath).some(({ ruleId }) => ruleId === "BOUNDARY-042"),
    "adapter privacy follows the owning feature activation independently of type locality");

  const runtimeProbe = run(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import path from "node:path";
    import { createServer } from "vite";
    const server = await createServer({ root: path.resolve("client"), server: { middlewareMode: true }, appType: "custom" });
    try {
      const entry = path.relative(server.config.root, path.resolve(${JSON.stringify(compositionPath)})).split(path.sep).join("/");
      const feature = await server.ssrLoadModule("/" + entry);
      assert.deepEqual(await feature.createOrderReaderComposition().readOrder("order-7"), { id: "order-7", total: 42 });
      console.log("Inferred composition calls its adapter successfully.");
    } finally {
      await server.close();
    }
  `]);
  assert.ok(runtimeProbe.includes("Inferred composition calls its adapter successfully."));

  verifyMixedProfiles(portPath, portSource);

  passed = true;
  console.log(JSON.stringify({ artifacts, mixedProfiles: ["client", "admin", "api"],
    controls: ["ports activation", "disabled", "declaration-path exception", "inspection"], installedHelp: true }));
  console.log("Installed port type-locality acceptance passed.");
} finally {
  if (process.env.MONOATLAS_ACCEPTANCE_KEEP === "1" || !passed) console.log(`Consumer and evidence retained at ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
