import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-explicit-ports-"));
const consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const rule = "BOUNDARY-039";
const orders = "client/src/features/orders";
const billing = "client/src/features/billing";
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

function command(args, status = 0, cwd = consumer) {
  return JSON.parse(run(process.execPath, [cli, ...args, "--format", "json"], cwd, status));
}

function lint(status = 0) {
  const result = command(["lint", "--eslint-only"], status);
  assert.deepEqual(result.errors, [], "the consumer must not fail because an analyzer or provider failed");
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
  const configPath = path.join(consumer, ".repoatlas/config.yaml");
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  mutator(config);
  fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
  return config;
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
        if (!ignoredPaths.has(relative)) snapshot.set(relative, fs.readFileSync(target));
      }
    }
  };
  visit(consumer);
  return snapshot;
}

function assertSameSnapshot(before, after, label) {
  assert.deepEqual([...after.keys()].sort(), [...before.keys()].sort(), `${label} must not create or remove files`);
  for (const [relative, contents] of before) {
    assert.deepEqual(after.get(relative), contents, `${label} must not modify ${relative}`);
  }
}

try {
  fs.mkdirSync(consumer);
  run("git", ["init", "--quiet"]);
  command(["seed", "--feature", "orders"]);

  // Keep two feature owners in one consumer so the feature-level switch can be
  // compared with an otherwise identical feature that remains opted out.
  const initialConfig = JSON.parse(fs.readFileSync(path.join(consumer, ".repoatlas/config.yaml"), "utf8"));
  assert.equal(initialConfig.architecture.extensions["explicit-ports"], false,
    "explicit ports must be disabled by default");
  assert.equal(initialConfig.architecture.features.orders.extensions["explicit-ports"], false,
    "the seeded feature must inherit the disabled default");
  assert.equal(fs.existsSync(path.join(consumer, orders, "application/ports")), false,
    "the default seed must not add a boundary ports directory while explicit ports is off");
  saveConfig((config) => {
    config.architecture.features.billing = structuredClone(config.architecture.features.orders);
    config.architecture.features.billing.extensions["explicit-ports"] = false;
    const importControl = config.rules["IMPORT-002"] ?? {};
    config.rules["IMPORT-002"] = {
      enabled: true,
      severity: "error",
      exceptions: [],
      ...importControl,
      options: { ...importControl.options, relativePolicy: "allow-within-module" },
    };
  });
  fs.mkdirSync(path.join(consumer, billing, "application/use-cases"), { recursive: true });
  fs.mkdirSync(path.join(consumer, billing, "infrastructure"), { recursive: true });

  const tarballs = ["analyzer", "cli"].map((name) => {
    const packed = JSON.parse(run(npm, ["pack", "--json", "--pack-destination", scratch],
      path.join(repository, "packages", name)));
    return path.join(scratch, packed[0].filename);
  });
  run(npm, ["install", "--offline", "--no-audit", "--no-fund", "--no-save", "--no-package-lock", ...tarballs]);
  cli = path.join(consumer, "node_modules/@repoatlas/cli/bin/repoatlas.js");
  assert.ok(fs.existsSync(cli), "acceptance must run the installed CLI tarball");

  const consumerRequire = createRequire(path.join(consumer, "package.json"));
  const { createSeedDesign } = await import(pathToFileURL(
    consumerRequire.resolve("@repoatlas/analyzer/architecture")).href);
  for (const enabled of [false, true]) {
    const seedRoot = path.join(scratch, enabled ? "seed-explicit-ports-on" : "seed-explicit-ports-off");
    fs.mkdirSync(seedRoot);
    run("git", ["init", "--quiet"], seedRoot);
    const design = createSeedDesign({
      runtime: "react-vite",
      featureNames: ["orders"],
      architecture: { features: { orders: { extensions: { "explicit-ports": enabled } } } },
      selection: { examples: [{ id: "injected-operation", owner: "orders" }] },
    });
    fs.writeFileSync(path.join(seedRoot, "design.json"), `${JSON.stringify(design, null, 2)}\n`);
    command(["seed", "--design", "design.json"], 0, seedRoot);
    const seedConfig = JSON.parse(fs.readFileSync(path.join(seedRoot, ".repoatlas/config.yaml"), "utf8"));
    assert.equal(seedConfig.architecture.features.orders.extensions["explicit-ports"], enabled,
      `generated seed config must preserve explicit-ports=${enabled} for the feature`);
    const generatedPorts = path.join(seedRoot, "client/src/features/orders/application/ports");
    assert.equal(fs.existsSync(generatedPorts), enabled,
      `generated seed must ${enabled ? "include" : "omit"} application/ports when explicit ports is ${enabled ? "on" : "off"}`);
    const featureRoot = path.join(seedRoot, "client/src/features/orders");
    const contract = path.join(featureRoot, enabled
      ? "application/ports/_injected-operation.types.example.ts"
      : "application/use-cases/_injected-operation.types.example.ts");
    for (const generatedPath of [
      contract,
      path.join(featureRoot, "application/use-cases/_injected-operation.example.ts"),
      path.join(featureRoot, "infrastructure/storage/_in-memory-operation.example.ts"),
      path.join(featureRoot, "composition/_injected-operation.example.ts"),
    ]) {
      assert.ok(fs.existsSync(generatedPath), `selected seed example must generate ${path.relative(seedRoot, generatedPath)}`);
    }

    // Reuse the installed consumer dependency tree. This keeps both generated
    // seed modes on the same package versions without a second registry install.
    fs.symlinkSync(path.join(consumer, "node_modules"), path.join(seedRoot, "node_modules"), "junction");
    run(npm, ["run", "build"], seedRoot);
    const checkedSeed = command(["check"], 0, seedRoot);
    assert.deepEqual(checkedSeed.errors, [], "generated injected-operation seed must have no RepoAtlas errors");
    assert.deepEqual(checkedSeed.diagnostics, [], "generated injected-operation seed must pass installed-consumer checks");
    const runtimeProbe = run(process.execPath, ["--input-type=module", "--eval", `
      import assert from "node:assert/strict";
      import path from "node:path";
      import { createServer } from "vite";
      const server = await createServer({ server: { middlewareMode: true }, appType: "custom" });
      try {
        const featureEntry = path.relative(server.config.root,
          path.resolve("client/src/features/orders/index.ts")).split(path.sep).join("/");
        const feature = await server.ssrLoadModule("/" + featureEntry);
        assert.equal(await feature.runInMemoryInjectedOperation(), "injected operation");
      } finally {
        await server.close();
      }
    `], seedRoot);
    assert.equal(runtimeProbe, "", "generated feature public entry must execute its injected in-memory operation");
  }

  const useCasePath = `${orders}/application/use-cases/load-order.mjs`;
  const validPortPath = `${orders}/application/ports/order-operations.d.ts`;
  const validAdapterPath = `${orders}/infrastructure/storage/orders-adapter.mts`;
  const memoryAdapterPath = `${orders}/infrastructure/storage/orders-memory-adapter.mjs`;
  const compositionPath = `${orders}/composition/orders.mjs`;
  const badTypePath = `${orders}/infrastructure/storage/bad-type-import.mts`;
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
  write(validAdapterPath, `import type { OrderOperations } from "../../application/ports/order-operations.js";

export const ordersAdapter: OrderOperations = {
  loadOrder(id) { return Promise.resolve({ id }); },
};
`);
  write(memoryAdapterPath, `export function createMemoryOrdersAdapter() {
  return { async loadOrderById(id) { return { id, total: 42 }; } };
}
`);
  write(compositionPath, `import { loadOrder } from "../application/use-cases/load-order.mjs";
import { createMemoryOrdersAdapter } from "../infrastructure/storage/orders-memory-adapter.mjs";

export function createOrdersComposition() {
  const adapter = createMemoryOrdersAdapter();
  return { loadOrder: (id) => loadOrder(adapter.loadOrderById, id) };
}
`);
  write(badTypePath, `import type { loadOrder } from "../../application/use-cases/load-order.mjs";
export type WrongApplicationContract = typeof loadOrder;
`);
  write(offTypePath, `import type { loadOrder } from "../../application/use-cases/load-order.mjs";
export type ExistingApplicationType = typeof loadOrder;
`);
  write(reverseOrdersPath, `import { createMemoryOrdersAdapter } from "../../infrastructure/storage/orders-memory-adapter.mjs";
export const adapter = createMemoryOrdersAdapter();
`);
  write(`${billing}/infrastructure/storage/billing-adapter.mjs`, `export const billingAdapter = {};
`);
  write(reverseBillingPath, `import { billingAdapter } from "../../infrastructure/storage/billing-adapter.mjs";
export const adapter = billingAdapter;
`);

  const requestPath = "configure-orders-ports.request.json";
  const planPath = "configure-orders-ports.plan.json";
  write(requestPath, `${JSON.stringify({
    kind: "configure-ports",
    feature: "orders",
    extensions: { "explicit-ports": true },
  }, null, 2)}\n`);
  const beforePreview = snapshotFiles();
  const plan = command(["plan", requestPath, "--save", planPath]);
  assert.equal(plan.status, "requires-work", "port configuration is a preview that leaves mechanical changes for M3");
  assert.deepEqual(plan.operations, [], "M2 port configuration must not plan file mutations");
  const transition = plan.portTransition;
  assert.equal(transition.apiVersion, "repoatlas.ports-transition-preview/v1");
  assert.equal(transition.direction, "off-to-on");
  assert.equal(transition.targetEnabled, true);
  assert.deepEqual(transition.targetContract, {
    extension: { id: "explicit-ports", enabled: true },
    portsDirectory: `${orders}/application/ports`,
  });
  assert.ok(Array.isArray(transition.boundaryChanges));
  assert.ok(Array.isArray(transition.policyChanges));
  assert.ok(Array.isArray(transition.policyControls));
  assert.equal(transition.observation.afterBasis, "same-observation-no-automatic-operation");
  assert.ok(Array.isArray(transition.preservedFiles));
  assertSameSnapshot(beforePreview, snapshotFiles(new Set([planPath])), "configure-ports preview");

  const runtimeProbe = run(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import { createOrdersComposition } from ${JSON.stringify(`./${compositionPath}`)};
    const orders = createOrdersComposition();
    assert.deepEqual(await orders.loadOrder("order-7"), { id: "order-7", total: 42 });
  `], consumer);
  assert.equal(runtimeProbe, "", "the injected operation must run with an in-memory adapter");

  // Model the accepted configuration directly to exercise the analyzer in this
  // M2 consumer. The request above stays preview-only; execution belongs to M3.
  saveConfig((config) => {
    config.architecture.features.orders.extensions["explicit-ports"] = true;
  });
  const enabledConfig = JSON.parse(fs.readFileSync(path.join(consumer, ".repoatlas/config.yaml"), "utf8"));
  assert.equal(enabledConfig.architecture.extensions["explicit-ports"], false,
    "feature opt-in must not enable the repository-wide default");
  assert.equal(enabledConfig.architecture.features.orders.extensions["explicit-ports"], true);
  assert.equal(enabledConfig.architecture.features.billing.extensions["explicit-ports"], false);

  let result = lint(1);
  assert.deepEqual(diagnosticsFor(result, badTypePath).map(({ ruleId }) => ruleId), [rule],
    "infrastructure type imports from application use cases must violate the enabled explicit-port boundary");
  assertExecution(result, badTypePath, "observed");
  assert.deepEqual(diagnosticsFor(result, validAdapterPath), [],
    "infrastructure may import a type from the owning feature application/ports directory");
  assert.deepEqual(diagnosticsFor(result, useCasePath), [],
    "the policy must not require an interface, an adapter, or runtime implementation proof");
  assert.deepEqual(diagnosticsFor(result, reverseOrdersPath).map(({ ruleId }) => ruleId), ["BOUNDARY-004"],
    "application-to-infrastructure imports keep the existing BOUNDARY-004 result, without BOUNDARY-039");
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
    "BOUNDARY-004", "BOUNDARY-005", "BOUNDARY-008", "BOUNDARY-013", "API-001",
    "BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-037", "BOUNDARY-038",
  ]);
  const enabledLegacyResults = result.diagnostics.filter(({ ruleId }) => legacyRules.has(ruleId))
    .map(({ ruleId, location, severity, message }) => ({ ruleId, file: location?.file, severity, message }));

  // The same type dependency becomes permitted when the target feature opts out.
  saveConfig((config) => {
    config.architecture.features.orders.extensions["explicit-ports"] = false;
  });
  result = lint(1);
  assert.deepEqual(diagnosticsFor(result, badTypePath), [], "the explicit-port diagnostic must disappear when disabled");
  assert.deepEqual(diagnosticsFor(result, offTypePath), []);
  assertOneRule(result, reactPath, "BOUNDARY-035");
  assertOneRule(result, axiosPath, "BOUNDARY-036");
  const disabledLegacyResults = result.diagnostics.filter(({ ruleId }) => legacyRules.has(ruleId))
    .map(({ ruleId, location, severity, message }) => ({ ruleId, file: location?.file, severity, message }));
  assert.deepEqual(disabledLegacyResults, enabledLegacyResults,
    "existing BOUNDARY-004/005/008/013, API-001, and BOUNDARY-035–038 results must not change with this extension");

  // Enable again to exercise the full consumer-facing controls and inspection.
  saveConfig((config) => {
    config.architecture.features.orders.extensions["explicit-ports"] = true;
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
    config.rules[rule] = {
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
    config.rules[rule].severity = "error";
    config.rules[rule].exceptions = [badTypePath];
  });
  result = lint(1);
  assert.deepEqual(diagnosticsFor(result, badTypePath), [], "the configured path exception must suppress BOUNDARY-039");
  saveConfig((config) => {
    config.rules[rule].enabled = false;
    config.rules[rule].exceptions = [];
  });
  result = lint(1);
  assert.deepEqual(diagnosticsFor(result, badTypePath), [], "disabled BOUNDARY-039 must not report diagnostics");

  passed = true;
  console.log("Installed explicit-ports consumer acceptance passed.");
} finally {
  if (process.env.REPOATLAS_ACCEPTANCE_KEEP === "1" || !passed) console.log(`Consumer and evidence retained at ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
