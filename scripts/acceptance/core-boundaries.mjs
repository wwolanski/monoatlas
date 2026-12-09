import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-core-boundaries-"));
const consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const rules = {
  R1: "BOUNDARY-035",
  R2: "BOUNDARY-036",
  R3: "BOUNDARY-037",
  R4: "BOUNDARY-038",
};
const featureRoot = "client/src/features/orders";
let cli = path.join(repository, "packages/cli/bin/repoatlas.js");
let passed = false;

function run(executable, args, cwd = consumer, status = 0) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 180_000,
    env: { ...process.env, CI: "1", NO_COLOR: "1" },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, status, `${executable} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

function write(relativePath, contents) {
  const target = path.join(consumer, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return target;
}

function command(args, status) {
  return JSON.parse(run(process.execPath, [cli, ...args, "--format", "json", "--full"], consumer, status));
}

function lint(status = 0) {
  const result = command(["lint", "--eslint-only"], status);
  assert.deepEqual(result.errors, [], "a boundary fixture must not fail because the analyzer or provider failed");
  return result;
}

function diagnosticsFor(result, relativePath) {
  return result.diagnostics.filter(({ location }) => location?.file === relativePath);
}

function assertOneRule(result, relativePath, ruleId) {
  const diagnostics = diagnosticsFor(result, relativePath);
  assert.deepEqual(diagnostics.map(({ ruleId: actual }) => actual), [ruleId],
    `expected only ${ruleId} at ${relativePath}; received ${JSON.stringify(diagnostics)}`);
  return diagnostics[0];
}

function assertExecutionEvidence(result, ruleId, relativePath, coverage) {
  const record = result.execution.records.find((entry) => entry.ruleId === ruleId &&
    entry.scope.paths.includes(relativePath));
  assert.ok(record, `expected execution evidence for ${ruleId} at ${relativePath}`);
  assert.equal(record.status, "completed");
  assert.equal(record.scope.coverage, coverage);
  assert.ok(record.scope.description.length > 0, "execution evidence must explain its scope");
  return record;
}

function saveConfig(mutator) {
  const configPath = path.join(consumer, ".repoatlas/config.yaml");
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  mutator(config);
  fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
  return config;
}

function ruleControl(config, ruleId, control) {
  config.tooling.rules[ruleId] = {
    enabled: true,
    severity: "error",
    options: {},
    exceptions: [],
    ...config.tooling.rules[ruleId],
    ...control,
  };
}

try {
  fs.mkdirSync(consumer);
  run("git", ["init", "--quiet"]);
  command(["seed", "--feature", "orders"]);
  const tarballs = ["analyzer", "cli"].map((name) => {
    const packed = JSON.parse(run(npm, ["pack", "--json", "--pack-destination", scratch],
      path.join(repository, "packages", name)));
    return path.join(scratch, packed[0].filename);
  });

  // Local tarballs and npm's local cache only: acceptance never contacts a registry.
  run(npm, ["install", "--offline", "--no-audit", "--no-fund", "--no-save", "--no-package-lock", ...tarballs]);
  cli = path.join(consumer, "node_modules/@repoatlas/cli/bin/repoatlas.js");
  assert.ok(fs.existsSync(cli), "the consumer must run the installed CLI tarball");
  const configPath = path.join(consumer, ".repoatlas/config.yaml");
  const initialConfig = JSON.parse(fs.readFileSync(configPath, "utf8"));
  assert.equal(initialConfig.applications.client.architecture.extensions["backend-integration"], false);
  assert.equal(initialConfig.applications.client.architecture.features.orders.extensions["backend-integration"], false);
  saveConfig((config) => {
    const relativeImports = config.tooling.rules["IMPORT-002"]?.options ?? {};
    ruleControl(config, "IMPORT-002", {
      options: { ...relativeImports, relativePolicy: "allow-within-module" },
    });
  });

  // Baseline at cdb4eeff92af307c177ee8be18ef5e2299d59348: only domain React
  // produced BOUNDARY-011. Application React, domain fetch, domain storage, and
  // application fetch had no RepoAtlas boundary diagnostic. All five runs had
  // errors: []; files had explicit return types to avoid incidental lint findings.
  const baselinePaths = {
    domainReact: `${featureRoot}/domain/audit-react-control.ts`,
    applicationReact: `${featureRoot}/application/use-cases/audit-react.ts`,
    domainFetch: `${featureRoot}/domain/audit-fetch.ts`,
    domainStorage: `${featureRoot}/domain/audit-storage.ts`,
    applicationFetch: `${featureRoot}/application/use-cases/audit-fetch.ts`,
  };
  write(baselinePaths.domainReact, 'import { createElement } from "react";\nvoid createElement;\n');
  assertOneRule(lint(1), baselinePaths.domainReact, "BOUNDARY-011");
  for (const relativePath of Object.values(baselinePaths)) fs.rmSync(path.join(consumer, relativePath), { force: true });

  const injectedUseCase = `${featureRoot}/application/use-cases/load-order.mjs`;
  const cleanDomain = `${featureRoot}/domain/order-value.mjs`;
  const adapter = `${featureRoot}/infrastructure/orders-memory-adapter.mjs`;
  const composition = `${featureRoot}/composition/orders.mjs`;
  write(cleanDomain, `export function calculateOrderValue(order) {
  return { id: order.id, total: order.lines.reduce((sum, line) => sum + line.amount, 0) };
}
`);
  write(injectedUseCase, `import { calculateOrderValue } from "../../domain/order-value.mjs";

