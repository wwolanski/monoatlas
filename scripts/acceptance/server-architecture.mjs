import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { repositoryModelConfig } from "./fixtures/repository-model.mjs";
import { packageArchive } from "./package-archive.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const analyzerRequire = createRequire(path.join(repository, "packages/analyzer/package.json"));
const { authorRepositoryConfiguration, readRepositoryConfiguration, getDisabledHttpRuntimeOptions } = analyzerRequire("@monoatlas/analyzer/architecture");
const { parse: parseYaml, stringify: stringifyYaml } = analyzerRequire("yaml");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-server-architecture-"));
const startedAt = Date.now();
const consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const appRoot = "apps/api";
const orders = `${appRoot}/src/modules/orders`;
const billing = `${appRoot}/src/modules/billing`;
const payments = `${appRoot}/src/modules/payments`;
const rules = new Set([
  "BOUNDARY-004", "BOUNDARY-007", "BOUNDARY-008", "BOUNDARY-012", "BOUNDARY-036", "BOUNDARY-039",
  "BOUNDARY-040", "BOUNDARY-041", "BOUNDARY-042", "BOUNDARY-047", "BOUNDARY-048",
  "BOUNDARY-049", "BOUNDARY-050", "BOUNDARY-051", "BOUNDARY-052", "BOUNDARY-053",
  "BOUNDARY-054", "BOUNDARY-055", "BOUNDARY-056", "BOUNDARY-057", "BOUNDARY-058", "HTTP-009", "API-006", "DEPS-005",
  "BOUNDARY-059", "STRUCTURE-009", "STRUCTURE-010",
  "TEST-001", "TYPE-001", "TYPE-003", "TYPE-004",
]);
let cli = path.join(repository, "packages/cli/bin/matlas.js");
let passed = false;
const scenarioIds = [
  "server-boundary-positives", "server-port-adapter-observation", "server-module-boundaries",
  "server-cross-module-public-export-allowlist", "server-api-006-control", "server-extension-off", "server-inspect-options-read-only",
  "server-optional-catch-binding", "server-test-ownership-and-controls", "http-use-requires-explicit-declaration",
];
const assertions = [];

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

function write(relative, contents) {
  const target = path.join(consumer, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return relative;
}

function command(args, status = 0) {
  return JSON.parse(run(process.execPath, [cli, ...args, "--format", "json", "--full"], consumer, status));
}

function saveConfig(mutator) {
  const target = path.join(consumer, ".monoatlas/config.yaml");
  const config = readRepositoryConfiguration(parseYaml(fs.readFileSync(target, "utf8")));
  mutator(config);
  fs.writeFileSync(target, stringifyYaml(authorRepositoryConfiguration(config)));
  return config;
}

function snapshot() {
  const files = new Map();
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if ([".git", "node_modules"].includes(entry.name)) continue;
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(target);
      else files.set(path.relative(consumer, target), crypto.createHash("sha256").update(fs.readFileSync(target)).digest("hex"));
    }
  };
  visit(consumer);
  return files;
}

function assertSameSnapshot(before, after, label) {
  assert.deepEqual([...after.keys()].sort(), [...before.keys()].sort(), `${label} must not create or remove files`);
  for (const [file, contents] of before) assert.equal(after.get(file), contents, `${label} must preserve ${file}`);
}

function diagnosticsAt(result, file) {
  return result.diagnostics.filter(({ location }) => location?.file === file);
}

function oneRule(result, file, rule) {
  const actual = diagnosticsAt(result, file);
  assert.ok(actual.length > 0, `expected ${rule} at ${file}`);
  assert.deepEqual([...new Set(actual.map(({ ruleId }) => ruleId))], [rule],
    `expected only ${rule} at ${file}, got ${JSON.stringify(actual)}`);
  return actual[0];
}

function includesRules(result, file, expected) {
  const actual = diagnosticsAt(result, file).map(({ ruleId }) => ruleId).sort();
  assert.deepEqual(actual, [...expected].sort(), `expected ${expected.join(" + ")} at ${file}, got ${JSON.stringify(actual)}`);
}

