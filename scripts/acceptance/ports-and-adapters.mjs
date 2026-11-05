import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const analyzerRequire = createRequire(path.join(repository, "packages/analyzer/package.json"));
const { parse: parseYaml, stringify: stringifyYaml } = analyzerRequire("yaml");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-ports-and-adapters-"));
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
  const config = parseYaml(fs.readFileSync(configPath, "utf8"));
  mutator(config);
  fs.writeFileSync(configPath, stringifyYaml(config));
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
        if (![...ignoredPaths].some((ignored) => relative === ignored || relative.startsWith(`${ignored}/`))) {
          snapshot.set(relative, fs.readFileSync(target));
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
    assert.deepEqual(after.get(relative), contents, `${label} must not modify ${relative}`);
  }
}

try {
  fs.mkdirSync(consumer);
  run("git", ["init", "--quiet"]);
  command(["seed", "--feature", "orders"]);

  // Keep two feature owners in one consumer so the feature-level switch can be
  // compared with an otherwise identical feature that remains opted out.
  const initialConfig = parseYaml(fs.readFileSync(path.join(consumer, ".repoatlas/config.yaml"), "utf8"));
  assert.equal(initialConfig.applications.client.architecture.extensions["ports-and-adapters"], false,
    "explicit ports must be disabled by default");
  assert.equal(initialConfig.applications.client.architecture.features.orders.extensions["ports-and-adapters"], false,
    "the seeded feature must inherit the disabled default");
    assert.equal(fs.existsSync(path.join(consumer, orders, "application/ports")), false,
    "the default seed must not add a ports directory while ports-and-adapters is off");
  saveConfig((config) => {
    config.applications.client.architecture.features.billing = structuredClone(config.applications.client.architecture.features.orders);
    config.applications.client.architecture.features.billing.extensions["ports-and-adapters"] = false;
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
    for (const boundary of ["application/ports", "infrastructure/adapters"]) {
      assert.ok(fs.statSync(path.join(seedRoot, orders, boundary)).isDirectory(),
        `enabled ${boundary} must be generated without an example, starters=${starters}`);
      assert.equal(fs.existsSync(path.join(seedRoot, billing, boundary)), false,
        `disabled ${boundary} must remain absent for the other owner`);
    }
    assert.deepEqual(fs.readdirSync(path.join(seedRoot, orders, "infrastructure/adapters")), [".gitkeep"],
      "the empty adapter boundary needs only a directory marker, not a fabricated implementation");
    if (!starters) assert.deepEqual(fs.readdirSync(path.join(seedRoot, orders, "application/ports")), [".gitkeep"]);
    fs.symlinkSync(path.join(consumer, "node_modules"), path.join(seedRoot, "node_modules"), "junction");
    run(npm, ["run", "build"], seedRoot);
    const checkedSeed = command(["check"], 0, seedRoot);
    assert.deepEqual(checkedSeed.errors, []);
    assert.deepEqual(checkedSeed.diagnostics, []);
  }

  for (const enabled of [false, true]) {
    const seedRoot = path.join(scratch, enabled ? "seed-ports-and-adapters-on" : "seed-ports-and-adapters-off");
    fs.mkdirSync(seedRoot);
    run("git", ["init", "--quiet"], seedRoot);
    const design = createSeedDesign({
      runtime: "react-vite",
      featureNames: ["orders"],
      architecture: { features: { orders: { extensions: { "ports-and-adapters": enabled, "backend-integration": enabled } } } },
      selection: { examples: [{ id: "injected-operation", owner: "orders" }] },
    });
    fs.writeFileSync(path.join(seedRoot, "design.json"), `${JSON.stringify(design, null, 2)}\n`);
    command(["seed", "--design", "design.json"], 0, seedRoot);
    const seedConfig = parseYaml(fs.readFileSync(path.join(seedRoot, ".repoatlas/config.yaml"), "utf8"));
    assert.equal(seedConfig.applications.client.architecture.features.orders.extensions["ports-and-adapters"], enabled,
      `generated seed config must preserve ports-and-adapters=${enabled} for the feature`);
    const generatedPorts = path.join(seedRoot, "client/src/features/orders/application/ports");
    assert.equal(fs.existsSync(generatedPorts), enabled,
      `generated seed must ${enabled ? "include" : "omit"} application/ports when explicit ports is ${enabled ? "on" : "off"}`);
    const featureRoot = path.join(seedRoot, "client/src/features/orders");
    const contract = path.join(featureRoot, enabled
      ? "application/ports/_injected-operation.types.example.ts"
      : "application/use-cases/_injected-operation.types.example.ts");
    const adapterDirectory = enabled ? "infrastructure/adapters" : "infrastructure/storage";
    for (const generatedPath of [
      contract,
      path.join(featureRoot, "application/use-cases/_injected-operation.example.ts"),
      path.join(featureRoot, adapterDirectory, "_in-memory-operation.example.ts"),
      path.join(featureRoot, "composition/_injected-operation.example.ts"),
    ]) {
      assert.ok(fs.existsSync(generatedPath), `selected seed example must generate ${path.relative(seedRoot, generatedPath)}`);
    }
    if (enabled) {
      const httpAdapterPath = path.join(featureRoot, "infrastructure/adapters/_http-operation.example.ts");
      assert.ok(fs.existsSync(httpAdapterPath), "backend integration opt-in should add the optional HTTP example adapter");
    }

    // Reuse the installed consumer dependency tree. This keeps both generated
    // seed modes on the same package versions without a second registry install.
    fs.symlinkSync(path.join(consumer, "node_modules"), path.join(seedRoot, "node_modules"), "junction");
    run(npm, ["run", "build"], seedRoot);
    const checkedSeed = command(["check"], 0, seedRoot);
    assert.deepEqual(checkedSeed.errors, [], "generated injected-operation seed must have no RepoAtlas errors");
    assert.deepEqual(checkedSeed.diagnostics, [], "generated injected-operation seed must pass installed-consumer checks");
    const { analyzeRepository } = await import(pathToFileURL(consumerRequire.resolve("@repoatlas/analyzer")).href);
    const analysis = await analyzeRepository({ root: seedRoot, command: "check" });
    const graph = analysis.portsAndAdapters;
    if (!enabled) {
      assert.equal(graph.status, "not-run", "the ports-and-adapters graph stays not-run while the extension is off");
    } else {
      assert.equal(graph.status, "observed", "installed analyzer must observe selected port and adapter files");
      const port = graph.symbols.find((symbol) => symbol.name === "OperationPort");
      const useCase = graph.symbols.find((symbol) => symbol.name === "runInjectedOperation");
      assert.ok(port, "observed graph must include the generated application port");
      assert.ok(graph.relations.some((relation) => relation.kind === "declaration" && relation.target === port.id && relation.recognition === "recognized"),
        "observed graph must recognize the application port declaration");
      for (const name of ["createInMemoryOperationAdapter", "createHttpOperationAdapter"]) {
        const adapter = graph.symbols.find((symbol) => symbol.name === name);
        assert.ok(adapter, `observed graph must include ${name}`);
        assert.ok(graph.relations.some((relation) => relation.kind === "implementation" && relation.source === adapter.id && relation.target === port.id && relation.recognition === "recognized"),
          `observed graph must recognize ${name}'s port implementation`);
        const compositionName = name === "createInMemoryOperationAdapter" ? "runInMemoryInjectedOperation" : "runHttpInjectedOperation";
        const composition = graph.symbols.find((symbol) => symbol.name === compositionName);
        assert.ok(composition, `observed graph must include ${compositionName}`);
        assert.ok(graph.relations.some((relation) => relation.kind === "composition" && relation.source === composition.id && relation.target === adapter.id && relation.recognition === "recognized"),
          `observed graph must recognize ${compositionName}'s adapter factory call`);
        assert.ok(graph.relations.some((relation) => relation.kind === "composition" && relation.source === composition.id && relation.target === useCase.id && relation.provenance.startsWith("passes-adapter:") && relation.recognition === "recognized"),
          `observed graph must recognize ${compositionName} passing its adapter to the use case`);
      }
    }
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
        ${enabled ? `
        const httpPath = path.relative(server.config.root,
          path.resolve("client/src/features/orders/infrastructure/adapters/_http-operation.example.ts")).split(path.sep).join("/");
        const { createHttpOperationAdapter } = await server.ssrLoadModule("/" + httpPath);
        const useCasePath = path.relative(server.config.root,
          path.resolve("client/src/features/orders/application/use-cases/_injected-operation.example.ts")).split(path.sep).join("/");
        const memoryPath = path.relative(server.config.root,
          path.resolve("client/src/features/orders/infrastructure/adapters/_in-memory-operation.example.ts")).split(path.sep).join("/");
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

  const useCasePath = `${orders}/application/use-cases/load-order.mjs`;
  const validPortPath = `${orders}/application/ports/order-operations.ts`;
  const validAdapterPath = `${orders}/infrastructure/adapters/orders-adapter.mts`;
  const memoryAdapterPath = `${orders}/infrastructure/adapters/orders-memory-adapter.mjs`;
  const compositionPath = `${orders}/composition/orders.mjs`;
  const badTypePath = `${orders}/infrastructure/adapters/bad-type-import.mts`;
  const portDependencyPath = `${orders}/application/ports/bad-application-dependency.mts`;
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
  write(technicalDependencyPath, `import type { OrderOperations } from "../../application/ports/order-operations.js";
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
  write(`${billing}/infrastructure/storage/billing-adapter.mjs`, `export const billingAdapter = {};
`);
  write(reverseBillingPath, `import { billingAdapter } from "../../infrastructure/storage/billing-adapter.mjs";
export const adapter = billingAdapter;
`);

  const requestPath = "configure-orders-ports.request.json";
  const planPath = "configure-orders-ports.plan.json";
  write(requestPath, `${JSON.stringify({
    kind: "configure-ports-and-adapters",
    feature: "orders",
    scope: { kind: "application", applicationId: "client" },
    extensions: { "ports-and-adapters": true },
  }, null, 2)}\n`);
  const beforePlan = snapshotFiles();
  const plan = command(["plan", requestPath, "--save", planPath]);
  assert.equal(plan.status, "requires-work");
  assert.ok(plan.tasks.length > 0, "port configuration retains semantic migration tasks");
  assert.ok(plan.operations.length > 0, "port configuration updates its declared architecture");
  assert.ok(plan.operations.every((operation) => operation.kind === "update-config"),
    "port configuration changes only the architecture declaration; it does not move or rewrite implementation files");
  assert.equal(plan.targetContract.architecture.features.orders.extensions["ports-and-adapters"], true);

  const preview = command(["apply", planPath, "--dry-run"]);
  assert.equal(preview.ok, true);
  assert.equal(preview.status, "dry-run");
  assert.equal(preview.verification.status, "not-run");
  assertSameSnapshot(beforePlan, snapshotFiles(new Set([planPath])), "configure-ports-and-adapters dry-run");

  const application = command(["apply", planPath]);
  assert.equal(application.ok, true);
  assert.equal(application.status, "requires-work");
  assert.equal(application.verification.status, "not-run");
  const appliedConfig = parseYaml(fs.readFileSync(path.join(consumer, ".repoatlas/config.yaml"), "utf8"));
  assert.equal(appliedConfig.applications.client.architecture.extensions["ports-and-adapters"], false,
    "feature opt-in must not enable the repository-wide default");
  assert.equal(appliedConfig.applications.client.architecture.features.orders.extensions["ports-and-adapters"], true);
  assert.equal(appliedConfig.applications.client.architecture.features.billing.extensions["ports-and-adapters"], false,
    "applying one feature transition must preserve its opted-out sibling");
  const afterApply = snapshotFiles(new Set([planPath, ".repoatlas/changes"]));
  assert.deepEqual([...afterApply.keys()].sort(), [...beforePlan.keys()].sort(),
    "port configuration must preserve the consumer file set");
  for (const [relative, contents] of beforePlan) {
    if (relative === ".repoatlas/config.yaml") continue;
    assert.deepEqual(afterApply.get(relative), contents, `port configuration must preserve ${relative}`);
  }
  const repeated = command(["apply", planPath]);
  assert.equal(repeated.ok, true);
  assert.equal(repeated.status, "requires-work");
  assert.equal(repeated.alreadyApplied, true);
  assert.equal(repeated.verification.status, "not-run");
  assert.deepEqual(snapshotFiles(new Set([planPath, ".repoatlas/changes"])), afterApply,
    "reapplying a port plan must preserve all consumer files");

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
    config.applications.client.architecture.features.orders.extensions["backend-integration"] = true;
    config.applications.client.architecture.features.orders.decisions["api-operations"] = "flat";
    config.applications.client.architecture.features.orders.decisions["api-contracts"] = "dto";
  });
  const enabledConfig = parseYaml(fs.readFileSync(path.join(consumer, ".repoatlas/config.yaml"), "utf8"));
  assert.equal(enabledConfig.applications.client.architecture.extensions["ports-and-adapters"], false,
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
  const beforeDisableFiles = snapshotFiles(new Set(["disable-orders-ports.plan.json", ".repoatlas/changes"]));
  const disablePreview = command(["apply", "disable-orders-ports.plan.json", "--dry-run"]);
  assert.equal(disablePreview.ok, true);
  assert.equal(disablePreview.status, "dry-run");
  assert.deepEqual(snapshotFiles(new Set(["disable-orders-ports.plan.json"])), beforeDisable);
  const disableApplication = command(["apply", "disable-orders-ports.plan.json"]);
  assert.equal(disableApplication.ok, true);
  assert.equal(disableApplication.status, "requires-work");
  assert.equal(disableApplication.verification.status, "not-run");
  const disabledConfig = parseYaml(fs.readFileSync(path.join(consumer, ".repoatlas/config.yaml"), "utf8"));
  assert.equal(disabledConfig.applications.client.architecture.features.orders.extensions["ports-and-adapters"], false);
  assert.equal(disabledConfig.applications.client.architecture.features.billing.extensions["ports-and-adapters"], false);
  const afterDisable = snapshotFiles(new Set(["disable-orders-ports.plan.json", ".repoatlas/changes"]));
  assert.deepEqual([...afterDisable.keys()].sort(), [...beforeDisableFiles.keys()].sort());
  for (const [relative, contents] of beforeDisableFiles) {
    if (relative === ".repoatlas/config.yaml") continue;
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
    config.applications.client.architecture.features.orders.extensions["ports-and-adapters"] = true;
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

  passed = true;
  console.log("Installed ports-and-adapters consumer acceptance passed.");
} finally {
  if (process.env.REPOATLAS_ACCEPTANCE_KEEP === "1" || !passed) console.log(`Consumer and evidence retained at ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