export async function loadOrder(loadOrderById, id) {
  const order = await loadOrderById(id);
  return calculateOrderValue(order);
}
`);
  write(adapter, `export function createMemoryOrdersAdapter() {
  return {
    async loadOrderById(id) {
      return { id, lines: [{ amount: 20 }, { amount: 22 }] };
    },
  };
}
`);
  write(composition, `import { loadOrder } from "../application/use-cases/load-order.mjs";
import { createMemoryOrdersAdapter } from "../infrastructure/orders-memory-adapter.mjs";

export function createOrdersComposition() {
  const adapter = createMemoryOrdersAdapter();
  return { loadOrder: (id) => loadOrder(adapter.loadOrderById, id) };
}
`);
  const cleanResult = lint();
  assert.deepEqual(cleanResult.diagnostics.filter(({ ruleId }) => Object.values(rules).includes(ruleId)), [],
    "a use case with an injected operation must pass all four core boundary rules");
  assertExecutionEvidence(cleanResult, rules.R1, injectedUseCase, "observed");
  assertExecutionEvidence(cleanResult, rules.R2, injectedUseCase, "observed");
  assertExecutionEvidence(cleanResult, rules.R3, cleanDomain, "observed");
  assertExecutionEvidence(cleanResult, rules.R4, injectedUseCase, "observed");
  const runtimeProbe = run(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import { createOrdersComposition } from ${JSON.stringify(`./${composition}`)};
    const uiContract = createOrdersComposition();
    const result = await uiContract.loadOrder("order-7");
    assert.deepEqual(result, { id: "order-7", total: 42 });
  `], consumer);
  assert.equal(runtimeProbe, "", "the injected use case should execute with an in-memory adapter");

  const uncertainUseCase = `${featureRoot}/application/use-cases/uncertain-fetch.mjs`;
  write(uncertainUseCase, `let read = fetch;
export function maybeRead(url) {
  return read(url);
}
`);
  const uncertaintyResult = lint();
  assert.deepEqual(diagnosticsFor(uncertaintyResult, uncertainUseCase), [],
    "a mutable API alias must not be reported as a proven direct global call");
  const uncertainEvidence = assertExecutionEvidence(uncertaintyResult, rules.R4, uncertainUseCase, "unknown");
  assert.match(uncertainEvidence.scope.description, /unknown|uncertain|alias|candidate/i,
    "uncertain candidates must state the evidence limitation");

  const inspectedUseCase = command(["inspect", injectedUseCase]);
  assert.equal(inspectedUseCase.coverage.analysis.status, "not-run",
    "read-only inspection must not claim that it executed the boundary checker");
  const inspectedCorePolicy = inspectedUseCase.context.policies.find(({ id }) => id === "core-boundaries");
  assert.ok(inspectedCorePolicy, "path inspection should expose the core boundary policy");
  assert.deepEqual(inspectedCorePolicy.checks.flatMap(({ rules: ids }) => ids), Object.values(rules),
    "path inspection should link the fixed core policy to each public rule ID");
  const inspectedApplication = inspectedUseCase.ruleApplications.find(({ ruleId }) => ruleId === rules.R4);
  assert.ok(inspectedApplication, "path inspection should expose the applicable R4 rule application");
  assert.equal(inspectedApplication.applicability, "applicable");
  assert.ok(inspectedApplication.target.paths.some((target) => inspectedUseCase.path === target ||
    inspectedUseCase.path.startsWith(`${target}/`)), "the R4 application target should cover the inspected path");
  assert.equal(inspectedApplication.execution.status, "not-run",
    "static inspection must leave rule application execution not-run");
  assert.equal(inspectedUseCase.coverage.rules.find(({ ruleId }) => ruleId === rules.R4)?.status, "not-run",
    "path inspection should expose the applicable direct-I/O control without claiming execution");
  fs.rmSync(path.join(consumer, uncertainUseCase), { force: true });

  // Supply a local package declaration so R2 tests import classification without
  // installing or contacting an external transport package.
  const axiosDirectory = path.join(consumer, "node_modules/axios");
  fs.mkdirSync(axiosDirectory, { recursive: true });
  fs.writeFileSync(path.join(axiosDirectory, "package.json"), JSON.stringify({
    name: "axios", version: "0.0.0-acceptance", type: "module", types: "index.d.ts", exports: { ".": { types: "./index.d.ts", default: "./index.js" } },
  }));
  fs.writeFileSync(path.join(axiosDirectory, "index.d.ts"), "export interface AxiosResponse<T = unknown> { readonly data: T; }\n");
  fs.writeFileSync(path.join(axiosDirectory, "index.js"), "export {};\n");

  const violations = [
    ["R1", `${featureRoot}/application/use-cases/audit-react.ts`, 'import type { ReactNode } from "react";\nexport type AuditView = ReactNode;\n'],
    ["R2", `${featureRoot}/application/use-cases/audit-transport.ts`, 'import type { AxiosResponse } from "axios";\nexport type AuditResponse = AxiosResponse<{ id: string }>;\n'],
    ["R3", `${featureRoot}/domain/audit-fetch.ts`, 'export async function auditFetch(url: string): Promise<Response> { return await fetch(url); }\n'],
    ["R3", `${featureRoot}/domain/audit-storage.ts`, 'export function auditStorage(key: string): string | null { return localStorage.getItem(key); }\n'],
    ["R4", `${featureRoot}/application/use-cases/audit-fetch.ts`, 'export async function auditFetch(url: string): Promise<Response> { return await fetch(url); }\n'],
  ];
  for (const [key, relativePath, source] of violations) {
    write(relativePath, source);
    const result = lint(1);
    assertOneRule(result, relativePath, rules[key]);
    assert.equal(initialConfig.applications.client.architecture.extensions["backend-integration"], false,
      "the core boundary must stay active with backend integration disabled");
    fs.rmSync(path.join(consumer, relativePath), { force: true });
  }

  const inspected = command(["inspect-rule", rules.R1]);
  assert.match(JSON.stringify(inspected), new RegExp(rules.R1));
  assert.match(JSON.stringify(inspected), /summary|reason|fix/i,
    "public rule inspection should expose the same requirement and remediation as lint");

  // Verify per-ID control behavior while another boundary remains enabled.
  const r1Path = violations[0][1];
  write(r1Path, violations[0][2]);
  saveConfig((config) => {
    ruleControl(config, rules.R1, { enabled: false });
  });
  const disabledResult = lint(0);
  assert.deepEqual(diagnosticsFor(disabledResult, r1Path), [], "disabled R1 must produce no diagnostic");
  const r2Path = violations[1][1];
  write(r2Path, violations[1][2]);
  const independent = lint(1);
  assertOneRule(independent, r2Path, rules.R2);
  assert.deepEqual(diagnosticsFor(independent, r1Path), [], "disabled R1 must not suppress or create diagnostics");
  assert.deepEqual(disabledResult.diagnostics.filter(({ ruleId }) => Object.values(rules).includes(ruleId)), [],
    "the clean consumer must have no core boundary diagnostics");

  saveConfig((config) => {
    ruleControl(config, rules.R2, { severity: "warning" });
    ruleControl(config, rules.R1, { enabled: false, severity: "error" });
  });
  const warningResult = lint(0);
  const warning = assertOneRule(warningResult, r2Path, rules.R2);
  assert.equal(warning.severity, "warning", "severity must be honored for the selected public rule ID");

  saveConfig((config) => {
    ruleControl(config, rules.R1, { enabled: true, severity: "error" });
    ruleControl(config, rules.R2, { exceptions: [r2Path] });
  });
  const exceptedResult = lint(1);
  assert.deepEqual(diagnosticsFor(exceptedResult, r2Path), [], "the configured path exception must suppress R2");
  assertOneRule(exceptedResult, r1Path, rules.R1);

  saveConfig((config) => {
    config.applications.client.architecture = null;
    ruleControl(config, rules.R1, { exceptions: [] });
    ruleControl(config, rules.R2, { exceptions: [] });
  });
  const noProfile = command(["lint", "--eslint-only"], 1);
  assert.equal(noProfile.configuration.status, "invalid");
  assert.deepEqual(noProfile.errors.map(({ stage, code, field }) => ({ stage, code, field })), [
    { stage: "configuration", code: "missing-profile", field: "applications.client.architecture" },
  ], "a React client must declare its complete architecture before rules can execute");
  assert.deepEqual(noProfile.diagnostics.filter(({ ruleId }) => Object.values(rules).includes(ruleId)), [],
    "invalid architecture must not claim core-boundary diagnostics");
  assert.deepEqual(noProfile.execution.records.filter(({ ruleId }) => Object.values(rules).includes(ruleId)), [],
    "invalid architecture must not produce execution evidence for core-boundary rules");

  passed = true;
  console.log("Installed core-boundaries consumer acceptance passed.");
} finally {
  if (process.env.REPOATLAS_ACCEPTANCE_KEEP === "1" || !passed) console.log(`Consumer and evidence retained at ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