try {
  fs.mkdirSync(consumer);
  fs.writeFileSync(path.join(consumer, "package.json"), JSON.stringify({
    name: "monoatlas-server-architecture-consumer", private: true, type: "module",
    workspaces: ["apps/*"],
  }));
  write(`${appRoot}/package.json`, JSON.stringify({ name: "@example/api", private: true, type: "module" }));

  const tarballs = ["analyzer", "cli"].map(name => packageArchive(name, scratch).filename);
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs]);
  cli = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
  assert.ok(fs.existsSync(cli), "acceptance must use the installed CLI package");

  const consumerRequire = createRequire(path.join(consumer, "package.json"));
  const architectureEntry = consumerRequire.resolve("@monoatlas/analyzer/architecture");
  assert.equal(architectureEntry, path.join(consumer, "node_modules/@monoatlas/analyzer/dist/public/architecture.js"));
  const { createServerArchitecture } = await import(pathToFileURL(architectureEntry).href);
  const architecture = createServerArchitecture({ units: ["orders", "billing", "payments"], modules: {
    orders: { portsAndAdapters: true },
    payments: { portsAndAdapters: true, portsAndAdaptersLayout: "directional" },
  } });
  write(".gitignore", "!**/application/ports/out/\n!**/infrastructure/adapters/out/\n");
  const config = repositoryModelConfig({
    apps: [],
    servers: [{ id: "api", workspaceId: "api", root: appRoot, units: ["orders", "billing", "payments"] }],
    packages: [],
    unmanaged: [],
  });
  config.applications.api.architecture = architecture;
  config.tooling.rules["TEST-001"] = true;
  for (const name of ["eslint", "typecheck", "knip"]) config.tooling.tools[name].enabled = false;
  config.tooling.typescript.projects = [`${appRoot}/tsconfig.json`];
  config.tooling.typescript.projects.push(`${appRoot}/tsconfig.public-contract.json`);
  config.tooling.typescript.lintProject = null;
  config.tooling.tools.typecheck.projects = [];
  for (const ruleId of ["TYPE-001", "TYPE-003", "TYPE-004"]) config.tooling.rules[ruleId] = false;
  config.tooling.rules["DEPS-003"] = false;
  fs.mkdirSync(path.join(consumer, ".monoatlas"), { recursive: true });
  fs.writeFileSync(path.join(consumer, ".monoatlas/config.yaml"), stringifyYaml(authorRepositoryConfiguration(config)));
  write(`${appRoot}/tsconfig.json`, JSON.stringify({ compilerOptions: { rootDir: "./src", outDir: "./dist", verbatimModuleSyntax: true }, include: ["src/**/*.ts"] }));
  write(`${appRoot}/tsconfig.public-contract.json`, JSON.stringify({
    extends: "./tsconfig.json", include: ["src/**/*.ts"],
  }));

  const cleanDomain = write(`${orders}/domain/order-value.ts`, `export function orderTotal(lines: readonly number[]): number { return lines.reduce((sum, value) => sum + value, 0); }\n`);
  const orderPort = write(`${orders}/application/ports/order-port.ts`, `
    export interface OrderPort { load(id: string): Promise<Order> }
    export interface AuditPort { record(message: string): void }
    export interface Order { id: string; total: number }
  `);
  const useCase = write(`${orders}/application/place-order.ts`, `
    import type { OrderPort } from "./ports/order-port.ts";
    export async function placeOrder(port: OrderPort, id: string) { return port.load(id); }
  `);
  const memoryAdapter = write(`${orders}/infrastructure/adapters/memory-orders-adapter.ts`, `
    import type { AuditPort, OrderPort } from "../../application/ports/order-port.ts";
    const orders = new Map<string, { id: string; total: number }>();
    export const createMemoryOrderAdapter: () => OrderPort & AuditPort = () => ({
      load: async (id) => orders.get(id)!, record: () => {},
    });
  `);
  const composition = write(`${orders}/composition/orders.ts`, `
    import { placeOrder } from "../application/place-order.ts";
    import { createMemoryOrderAdapter } from "../infrastructure/adapters/memory-orders-adapter.ts";
    export function runOrders(id: string) { return placeOrder(createMemoryOrderAdapter(), id); }
  `);
  const presentation = write(`${orders}/presentation/order-routes.ts`, `
    import { placeOrder } from "../application/place-order.ts";
    export async function getOrder(port: Parameters<typeof placeOrder>[0], id: string) {
      try { return await placeOrder(port, id); }
      catch { return placeOrder(port, id); }
    }
  `);
  const orderIndex = write(`${orders}/index.ts`, `
    export { runOrders } from "./composition/orders.ts";
    export { placeOrder } from "./application/place-order.ts";
    export interface PublicOrderRequest { orderId: string; }
    export default function createOrderFacade(): void {}
    export type { PublicTypesRequest } from "./public.types.ts";
    export { default as registerHttp } from "./register-http.ts";
  `);
  const orderHttpEntry = write(`${orders}/register-http.ts`, `export default async function registerOrders(): Promise<void> {}\n`);
  const serverFactory = write(`${appRoot}/src/app/assembly/build-app.ts`, `
    import type { FastifyInstance } from "fastify";
    import registerOrders from "../../modules/orders/register-http.ts";
    export async function buildApp(app: FastifyInstance): Promise<FastifyInstance> {
      await app.register(registerOrders);
      return app;
    }
  `);
  write(`${orders}/application/index.ts`, `export { placeOrder } from "./place-order.ts";\n`);
  const dedicatedPublicTypes = write(`${orders}/public.types.ts`, `export interface PublicTypesRequest { traceId: string; }\n`);
  write(`${billing}/application/charge-order.ts`, `export function chargeOrder(orderId: string): string { return orderId; }\n`);
  write(`${billing}/index.ts`, `
    export { chargeOrder } from "./application/charge-order.ts";
    export function runBilling(): string { return "ok"; }
  `);
  write(`${payments}/index.ts`, `export interface PaymentRequest { orderId: string }\n`);
  const paymentPort = write(`${payments}/application/ports/out/payment-port.ts`, `export interface PaymentPort { charge(orderId: string): Promise<void> }\n`);
  const paymentAdapter = write(`${payments}/infrastructure/adapters/out/payment-adapter.ts`, `
    import type { PaymentPort } from "../../../application/ports/out/payment-port.ts";
    export const createPaymentAdapter = (): PaymentPort => ({ charge: async () => {} });
  `);
  const wrongDirectionAdapter = write(`${payments}/infrastructure/adapters/in/legacy-payment-adapter.ts`, `
    import type { PaymentPort } from "../../../application/ports/out/payment-port.ts";
    export type WrongDirection = PaymentPort;
  `);

  const wronglyNamedPort = write(`${payments}/application/ports/out/payment-contract.ts`, `export type Contract = () => void;\n`);
  const wronglyNamedAdapter = write(`${payments}/infrastructure/adapters/out/payment-handler.ts`, `export type Result = { ready: true };\n`);

  const domainFastify = write(`${orders}/domain/fastify.ts`, `import type { FastifyRequest } from "fastify"; export type Request = FastifyRequest;\n`);
  const applicationFastify = write(`${orders}/application/fastify.ts`, `import type { FastifyRequest } from "fastify"; export type Request = FastifyRequest;\n`);
  const infraFastify = write(`${orders}/infrastructure/fastify-plugin.ts`, `import type { FastifyInstance } from "fastify"; export function configure(server: FastifyInstance): void { void server; }\n`);
  write(`${orders}/infrastructure/adapters/postgres-adapter.ts`, `export class PostgresOrderAdapter { async load(id: string) { return { id, total: 1 }; } }\n`);
  const presentationAdapter = write(`${orders}/presentation/direct-db.ts`, `import { PostgresOrderAdapter } from "../infrastructure/adapters/postgres-adapter.ts"; export const adapter = PostgresOrderAdapter;\n`);
  const infrastructurePresentation = write(`${orders}/infrastructure/presentation-import.ts`, `import { getOrder } from "../presentation/order-routes.ts"; export const handler = getOrder;\n`);
  const domainEnvironment = write(`${orders}/domain/environment.ts`, `export const region = process.env.REGION;\n`);
  const applicationEnvironment = write(`${orders}/application/environment.ts`, `export const region = process.env.REGION;\n`);
  const applicationImplementation = write(`${orders}/application/internal/order-logic.ts`, `export function calculate(): number { return 1; }\n`);
  const portImportsApplication = write(`${orders}/application/ports/leaky-port.ts`, `import { calculate } from "../internal/order-logic.ts"; export interface LeakyPort { value(): number } export const value = calculate;\n`);
  const infrastructureImportsApplication = write(`${orders}/infrastructure/adapters/leaky-adapter.ts`, `import { placeOrder } from "../../application/place-order.ts"; export const useCase = placeOrder;\n`);
  const technicalHelper = write(`${orders}/infrastructure/storage/database-helper.ts`, `import { placeOrder } from "../../application/place-order.ts"; export const useCase = placeOrder;\n`);
  const sharedImportsModule = write(`${appRoot}/src/shared/order-helper.ts`, `import { runOrders } from "../modules/orders/index.ts"; export const useCase = runOrders;\n`);
  const assemblyImportsModule = write(`${appRoot}/src/app/assembly/register.ts`, `import registerOrders from "../../modules/orders/register-http.ts"; import { placeOrder, runOrders } from "../../modules/orders/index.ts"; export const register = runOrders; void placeOrder; registerOrders();\n`);
  const moduleImportsApp = write(`${orders}/application/app-import.ts`, `import { register } from "../../../app/assembly/register.ts"; export const bootstrap = register;\n`);
  const domainImportsPresentation = write(`${orders}/domain/presentation-import.ts`, `import { getOrder } from "../presentation/order-routes.ts"; export const handler = getOrder;\n`);
  const applicationImportsPresentation = write(`${orders}/application/presentation-import.ts`, `import { getOrder } from "../presentation/order-routes.ts"; export const handler = getOrder;\n`);
  const applicationImportsAdapter = write(`${orders}/application/adapter-import.ts`, `import { createMemoryOrderAdapter } from "../infrastructure/adapters/memory-orders-adapter.ts"; export const adapter = createMemoryOrderAdapter;\n`);
  const adapterImportsAssembly = write(`${orders}/infrastructure/adapters/wrong-module-entry-adapter.ts`, `import type { runBilling } from "../../../billing/index.ts"; export type BillingAssembly = typeof runBilling;\n`);
  const crossModulePrivate = write(`${billing}/application/private-order-import.ts`, `import { placeOrder } from "../../orders/application/place-order.ts"; export const imported = placeOrder;\n`);
  const crossModulePrivateType = write(`${billing}/application/private-order-type.ts`, `import type { PostgresOrderAdapter } from "../../orders/infrastructure/adapters/postgres-adapter.ts"; export type ImportedAdapter = PostgresOrderAdapter;\n`);
  const crossModuleAdapter = write(`${billing}/application/private-adapter.ts`, `import { PostgresOrderAdapter } from "../../orders/infrastructure/adapters/postgres-adapter.ts"; export const adapter = PostgresOrderAdapter;\n`);
  const crossModuleFacade = write(`${billing}/infrastructure/adapters/public-order-import-adapter.ts`, `import { placeOrder as place } from "../../../orders/index.ts"; export const charge = place;\n`);
  const crossModuleType = write(`${billing}/infrastructure/adapters/public-order-type-adapter.ts`, `import type { PublicOrderRequest as OrderRequest } from "../../../orders/index.ts"; export type Request = OrderRequest;\n`);
  const crossModuleInlineType = write(`${billing}/infrastructure/adapters/private-order-inline-type-adapter.ts`, `import { type PublicOrderRequest } from "../../../orders/index.ts"; export type Request = PublicOrderRequest;\n`);
  const crossModuleWiringExport = write(`${billing}/infrastructure/adapters/private-order-wiring-adapter.ts`, `import { runOrders } from "../../../orders/index.ts"; export const wiring = runOrders;\n`);
  const crossModuleDefaultExport = write(`${billing}/infrastructure/adapters/private-order-default-adapter.ts`, `import registerOrders from "../../../orders/index.ts"; export const wiring = registerOrders;\n`);
  const crossModuleNamespace = write(`${billing}/infrastructure/adapters/private-order-namespace-adapter.ts`, `import * as orders from "../../../orders/index.ts"; export const operation = orders.placeOrder;\n`);
  const crossModuleWildcard = write(`${billing}/infrastructure/adapters/private-order-wildcard-adapter.ts`, `export * from "../../../orders/index.ts";\n`);
  const crossModuleDynamic = write(`${billing}/infrastructure/adapters/private-order-dynamic-adapter.ts`, `void import("../../../orders/index.ts");\n`);
  const crossModuleRegularSource = write(`${billing}/application/cross-order-import.ts`, `import { placeOrder } from "../../orders/index.ts"; export const operation = placeOrder;\n`);
  const moduleImportsHttpEntry = write(`${billing}/infrastructure/adapters/import-http-registration-adapter.ts`, `import registerOrders from "../../../orders/register-http.ts"; export const register = registerOrders;\n`);
  const publicHttpReexport = write(`${billing}/application/public-http-reexport.ts`, `export { default as registerOrders } from "../../orders/register-http.ts";\n`);
  const crossModuleLegacyDeepImport = write(`${billing}/infrastructure/adapters/legacy-order-import-adapter.ts`, `import { placeOrder } from "../../../orders/application/index.ts"; export const operation = placeOrder;\n`);
  const probeAdapter = write(`${orders}/infrastructure/adapters/probe-adapter.ts`,
    "export async function readProbe(): Promise<boolean> { return true; }\n");
  const missingPortAdapter = write(`${orders}/infrastructure/adapters/untyped-adapter.ts`, `export function createUntypedAdapter() { return { load() { return null; } }; }\n`);
  write(`${orders}/infrastructure/adapters/dynamic-adapter.ts`, `
    import type { OrderPort } from "../../application/ports/order-port.ts";
    export class DynamicOrderAdapter implements OrderPort { async load(id: string) { return { id, total: 0 }; } }
    const wrap = <T>(value: T): T => value;
    export const createWrappedOrderAdapter = wrap({ load: async (id: string) => ({ id, total: 0 }) });
  `);
  write("node_modules/fastify/package.json", JSON.stringify({ name: "fastify", version: "0.0.0-acceptance", types: "index.d.ts" }));
  write("node_modules/fastify/index.d.ts", `export interface FastifyRequest { url: string } export interface FastifyInstance { get(path: string, handler: () => void): void }\n`);

  const ownModuleTest = write(`${appRoot}/tests/orders/adapter.test.ts`, `
    import { createMemoryOrderAdapter } from "../../src/modules/orders/infrastructure/adapters/memory-orders-adapter.ts";
    void createMemoryOrderAdapter;
  `);
  const customMirroredTest = write(`${appRoot}/tests/unit/orders/adapter.test.ts`, `
    import { createMemoryOrderAdapter } from "../../../src/modules/orders/infrastructure/adapters/memory-orders-adapter.ts";
    void createMemoryOrderAdapter;
  `);
  const foreignModuleTest = write(`${appRoot}/tests/billing/orders-adapter.test.ts`, `
    import { createMemoryOrderAdapter } from "../../src/modules/orders/infrastructure/adapters/memory-orders-adapter.ts";
    void createMemoryOrderAdapter;
  `);
  const rootTest = write(`${appRoot}/tests/orders-adapter.test.ts`, `
    import { createMemoryOrderAdapter } from "../src/modules/orders/infrastructure/adapters/memory-orders-adapter.ts";
    void createMemoryOrderAdapter;
  `);
  const externalTest = write(`${appRoot}/tests/e2e/orders-adapter.test.ts`, `
    import { createMemoryOrderAdapter } from "../../src/modules/orders/infrastructure/adapters/memory-orders-adapter.ts";
    void createMemoryOrderAdapter;
  `);
  config.tooling.testing.roots = [
    ...config.tooling.testing.roots.filter(({ path: root }) => root !== `${appRoot}/tests/unit`),
    { path: `${appRoot}/tests/unit`, ownership: "mirrored" },
  ];
  fs.writeFileSync(path.join(consumer, ".monoatlas/config.yaml"), stringifyYaml(authorRepositoryConfiguration(config)));

  const result = command(["repo"], 1);
  assert.deepEqual(result.errors, [], "server analysis must complete without tool errors");
  assert.deepEqual(result.diagnostics.filter(({ ruleId }) => !rules.has(ruleId)).map(({ ruleId, location, evidence }) => ({
    ruleId, path: location.file, owner: evidence?.owner?.unitId,
  })), [{ ruleId: "API-028", path: wronglyNamedPort, owner: "payments" }], "only the intentionally unused payments port adds a realization finding");
  includesRules(result, serverFactory, ["HTTP-009"]);
  assertions.push("recognized-module-http-use-requires-explicit-fastify-declaration");
  assert.deepEqual(diagnosticsAt(result, ownModuleTest), [], "a module-owned test may inspect its own adapter");
  assert.deepEqual(diagnosticsAt(result, customMirroredTest), [], "a configured mirrored test root maps its module directory to ownership");
  includesRules(result, foreignModuleTest, ["TEST-001", "BOUNDARY-008", "BOUNDARY-042"]);
  for (const file of [rootTest, externalTest]) {
    includesRules(result, file, ["BOUNDARY-007", "BOUNDARY-008", "BOUNDARY-042"]);
  }
  assertions.push("module-owned-tests-pass-foreign-tests-report-TEST-001-and-external-tests-use-BOUNDARY-007");

  const configuredExternalPatterns = [...config.tooling.testing.externalPatterns];
  saveConfig((value) => {
    value.tooling.testing.externalPatterns = [...configuredExternalPatterns, `**/tests/unit/orders/**`];
  });
  const externalPrecedence = command(["repo"], 1);
  includesRules(externalPrecedence, customMirroredTest, ["BOUNDARY-007", "BOUNDARY-008", "BOUNDARY-042"]);
  saveConfig((value) => { value.tooling.testing.externalPatterns = configuredExternalPatterns; });

  saveConfig((value) => { value.tooling.rules["TEST-001"] = false; });
  const testRuleDisabled = command(["repo"], 1);
  includesRules(testRuleDisabled, foreignModuleTest, ["BOUNDARY-008", "BOUNDARY-042"]);
  for (const file of [rootTest, externalTest]) {
    includesRules(testRuleDisabled, file, ["BOUNDARY-007", "BOUNDARY-008", "BOUNDARY-042"]);
  }
  saveConfig((value) => {
    value.tooling.rules["TEST-001"] = {
      enabled: true, severity: "error", options: {}, exceptions: [foreignModuleTest],
    };
  });
  const testRuleExcepted = command(["repo"], 1);
  includesRules(testRuleExcepted, foreignModuleTest, ["BOUNDARY-008", "BOUNDARY-042"]);
  for (const file of [rootTest, externalTest]) {
    includesRules(testRuleExcepted, file, ["BOUNDARY-007", "BOUNDARY-008", "BOUNDARY-042"]);
  }
  saveConfig((value) => { value.tooling.rules["TEST-001"] = true; });
  assertions.push("test-ownership-external-precedence-and-rule-control-exception-are-independent");

  assert.deepEqual(diagnosticsAt(result, cleanDomain), [], "a pure server domain must pass");
  assert.deepEqual(diagnosticsAt(result, orderPort), [], "declared local ports must pass");
  assert.deepEqual(diagnosticsAt(result, useCase), [], "an injected port use case must pass");
  assert.deepEqual(diagnosticsAt(result, memoryAdapter), [], "a typed memory adapter must pass");
  assert.deepEqual(diagnosticsAt(result, composition), [], "composition may connect use case and adapters");
  assert.deepEqual(diagnosticsAt(result, presentation), [], "presentation may call the application entry");
  assertions.push("pure-domain-port-use-memory-adapter-composition-presentation-pass");

  const { analyzeRepository } = await import(pathToFileURL(consumerRequire.resolve("@monoatlas/analyzer")).href);
  const analysis = await analyzeRepository({ root: consumer, command: "repo" });
  const graph = analysis.server.portsAndAdapters;
  assert.equal(graph.status, "unknown",
    "the graph must preserve uncertainty for the included unsupported class and generic wrapper fixtures");
  const port = graph.symbols.find((symbol) => symbol.name === "OrderPort");
  const use = graph.symbols.find((symbol) => symbol.name === "placeOrder");
  const adapter = graph.symbols.find((symbol) => symbol.name === "createMemoryOrderAdapter");
  assert.ok(port && use && adapter, "server observation should include the port, use case, and adapter");
  assert.equal(graph.relations.filter((relation) => relation.kind === "binding" && relation.target === use.id).length, 2,
    "presentation calls in both try and catch without a binding must resolve to the application entry");
  assertions.push("optional-catch-binding-preserves-application-call-relations-without-provider-errors");
  assert.equal(port.owner, `server:${encodeURIComponent(JSON.stringify(["api", "orders", "api"]))}`,
    "server symbols must be qualified by application, module, and workspace identity");
  assert.deepEqual(port.repositoryOwner, { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api" });
  assert.ok(graph.boundaries.every((boundary) => boundary.repositoryOwner?.applicationId === "api"),
    "observed server boundaries must retain their repository owner identity");
  for (const kind of ["declaration", "use", "implementation", "composition", "binding"]) {
    assert.ok(graph.relations.some((relation) => relation.kind === kind), `expected observed ${kind} relation`);
  }
  assert.equal(graph.adapterPoints.find((point) => point.name === "createMemoryOrderAdapter")?.ports.length, 2,
    "one adapter may implement multiple explicitly declared ports");
  const directionalPort = graph.symbols.find((symbol) => symbol.name === "PaymentPort");
  const directionalAdapter = graph.symbols.find((symbol) => symbol.name === "createPaymentAdapter");
  assert.ok(directionalPort && directionalAdapter, "directional module boundaries must participate in server observation alongside flat modules");
  assert.ok(directionalPort.repositoryOwner?.unitId === "payments" && directionalAdapter.repositoryOwner?.unitId === "payments",
    "directional symbols must retain their mixed-module owner identity");
  assertions.push("owner-qualified-relations-and-multiple-ports-observed");

  const violations = command(["repo"], 1);
  assert.deepEqual(violations.errors, []);
  for (const [file, rule] of [
    [domainFastify, "BOUNDARY-012"],
    [applicationFastify, "BOUNDARY-036"],
    [infrastructurePresentation, "BOUNDARY-048"],
    [domainEnvironment, "BOUNDARY-049"],
    [applicationEnvironment, "BOUNDARY-050"],
    [moduleImportsApp, "BOUNDARY-053"],
    [domainImportsPresentation, "BOUNDARY-054"],
    [applicationImportsPresentation, "BOUNDARY-055"],
    [infrastructureImportsApplication, "BOUNDARY-039"],
    [infraFastify, "BOUNDARY-056"],
    [crossModulePrivate, "BOUNDARY-007"],
    [portImportsApplication, "BOUNDARY-040"],
  ]) oneRule(violations, file, rule);
  oneRule(violations, sharedImportsModule, "BOUNDARY-052");
  includesRules(violations, presentationAdapter, ["BOUNDARY-042", "BOUNDARY-047"]);
  includesRules(violations, technicalHelper, ["BOUNDARY-039", "BOUNDARY-041"]);
  assert.deepEqual(diagnosticsAt(violations, adapterImportsAssembly).map(({ ruleId }) => ruleId), []);
  oneRule(violations, wrongDirectionAdapter, "BOUNDARY-059");
  // The intentionally unconsumed payment port independently violates the
  // active use obligation as well as the filename requirement.
  includesRules(violations, wronglyNamedPort, ["STRUCTURE-009", "API-028"]);
  oneRule(violations, wronglyNamedAdapter, "STRUCTURE-010");
  assert.deepEqual(diagnosticsAt(violations, paymentPort), []);
  assert.deepEqual(diagnosticsAt(violations, paymentAdapter), []);
  includesRules(violations, applicationImportsAdapter, ["BOUNDARY-004", "BOUNDARY-042"]);
  includesRules(violations, crossModuleAdapter, ["BOUNDARY-007", "BOUNDARY-008", "BOUNDARY-042"]);
  includesRules(violations, crossModulePrivateType, ["BOUNDARY-007", "BOUNDARY-008", "BOUNDARY-042"]);
  assert.ok(!diagnosticsAt(violations, crossModulePrivateType).some(({ ruleId }) => ruleId === "DEPS-005"),
    "type-only imports must not create runtime module cycles");
  assert.deepEqual(diagnosticsAt(violations, crossModuleFacade).map(({ ruleId }) => ruleId), [],
    "a module adapter may use a named export from its sibling's public index.ts");
  assert.deepEqual(diagnosticsAt(violations, crossModuleType).map(({ ruleId }) => ruleId), [],
    "a module adapter may use a type from its sibling's public index.ts");
  for (const file of [crossModuleWiringExport, crossModuleDefaultExport, crossModuleNamespace, crossModuleWildcard, crossModuleDynamic, crossModuleInlineType]) {
    assert.deepEqual(diagnosticsAt(violations, file).map(({ ruleId }) => ruleId), [],
      "all public API imports use the same module-root index.ts contract");
  }
  oneRule(violations, moduleImportsHttpEntry, "BOUNDARY-051");
  oneRule(violations, publicHttpReexport, "BOUNDARY-051");
  includesRules(violations, orderIndex, ["BOUNDARY-051", "BOUNDARY-057"]);
  assert.ok(!diagnosticsAt(violations, crossModuleRegularSource).some(({ ruleId }) => ruleId === "DEPS-005"),
    "a one-way runtime dependency between module facades must not be reported as a file cycle");
  oneRule(violations, crossModuleLegacyDeepImport, "BOUNDARY-007");
  assert.deepEqual(diagnosticsAt(violations, assemblyImportsModule).map(({ ruleId }) => ruleId), [],
    "application assembly may import the module's single public entry");
  assert.deepEqual(diagnosticsAt(violations, missingPortAdapter).map(({ ruleId }) => ruleId), ["API-006"]);
  oneRule(violations, probeAdapter, "API-006");
  assert.ok(command(["inspect", probeAdapter]).ruleApplications.some((entry) => entry.ruleId === "API-006"));
  const postViolations = await analyzeRepository({ root: consumer, command: "repo" });
  assert.ok(postViolations.server.portsAndAdapters.unknown.some((entry) => entry.reason === "class-adapter-unsupported"),
    "unsupported adapter classes must remain unknown rather than produce an implementation edge");
  assert.ok(postViolations.server.portsAndAdapters.unknown.some((entry) => entry.reason === "unsupported-adapter-wrapper"),
    "unsupported generic wrappers must remain unknown rather than produce an implementation edge");
  assert.ok(postViolations.server.portsAndAdapters.relations.every((relation) => relation.recognition === "recognized"),
    "only statically recognized port relations count as edges");
  assert.ok(applicationImplementation);
  assertions.push("server-layer-import-environment-and-entry-boundaries-enforced");
  assertions.push("cross-module-public-index-and-private-path-boundaries-enforced");

  saveConfig((config) => { config.tooling.rules["BOUNDARY-051"] = false; });
  const disabledPublicEntryRule = command(["repo"], 1);
  assert.deepEqual(diagnosticsAt(disabledPublicEntryRule, moduleImportsHttpEntry), [],
    "disabling BOUNDARY-051 should suppress only its HTTP registration import finding");
  oneRule(disabledPublicEntryRule, sharedImportsModule, "BOUNDARY-052");
  saveConfig((config) => {
    config.tooling.rules["BOUNDARY-051"] = { enabled: true, severity: "error", options: {}, exceptions: [moduleImportsHttpEntry] };
  });
  const exceptedPublicEntryRule = command(["repo"], 1);
  assert.deepEqual(diagnosticsAt(exceptedPublicEntryRule, moduleImportsHttpEntry), [],
    "a BOUNDARY-051 exception should suppress the selected HTTP registration import finding");
  saveConfig((config) => { config.tooling.rules["BOUNDARY-051"] = true; });
  assertions.push("single-public-entry-rule-disabled-and-exception-controls-are-independent");

  assertions.push("http-registration-import-rule-controls-are-independent");

  saveConfig((config) => {
    config.applications.api.architecture.fastify = {
      version: 1,
      registration: "explicit",
      entry: { file: "src/app/assembly/build-app.ts", export: "buildApp" },
      options: getDisabledHttpRuntimeOptions(),
      modules: { orders: "src/modules/orders/register-http.ts" },
      autoloadEntries: [],
      routes: [],
    };
  });
  const httpEntryPath = path.join(consumer, orderHttpEntry);
  const httpEntrySource = fs.readFileSync(httpEntryPath, "utf8");
  fs.unlinkSync(httpEntryPath);
  const missingHttpEntry = command(["repo"], 1);
  oneRule(missingHttpEntry, orderHttpEntry, "BOUNDARY-058");
  write(orderHttpEntry, httpEntrySource);
  saveConfig((config) => { delete config.applications.api.architecture.fastify; });
  assertions.push("declared-http-module-requires-a-register-http-entry");

  const pureOnly = snapshot();
  const inspect = command(["inspect", `${orders}/application/ports/order-port.ts`]);
  assert.equal(inspect.applicationId, "api");
  assert.equal(inspect.unitId, "orders");
  assert.equal(inspect.analysis.status, "not-run");
  assert.ok(inspect.node && inspect.context && inspect.options && inspect.ruleApplications,
    "server inspect should expose the shared node, context, options, and rule applications");
  assert.equal(inspect.options.options.scope.kind, "business-unit");
  assertSameSnapshot(pureOnly, snapshot(), "inspect");
  const options = command(["options", `${orders}/application/ports/order-port.ts`]);
  assert.equal(options.analysis.status, "not-run");
  assert.equal(options.scope.kind, "business-unit");
  assertSameSnapshot(pureOnly, snapshot(), "options");
  assertions.push("inspect-options-remain-read-only-and-analysis-not-run");

  saveConfig((config) => {
    config.tooling.rules["API-006"] = { enabled: true, severity: "error", options: {}, exceptions: [probeAdapter] };
  });
  const excepted = command(["repo"], 1);
  assert.deepEqual(diagnosticsAt(excepted, probeAdapter), []);
  oneRule(excepted, missingPortAdapter, "API-006");
  const controlsOff = saveConfig((config) => { config.tooling.rules["API-006"] = false; });
  assert.ok(controlsOff.applications.api.architecture.modules.orders.portsAndAdapters,
    "a rule control must not deactivate the server module extension");
  const controlled = command(["repo"], 1);
  assert.deepEqual(diagnosticsAt(controlled, probeAdapter), []);
  assert.deepEqual(diagnosticsAt(controlled, missingPortAdapter), [],
    "an explicit rule control must disable only the configured port declaration requirement");
  const controlledAnalysis = await analyzeRepository({ root: consumer, command: "repo" });
  assert.equal(controlledAnalysis.server.portsAndAdapters.status, "unknown",
    "disabling one rule must leave server port observation active and retain unsupported-source uncertainty");
  assertions.push("api-006-control-does-not-disable-server-observation");

  saveConfig((config) => { config.tooling.rules["BOUNDARY-059"] = false; });
  const directionControlled = command(["repo"], 1);
  assert.deepEqual(diagnosticsAt(directionControlled, wrongDirectionAdapter), [],
    "a directional rule control must disable its diagnostic without disabling server observation");
  const directionalAnalysis = await analyzeRepository({ root: consumer, command: "repo" });
  assert.ok(directionalAnalysis.server.portsAndAdapters.symbols.some((symbol) => symbol.name === "PaymentPort"),
    "the directional graph must remain observable while its direction rule is controlled off");
  assertions.push("directional-rule-control-preserves-observation");

  saveConfig((config) => {
    for (const ruleId of ["TYPE-001", "TYPE-003", "TYPE-004"]) config.tooling.rules[ruleId] = true;
  });
  const typeResult = command(["repo"], 1);
  assert.deepEqual(typeResult.errors, [], "public type analysis must complete without tool errors");
  const publicTypeDiagnostics = typeResult.diagnostics.filter(({ ruleId }) =>
    ["TYPE-001", "TYPE-003", "TYPE-004"].includes(ruleId));
  assert.ok(publicTypeDiagnostics.some(({ ruleId, location, message }) => ruleId === "TYPE-001" &&
    location.file === orderIndex && /PublicOrderRequest/.test(message)),
  `a type exported from the declared server module entry must be public: ${JSON.stringify(publicTypeDiagnostics)}`);
  assert.deepEqual(diagnosticsAt(typeResult, dedicatedPublicTypes).filter(({ ruleId }) =>
    ["TYPE-003", "TYPE-004"].includes(ruleId)), [],
  "a type reexported from the declared module entry must retain its dedicated public-type status");
  assertions.push("server-module-public-entry-type-contract-and-dedicated-reexport-classified");

  const chargePort = write(`${payments}/application/ports/in/charge-port.ts`,
    `export interface ChargeReceipt { close(): Promise<void> }
export interface ChargePort { charge(orderId: string): Promise<ChargeReceipt>; refund(orderId: string): Promise<void> }
export type CancelPort = () => Promise<void>;
export type InspectChargePort = { inspect(): Promise<boolean> };
export type ListChargesPort = { list(): Promise<string[]> };
`);
  const paymentOperation = write(`${payments}/application/charge.ts`, `import type { ChargePort } from "./ports/in/charge-port.js";
import type { PaymentPort } from "./ports/out/payment-port.js";
interface ChargeHost { readonly region: string }
interface ChargeDependencies extends ChargeHost { payment: PaymentPort }
export const buildCharge = ({ payment }: ChargeDependencies): ChargePort["charge"] => async (orderId) => {
  await payment.charge(orderId);
  return { async close() {} };
};
`);
  write(`${payments}/composition/runtime.ts`, `import type { PaymentPort } from "../application/ports/out/payment-port.js";
export function wirePayments(payment: PaymentPort): PaymentPort { return payment; }
`);
  const paymentPublicEntry = write(`${payments}/index.ts`, `export { buildCharge } from "./application/charge.js";
export { wirePayments } from "./composition/runtime.js";
`);
  const paymentSetup = write(`${payments}/composition/setup-payments.ts`, `import { buildCharge } from "../application/charge.js";
import type { PaymentPort } from "../application/ports/out/payment-port.js";
export function setupPayments(options: { payment: PaymentPort & { readonly region: string } }, host: { region: string }) {
  return buildCharge({ ...host, payment: options.payment });
}
`);
  saveConfig((config) => {
    config.tooling.rules["BOUNDARY-063"] = {
      enabled: true, severity: null, exceptions: [], options: { entries: [{ file: paymentSetup, export: "setupPayments" }] },
    };
  });
  write(`${payments}/application/reconciliation.ts`, `import type { CancelPort, InspectChargePort, ListChargesPort } from "./ports/in/charge-port.js";
export function createCancellation() {
  const cancel: CancelPort = async () => {};
  return { cancel };
}
export function createInspection() {
  return { async inspect() { return true; }, async list() { return []; } } satisfies InspectChargePort & ListChargesPort;
}
`);
  const openContracts = command(["repo"], 1);
  assert.deepEqual(diagnosticsAt(openContracts, paymentSetup).filter(({ ruleId }) => ruleId === "BOUNDARY-063"), []);
  assert.ok(openContracts.execution.records.some(({ ruleId, status, scope }) =>
    ruleId === "BOUNDARY-063" && status === "completed" && scope.coverage === "observed" && scope.paths.includes(paymentSetup)));
  const binding = command(["context", "--symbol", "setupPayments"]).portsAndAdapters.bindings
    .find(({ entries }) => entries?.includes("setupPayments"));
  assert.equal(binding?.status, "bound");
  assert.equal(binding.dependency, "payment");
  assert.ok(binding.candidates.some(({ kind, symbolId }) => kind === "forwarded" && symbolId.endsWith("#PaymentPort")));
  const missingRefund = diagnosticsAt(openContracts, chargePort).find(({ ruleId }) => ruleId === "API-011");
  assert.match(missingRefund?.message ?? "", /ChargePort\['refund'\]/);
  assert.equal(diagnosticsAt(openContracts, chargePort).filter(({ ruleId }) => ruleId === "API-011").length, 1);
  assert.equal(diagnosticsAt(openContracts, paymentPublicEntry).filter(({ ruleId }) => ruleId === "API-012").length, 1);
  assert.match(diagnosticsAt(openContracts, paymentPublicEntry).find(({ ruleId }) => ruleId === "API-012")?.message ?? "", /PaymentPort/);
  for (const [file, ruleId] of [[chargePort, "API-011"], [paymentPublicEntry, "API-012"]]) {
    const inspection = command(["inspect", file]);
    assert.ok(inspection.ruleApplications.some((application) => application.ruleId === ruleId &&
      application.target.paths.some((target) => file === target || file.startsWith(`${target}/`))));
    assert.ok(openContracts.execution.records.some((entry) => entry.ruleId === ruleId && entry.owner.unitId === "payments" &&
      entry.status === "completed" && entry.scope.paths.includes(file)));
  }
  write(paymentOperation, fs.readFileSync(path.join(consumer, paymentOperation), "utf8") +
    'export const refund = (async (_orderId: string) => {}) satisfies ChargePort["refund"];\n');
  write(paymentPublicEntry, `export { refund } from "./application/charge.js";
export { wirePayments } from "./composition/runtime.js";
`);
  const closedContracts = command(["repo"], 1);
  assert.ok(!closedContracts.diagnostics.some(({ ruleId }) => ["API-011", "API-012"].includes(ruleId)));
  assertions.push("directional-inbound-operations-and-public-signatures-are-checked");

  // S-080: extension activation and its rule controls remain independent.
  const disabled = saveConfig((config) => {
    config.applications.api.architecture = createServerArchitecture({ units: ["orders", "billing", "payments"], portsAndAdapters: false });
    config.tooling.rules["API-006"] = true;
  });
  assert.ok(disabled.tooling.rules && disabled.applications.api.architecture,
    "server controls must remain explicit in the complete config");
  const disabledGraph = await analyzeRepository({ root: consumer, command: "repo" });
  assert.equal(disabledGraph.server.portsAndAdapters.status, "not-run",
    "turning off the server ports extension must leave its observation stage inactive");
  assert.ok(rules.has("BOUNDARY-042"));
  assertions.push("server-ports-extension-off-is-not-run");

  const reportPath = process.env.MONOATLAS_SERVER_REPORT;
  if (reportPath) {
    const report = {
      schemaVersion: 1,
      consumer: "installed-cli-and-analyzer-tarballs",
      profile: "module-layered",
      scenarioIds,
      assertions,
      tarballs: tarballs.map((filename) => ({
        filename: path.basename(filename),
        sha256: crypto.createHash("sha256").update(fs.readFileSync(filename)).digest("hex"),
      })),
      versions: {
        node: process.version,
        npm: run(npm, ["--version"], consumer).trim(),
        analyzer: JSON.parse(fs.readFileSync(path.join(repository, "packages/analyzer/package.json"), "utf8")).version,
        cli: JSON.parse(fs.readFileSync(path.join(repository, "packages/cli/package.json"), "utf8")).version,
      },
      elapsedMs: Date.now() - startedAt,
    };
    fs.mkdirSync(path.dirname(path.resolve(reportPath)), { recursive: true });
    fs.writeFileSync(path.resolve(reportPath), `${JSON.stringify(report, null, 2)}\n`);
  }

  passed = true;
} finally {
  if (process.env.MONOATLAS_ACCEPTANCE_KEEP === "1" || !passed) process.stdout.write(`Consumer retained at ${scratch}\n`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}

if (passed) process.stdout.write(`Server architecture installed-consumer acceptance passed${process.env.MONOATLAS_SERVER_REPORT ? `; report: ${path.resolve(process.env.MONOATLAS_SERVER_REPORT)}` : ""}.\n`);
