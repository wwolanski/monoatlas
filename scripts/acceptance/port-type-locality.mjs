import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-port-type-locality-"));
const consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const offline = process.env.REPOATLAS_ACCEPTANCE_OFFLINE === "1";
const feature = "client/src/features/orders";
let cli = path.join(repository, "packages/cli/bin/repoatlas.js");
let passed = false;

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

function command(args, status = 0) {
  return JSON.parse(run(process.execPath, [cli, ...args, "--format", "json"], consumer, status));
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
  const configPath = path.join(consumer, ".repoatlas/config.yaml");
  const requireFromAnalyzer = createRequire(path.join(repository, "packages/analyzer/package.json"));
  const { parse, stringify } = requireFromAnalyzer("yaml");
  const config = parse(fs.readFileSync(configPath, "utf8"));
  config.applications.client.architecture.features.orders.extensions["ports-and-adapters"] = enabled;
  fs.writeFileSync(configPath, stringify(config));
}

function pack(packageName) {
  const packagePath = path.join(repository, "packages", packageName);
  const output = run(npm, ["pack", "--json", "--pack-destination", scratch], packagePath);
  return path.join(scratch, JSON.parse(output)[0].filename);
}

try {
  fs.mkdirSync(consumer);
  run("git", ["init", "--quiet"]);
  command(["seed", "--feature", "orders"]);

  const tarballs = [pack("analyzer"), pack("cli")];
  run(npm, ["install", ...(offline ? ["--offline"] : []), "--no-audit", "--no-fund", "--no-save", "--no-package-lock", ...tarballs]);
  cli = path.join(consumer, "node_modules/@repoatlas/cli/bin/repoatlas.js");
  assert.ok(fs.existsSync(cli), "acceptance must use the installed CLI tarball");

  const portPath = `${feature}/application/ports/order-reader.types.ts`;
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
  write(adapterPath, `import type { ReadOrderPort, ReadOrderQuery, ReadOrderResponse } from "@/features/orders/application/ports/order-reader.types.js";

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
  write(helperPath, `import type { SingleConsumerPortHelper } from "@/features/orders/application/ports/order-reader.types.js";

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
  assert.ok(typeRuleJson.includes("applications.<id>.architecture.modules.<module>.portsAndAdapters"));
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

  passed = true;
  console.log("Installed port type-locality acceptance passed.");
} finally {
  if (process.env.REPOATLAS_ACCEPTANCE_KEEP === "1" || !passed) console.log(`Consumer and evidence retained at ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
