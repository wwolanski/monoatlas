import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { packageArchive } from "./package-archive.mjs";
import { createRequire } from "node:module";
import { loadSeedConfiguration, writeSeedConfiguration } from "./fixtures/seeded-configuration.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-core-"));
const consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const xstateVersion = "5.33.4";
const ids = ["BOUNDARY-011", "BOUNDARY-012", "BOUNDARY-017", "BOUNDARY-018", "BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-037", "BOUNDARY-038"];
let cli = path.join(repository, "packages/cli/bin/matlas.js");
let configApi;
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

function command(args, status = 0) {
  return JSON.parse(run(process.execPath, [cli, ...args, "--format", "json", "--full"], consumer, status));
}

function textCommand(args, status = 0) {
  return run(process.execPath, [cli, ...args, "--format", "text"], consumer, status);
}

function lint(status = 1) {
  const result = command(["lint", "--eslint-only"], status);
  assert.deepEqual(result.errors, [], "package fixtures must not fail because an analyzer or provider failed");
  return result;
}

function portsLint(status = 1) {
  const result = command(["lint", "--checks-only", "--owner", "layered"], status);
  assert.deepEqual(result.errors, [], "package ports-and-adapters checks must not fail because an analyzer or provider failed");
  return result;
}

function diagnosticsFor(result, relativePath) {
  return result.diagnostics.filter(({ location }) => location?.file === relativePath);
}

function assertRules(result, relativePath, ...expected) {
  const diagnostics = diagnosticsFor(result, relativePath);
  assert.deepEqual(diagnostics.map(({ ruleId: actual }) => actual).sort(), expected.sort(),
    `expected only ${expected.join(", ")} at ${relativePath}; received ${JSON.stringify(diagnostics)}`);
}

function assertHasRule(result, relativePath, ruleId) {
  assert.ok(diagnosticsFor(result, relativePath).some(({ ruleId: actual }) => actual === ruleId),
    `expected ${ruleId} at ${relativePath}; received ${JSON.stringify(diagnosticsFor(result, relativePath))}`);
}

function executionFor(result, relativePath, ruleId) {
  const record = result.execution.records.find((entry) => entry.ruleId === ruleId &&
    entry.scope.paths.includes(relativePath));
  assert.ok(record, `expected per-file execution evidence for ${ruleId} at ${relativePath}`);
  assert.equal(record.status, "completed");
  assert.ok(record.scope.description.length > 0);
  return record;
}

function saveConfig(mutator) {
  const configuration = loadSeedConfiguration(configApi, consumer);
  const target = structuredClone(configuration.authored ?? configuration.parsed);
  mutator(target);
  writeSeedConfiguration(consumer, configuration, target);
  // New v4 package owners require both an index include and a distinct owner
  // fragment; the shared helper only updates mounts that already exist.
  const owners = Object.keys(target.packages).sort();
  write(".monoatlas/config/packages.yaml", owners.map((id) => `${id}: !include config/packages/${id}.yaml\n`).join("") || "{}\n");
  for (const id of owners) write(`.monoatlas/config/packages/${id}.yaml`, `${JSON.stringify(target.packages[id], null, 2)}\n`);
  return target;
}

function addWorkspacePattern(pattern) {
  const manifestPath = path.join(consumer, "package.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (Array.isArray(manifest.workspaces)) {
    manifest.workspaces = [...new Set([...manifest.workspaces, pattern])];
  } else {
    const workspaces = manifest.workspaces && typeof manifest.workspaces === "object" ? manifest.workspaces : {};
    workspaces.packages = [...new Set([...(Array.isArray(workspaces.packages) ? workspaces.packages : []), pattern])];
    manifest.workspaces = workspaces;
  }
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

function configurePackage(config, relativePath, entry) {
  const id = path.posix.basename(relativePath);
  const packageNames = {
    layered: "@example/layered",
    automatic: "@example/automatic",
    flat: "@example/flat",
    alpha: "@example/alpha",
    beta: "@example/beta",
    mapped: "@example/mapped",
  };
  config.workspaces[id] = { root: relativePath, manifest: `${relativePath}/package.json` };
  config.packages[id] = {
    workspaceId: id,
    name: packageNames[id] ?? `@acceptance/${id}`,
    capabilities: ["browser", "node"],
    architecture: {
      extensions: {
        "package-policy": entry.enabled,
        "source-lint": entry.sourceLint ?? entry.enabled,
        "public-imports": entry.enforcePublicImports,
        "ports-and-adapters": entry.portsAndAdapters,
      },
      decisions: {
        facade: null, portable: null,
        layout: entry.layout,
        layers: entry.layers,
        "ports-and-adapters-layout": entry.portsAndAdaptersLayout,
        "source-entrypoints": entry.sourceEntrypoints,
        "allowed-dependencies": entry.allowedDependencies,
        contract: null,
      },
    },
  };
  const testingOwner = {
    owner: `package:${id}`,
    sourceRoots: ["src"],
    testRoot: "tests",
    management: "unmanaged",
    reason: "Package boundary acceptance fixture only; this package fixture does not define an executable package test suite.",
  };
  const ownerIndex = config.testingSystem.owners.findIndex(({ owner }) => owner === testingOwner.owner);
  if (ownerIndex < 0) config.testingSystem.owners.push(testingOwner);
  else config.testingSystem.owners[ownerIndex] = testingOwner;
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

function packageManifest(name, exports = { ".": "./src/index.mjs" }, dependencies = {}) {
  return JSON.stringify({ name, version: "1.0.0", type: "module", exports, dependencies }, null, 2);
}

const packageEntry = (layout, overrides = {}) => ({
  enabled: true,
  layout,
  layers: {
    domain: "src/domain",
    application: "src/application",
    infrastructure: "src/infrastructure",
    ui: "src/ui",
    composition: "src/composition",
    ...overrides.layers,
  },
  sourceEntrypoints: [],
  allowedDependencies: null,
  enforcePublicImports: true,
  portsAndAdapters: false,
  portsAndAdaptersLayout: null,
  ...overrides,
});

try {
  fs.mkdirSync(consumer);
  run("git", ["init", "--quiet"]);
  run(process.execPath, [path.join(repository, "packages/cli/bin/matlas.js"), "seed", "--feature", "orders", "--format", "json"]);

  const tarballs = ["analyzer", "cli"].map(name => packageArchive(name, scratch).filename);
  const installMode = process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? "--offline" : "--prefer-offline";
  run(npm, ["install", installMode, "--no-audit", "--no-fund", "--no-save", "--no-package-lock", ...tarballs, `xstate@${xstateVersion}`]);
  cli = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
  assert.ok(fs.existsSync(cli), "acceptance must run the installed CLI tarball");
  configApi = createRequire(path.join(consumer, "package.json"))("@monoatlas/analyzer/config");
  const initialConfig = loadSeedConfiguration(configApi, consumer).parsed;
  assert.equal(initialConfig.applications.client.architecture.extensions["backend-integration"], false);
  assert.equal(initialConfig.applications.client.architecture.features.orders.extensions["backend-integration"], false);
  write("node_modules/axios/package.json", JSON.stringify({
    name: "axios", version: "0.0.0-acceptance", type: "module", main: "index.mjs", exports: { ".": "./index.mjs" },
  }));
  write("node_modules/axios/index.mjs", "export default {};\n");

  const packagePaths = {
    layered: "packages/layered",
    automatic: "packages/automatic",
    flat: "packages/flat",
    alpha: "packages/alpha",
    beta: "packages/beta",
    mapped: "packages/mapped",
  };
  addWorkspacePattern("packages/*");
  saveConfig((config) => {
    config.tooling.paths.packages = "packages";
    for (const [packagePath, entry] of [
      [packagePaths.layered, packageEntry("layered", {
          layers: {
            domain: "src/core",
            application: "src/use",
            infrastructure: "src/adapters",
            ui: "src/ui",
            composition: "src/wire",
          },
        })],
      [packagePaths.automatic, packageEntry("auto")],
      [packagePaths.flat, packageEntry("flat")],
      [packagePaths.alpha, packageEntry("flat")],
      [packagePaths.beta, packageEntry("flat")],
      [packagePaths.mapped, packageEntry("flat")],
    ]) configurePackage(config, packagePath, entry);
    config.tooling.typescript.manifest.push(`${packagePaths.layered}/src/**/*.ts`);
    config.tooling.typescript.projects.push(`${packagePaths.layered}/tsconfig.json`);
    config.tooling.tools.typecheck.projects.push(`${packagePaths.layered}/tsconfig.json`);
  });

  for (const [packagePath, layerPaths] of [
    [packagePaths.layered, ["src/core", "src/use", "src/adapters", "src/ui", "src/wire"]],
    [packagePaths.automatic, ["src/domain", "src/application", "src/infrastructure", "src/ui", "src/composition"]],
    [packagePaths.flat, ["src/domain", "src/application", "src/infrastructure", "src/ui", "src/composition"]],
    [packagePaths.alpha, ["src/domain", "src/application", "src/infrastructure", "src/ui", "src/composition"]],
    [packagePaths.beta, ["src/domain", "src/application", "src/infrastructure", "src/ui", "src/composition"]],
    [packagePaths.mapped, ["src/domain", "src/application", "src/infrastructure", "src/ui", "src/composition"]],
  ]) {
    for (const layerPath of layerPaths) fs.mkdirSync(path.join(consumer, packagePath, layerPath), { recursive: true });
  }

  // Every package is a real workspace source package, but the consumer installs
  // only MonoAtlas. Package names and exports are discovered from local manifests.
  write(`${packagePaths.layered}/package.json`, packageManifest("@example/layered", undefined, { xstate: xstateVersion }));
  write(`${packagePaths.layered}/tsconfig.json`, JSON.stringify({
    compilerOptions: { strict: true, noEmit: true, module: "NodeNext", moduleResolution: "NodeNext", types: [] },
    include: ["src/**/*.ts"],
  }, null, 2));
  write(`${packagePaths.layered}/src/index.mjs`, 'export const api = "layered";\n');
  write(`${packagePaths.layered}/src/adapters/runtime.mjs`, 'export const load = async () => ({ id: "one" });\n');
  write(`${packagePaths.layered}/src/wire/orders.mjs`, `import { load } from "../adapters/runtime.mjs";\nimport { execute } from "../use/orders.mjs";\nexport const createOrders = () => execute(load);\n`);
  write(`${packagePaths.layered}/src/use/orders.mjs`, `import { total } from "../core/order.mjs";\nexport async function execute(load) { return total(await load()); }\n`);
  write(`${packagePaths.layered}/src/core/order.mjs`, 'export const total = (order) => order.id.length;\n');
  const domainMachine = `${packagePaths.layered}/src/core/action-machine.mjs`;
  write(domainMachine, `import { createMachine, initialTransition, transition } from "xstate";
const machine = createMachine({
  initial: "ready",
  states: { ready: { on: { DASH: "dashing" } }, dashing: {} },
});
export function nextAction(event) {
  const [snapshot] = initialTransition(machine);
  const [next] = transition(machine, snapshot, { type: event });
  return next.value;
}
`);

  write(`${packagePaths.automatic}/package.json`, packageManifest("@example/automatic"));
  write(`${packagePaths.automatic}/src/index.mjs`, 'export const api = "automatic";\n');
  write(`${packagePaths.automatic}/src/domain/model.mjs`, 'export const value = 1;\n');
  write(`${packagePaths.automatic}/src/application/use.mjs`, 'import { value } from "../domain/model.mjs";\nexport const result = value;\n');
  write(`${packagePaths.automatic}/src/infrastructure/db.mjs`, 'export const db = {};\n');

  write(`${packagePaths.flat}/package.json`, packageManifest("@example/flat"));
  write(`${packagePaths.flat}/src/index.mjs`, 'export const api = "flat";\n');
  const flatGuess = `${packagePaths.flat}/src/domain/model.mjs`;
  write(flatGuess, 'import { createElement } from "react";\nexport const value = createElement("div");\n');

  write(`${packagePaths.alpha}/package.json`, packageManifest("@example/alpha"));
  write(`${packagePaths.alpha}/src/index.mjs`, 'export const alpha = true;\n');
  write(`${packagePaths.alpha}/src/use-beta.mjs`, 'import { beta } from "@example/beta";\nexport const result = beta;\n');
  write(`${packagePaths.beta}/package.json`, packageManifest("@example/beta", {
    ".": "./src/index.mjs",
    "./public": "./src/public.mjs",
  }));
  write(`${packagePaths.beta}/src/index.mjs`, 'export const beta = true;\n');
  write(`${packagePaths.beta}/src/public.mjs`, 'export const publicBeta = true;\n');
  write(`${packagePaths.beta}/src/internal.mjs`, 'export const privateBeta = true;\n');
  write(`${packagePaths.mapped}/package.json`, packageManifest("@example/mapped", { ".": "./build/public.mjs" }));
  write(`${packagePaths.mapped}/build/public.mjs`, 'export const builtPublic = true;\n');
  write(`${packagePaths.mapped}/src/implementation.mjs`, 'export const implementation = 1;\n');
  const mappedFacade = `${packagePaths.mapped}/src/public-facade.mjs`;
  write(mappedFacade, 'export { implementation } from "./implementation.mjs";\n');

  const scopedPackages = path.join(consumer, "node_modules/@example");
  fs.mkdirSync(scopedPackages, { recursive: true });
  for (const packagePath of [packagePaths.layered, packagePaths.automatic, packagePaths.flat, packagePaths.alpha, packagePaths.beta, packagePaths.mapped]) {
    const packageName = JSON.parse(fs.readFileSync(path.join(consumer, packagePath, "package.json"), "utf8")).name;
    fs.symlinkSync(path.join(consumer, packagePath), path.join(scopedPackages, packageName.slice("@example/".length)), "junction");
  }

  const publicConsumer = "client/src/features/orders/application/use-cases/package-public.mjs";
  write(publicConsumer, 'import { beta } from "@example/beta";\nimport { publicBeta } from "@example/beta/public";\nexport const values = [beta, publicBeta];\n');
  const publicRuntime = run(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import { beta } from "@example/beta";
    import { publicBeta } from "@example/beta/public";
    assert.equal(beta, true);
    assert.equal(publicBeta, true);
  `]);
  assert.equal(publicRuntime, "", "the linked workspace package must load its declared root and subpath exports by package name");
  const privateConsumer = "client/src/features/orders/application/use-cases/package-private.mjs";
  write(privateConsumer, 'import { privateBeta } from "@example/beta/src/internal.mjs";\nvoid privateBeta;\n');

  // Explicit layered paths and auto's qualified default layers enforce the same
  // core obligations, while a flat package does not acquire guessed roles.
  const customLayerViolation = `${packagePaths.layered}/src/core/ui.mjs`;
  write(customLayerViolation, 'import { createElement } from "react";\nexport const view = createElement("div");\n');
  const autoLayerViolation = `${packagePaths.automatic}/src/domain/ui.mjs`;
  write(autoLayerViolation, 'import { createElement } from "react";\nexport const view = createElement("div");\n');
  const flatResult = lint(1);
  assert.deepEqual(diagnosticsFor(flatResult, flatGuess).filter(({ ruleId }) => ids.includes(ruleId)), [],
    "flat packages must not have inferred domain/application roles from folder names");
  assertRules(flatResult, customLayerViolation, "BOUNDARY-011");
  assertRules(flatResult, autoLayerViolation, "BOUNDARY-011");
  assert.deepEqual(diagnosticsFor(flatResult, publicConsumer).filter(({ ruleId }) => ruleId === "BOUNDARY-017"), [],
    "manifest root and declared subpath exports are valid cross-package imports");

  // Package ports-and-adapters settings are package scoped. They stay inactive
  // unless the feature is enabled on a layered package, and both requested
  // ports-and-adapters layouts use the same public rule identifiers.
  // Unconsumed port declarations independently trigger TYPE-003 even with the port layout disabled.
  const packagePort = `${packagePaths.layered}/src/use/ports/order-port.ts`;
  const packageUseCase = `${packagePaths.layered}/src/use/use-cases/order.ts`;
  const packageDomainContract = `${packagePaths.layered}/src/core/order-contract.ts`;
  write(packageUseCase, "export interface PlaceOrder { id: string }\n");
  write(packageDomainContract, "export interface Order { id: string }\n");
  const portToUseCase = 'import type { PlaceOrder } from "../use-cases/order.js"; export interface OrderPort { load(input: PlaceOrder): void }\n';
  const directionalPortToUseCase = 'import type { PlaceOrder } from "../../use-cases/order.js"; export interface OrderPort { load(input: PlaceOrder): void }\n';
  const portToDomain = 'import type { Order } from "../../core/order-contract.js"; export interface OrderPort { load(input: Order): void }\n';
  write(packagePort, portToUseCase);
  saveConfig((config) => {
    delete config.packages.layered.architecture.extensions["ports-and-adapters"];
    delete config.packages.layered.architecture.decisions["ports-and-adapters-layout"];
  });
  const portsDisabled = portsLint(1);
  assert.deepEqual(diagnosticsFor(portsDisabled, packagePort).filter(({ ruleId }) => ruleId === "BOUNDARY-040"), [],
    "legacy package configurations without ports-and-adapters fields default to disabled");
  saveConfig((config) => configurePackage(config, packagePaths.layered,
    packageEntry("layered", {
      portsAndAdapters: true,
      portsAndAdaptersLayout: "flat",
      layers: { domain: "src/core", application: "src/use", infrastructure: "src/adapters", ui: "src/ui", composition: "src/wire" },
    })));
  const flatPackagePortViolation = portsLint(1);
  // This deliberately unconsumed operational port independently triggers the
  // active extension's use obligation as well as the two boundary diagnostics.
  assertRules(flatPackagePortViolation, packagePort, "API-028", "BOUNDARY-040", "TYPE-003");
  assert.deepEqual(executionFor(flatPackagePortViolation, packagePort, "BOUNDARY-040").scope.coverage, "observed");
  write(packagePort, portToDomain);
  assert.deepEqual(diagnosticsFor(portsLint(1), packagePort).filter(({ ruleId }) => ruleId === "BOUNDARY-040"), [],
    "a package port may depend on its domain contract");

  const directionalPort = `${packagePaths.layered}/src/use/ports/out/nested/order.ts`;
  write(directionalPort, "export type Order = string;\n");
  saveConfig((config) => configurePackage(config, packagePaths.layered,
    packageEntry("layered", {
      portsAndAdapters: true,
      portsAndAdaptersLayout: "directional",
      layers: { domain: "src/core", application: "src/use", infrastructure: "src/adapters", ui: "src/ui", composition: "src/wire" },
    })));
  const directionalViolationPort = `${packagePaths.layered}/src/use/ports/out/order-port.ts`;
  write(directionalViolationPort, directionalPortToUseCase);
  const directionalPortViolation = portsLint(1);
  assertRules(directionalPortViolation, directionalViolationPort, "BOUNDARY-040", "TYPE-003");
  assertRules(directionalPortViolation, directionalPort, "STRUCTURE-009", "TYPE-003");
  const directionalPortName = `${packagePaths.layered}/src/use/ports/out/nested/order-port.ts`;
  fs.renameSync(path.join(consumer, directionalPort), path.join(consumer, directionalPortName));
  assert.deepEqual(diagnosticsFor(portsLint(1), directionalPortName).filter(({ ruleId }) => ruleId === "STRUCTURE-009"), [],
    "directional package ports accept the port suffix recursively");

  const packageAdapter = `${packagePaths.layered}/src/adapters/adapters/out/memory.ts`;
  write(packageAdapter, "export function createAdapter() { return {}; }\n");
  const adapterViolation = portsLint(1);
  assertHasRule(adapterViolation, packageAdapter, "API-006");
  const inspectedPackagePort = command(["inspect", directionalViolationPort]);
  assert.equal(inspectedPackagePort.analysis.status, "not-run");
  assert.equal(inspectedPackagePort.package.portsAndAdapters, true);
  assert.equal(inspectedPackagePort.package.portsAndAdaptersLayout, "directional");
  assert.ok(inspectedPackagePort.context.rules.includes("BOUNDARY-040"),
    "package inspection must expose active ports-and-adapters rules");
  const inspectedPackageAdapter = command(["inspect", packageAdapter]);
  assert.equal(inspectedPackageAdapter.analysis.status, "not-run");
  assert.ok(inspectedPackageAdapter.context.rules.includes("API-006"),
    "package adapter inspection must expose the adapter declaration requirement");
  const inspectionTextPorts = textCommand(["inspect", directionalViolationPort]);
  assert.match(inspectionTextPorts, /BOUNDARY-040/);

  // Controls and exceptions apply to the independently testable package rule.
  write(directionalViolationPort, directionalPortToUseCase);
  assertHasRule(portsLint(1), directionalViolationPort, "BOUNDARY-040");
  saveConfig((config) => ruleControl(config, "BOUNDARY-040", { enabled: false }));
  assert.deepEqual(diagnosticsFor(portsLint(1), directionalViolationPort).filter(({ ruleId }) => ruleId === "BOUNDARY-040"), [],
    "package rule controls can disable a ports-and-adapters requirement");
  saveConfig((config) => ruleControl(config, "BOUNDARY-040", { enabled: true, exceptions: [directionalViolationPort] }));
  assert.deepEqual(diagnosticsFor(portsLint(1), directionalViolationPort).filter(({ ruleId }) => ruleId === "BOUNDARY-040"), [],
    "package rule exceptions can exempt a matching package source path");
  saveConfig((config) => configurePackage(config, packagePaths.layered, packageEntry("layered", {
    layers: { domain: "src/core", application: "src/use", infrastructure: "src/adapters", ui: "src/ui", composition: "src/wire" },
  })));
  for (const relativePath of [packagePort, packageUseCase, packageDomainContract, directionalPort, directionalPortName,
    directionalViolationPort, packageAdapter]) {
    fs.rmSync(path.join(consumer, relativePath), { force: true });
  }

  // The installed consumer uses different port layouts in a single package.
  const featurePort = `${packagePaths.layered}/src/features/orders/application/ports/out/store.ts`;
  const offPort = featurePort.replace("/orders/", "/pricing/");
  const flatPort = featurePort.replace("/orders/", "/payments/").replace("/out/", "/");
  for (const file of [featurePort, offPort, flatPort]) write(file, "export type Store = string;\n");
  saveConfig((config) => {
    const owner = config.packages.layered.architecture;
    owner.decisions.layers = Object.fromEntries(Object.keys(owner.decisions.layers).map((role) => [role, `src/features/{feature}/${role}`]));
    const choice = (layout) => ({ extensions: { "ports-and-adapters": Boolean(layout) },
      decisions: { "ports-and-adapters-layout": layout, portable: null } });
    owner.features = { orders: choice("directional"), payments: choice("flat"), pricing: choice(null) };
  });
  const featureResult = portsLint(1);
  assertRules(featureResult, featurePort, "STRUCTURE-009", "TYPE-003");
  assertRules(featureResult, flatPort, "STRUCTURE-009", "TYPE-003");
  assertRules(featureResult, offPort, "TYPE-003");
  const featureInspection = command(["inspect", featurePort]);
  assert.equal(featureInspection.scope.feature, "orders");
  assert.equal(featureInspection.package.portsAndAdaptersLayout, "directional");
  const orderRecord = executionFor(featureResult, featurePort, "STRUCTURE-009");
  assert.equal(orderRecord.ruleApplicationId, featureInspection.ruleApplications.find(({ ruleId }) => ruleId === "STRUCTURE-009").id);
  assert.notEqual(orderRecord.ruleApplicationId, executionFor(featureResult, flatPort, "STRUCTURE-009").ruleApplicationId);
  for (const file of [featurePort, offPort, flatPort]) fs.rmSync(path.join(consumer, file));
  saveConfig((config) => configurePackage(config, packagePaths.layered, packageEntry("layered", {
    layers: { domain: "src/core", application: "src/use", infrastructure: "src/adapters", ui: "src/ui", composition: "src/wire" },
  })));

  assertHasRule(flatResult, privateConsumer, "BOUNDARY-017");
  assertHasRule(flatResult, mappedFacade, "API-005");
  fs.rmSync(path.join(consumer, privateConsumer), { force: true });
  saveConfig((config) => configurePackage(config, packagePaths.mapped,
    packageEntry("flat", { sourceEntrypoints: ["src/public-facade.mjs"] })));
  assert.deepEqual(diagnosticsFor(lint(), mappedFacade).filter(({ ruleId }) => ruleId === "API-005"), [],
    "an explicit sourceEntrypoints mapping marks the source facade for a built manifest export as public");

  // Exercise package cross-dependency semantics for null (unrestricted), empty
  // (none allowed), and explicit allow-list policies.
  const alphaImport = `${packagePaths.alpha}/src/use-beta.mjs`;
  const unrestricted = lint();
  assert.deepEqual(diagnosticsFor(unrestricted, alphaImport).filter(({ ruleId }) => ruleId === "BOUNDARY-018"), []);
  saveConfig((config) => configurePackage(config, packagePaths.alpha, packageEntry("flat", { allowedDependencies: [] })));
  assertHasRule(lint(1), alphaImport, "BOUNDARY-018");
  saveConfig((config) => configurePackage(config, packagePaths.alpha,
    packageEntry("flat", { allowedDependencies: ["@example/beta"] })));
  assert.deepEqual(diagnosticsFor(lint(), alphaImport).filter(({ ruleId }) => ruleId === "BOUNDARY-018"), [],
    "an explicitly allowed package dependency must be accepted");

  // Core obligations cover package source roles without widening any feature
  // rule's meaning: domain React, domain/application direct effects, and
  // application transport imports are independently exercised.
  const domainInfra = `${packagePaths.layered}/src/core/axios.mjs`;
  write(domainInfra, 'import axios from "axios";\nexport const client = axios.create();\n');
  const domainIo = `${packagePaths.layered}/src/core/network.mjs`;
  write(domainIo, 'export async function load(url) { return await fetch(url); }\n');
  const applicationReact = `${packagePaths.layered}/src/use/react.mjs`;
  write(applicationReact, 'import { createElement } from "react";\nexport const view = createElement("div");\n');
  const applicationTransport = `${packagePaths.layered}/src/use/axios.mjs`;
  write(applicationTransport, 'import axios from "axios";\nexport const client = axios.create();\n');
  const applicationIo = `${packagePaths.layered}/src/use/network.mjs`;
  write(applicationIo, 'export async function load(url) { return await fetch(url); }\n');
  const coreViolations = lint(1);
  // Core dependency checks permit pure transitions. Using XState still requires
  // a separate owner decision to select the workflow engine.
  assertRules(coreViolations, domainMachine, "BOUNDARY-024");
  for (const ruleId of ["BOUNDARY-011", "BOUNDARY-012", "BOUNDARY-037"]) {
    assert.equal(executionFor(coreViolations, domainMachine, ruleId).scope.coverage, "observed");
  }
  assertRules(coreViolations, domainInfra, "BOUNDARY-012");
  assertRules(coreViolations, domainIo, "BOUNDARY-037");
  assertRules(coreViolations, applicationReact, "BOUNDARY-035");
  assertRules(coreViolations, applicationTransport, "BOUNDARY-036");
  assertRules(coreViolations, applicationIo, "BOUNDARY-038");
  const diagnosticText = textCommand(["lint", "--eslint-only"], 1);
  assert.match(diagnosticText, /BOUNDARY-011/);
  assert.match(diagnosticText, /packages\/layered\/src\/core\/ui\.mjs/);
  const packageDomainPresentationEvidence = executionFor(coreViolations, customLayerViolation, "BOUNDARY-011");
  assert.equal(packageDomainPresentationEvidence.executor.rule, "local/package-domain-presentation-boundary");
  assert.equal(packageDomainPresentationEvidence.scope.coverage, "observed");
  const packageDomainInfrastructureEvidence = executionFor(coreViolations, domainInfra, "BOUNDARY-012");
  assert.equal(packageDomainInfrastructureEvidence.executor.rule, "local/package-domain-infrastructure-boundary");
  assert.equal(packageDomainInfrastructureEvidence.scope.coverage, "observed");
  for (const [file, ruleId] of [
    [domainIo, "BOUNDARY-037"],
    [applicationReact, "BOUNDARY-035"],
    [applicationTransport, "BOUNDARY-036"],
    [applicationIo, "BOUNDARY-038"],
  ]) {
    assert.equal(executionFor(coreViolations, file, ruleId).scope.coverage, "observed",
      `the per-file ${ruleId} executor should record its concrete package-role observation`);
  }

  // A module assembled in composition can use its adapter and inject the
  // operation into application; this is an allowed dependency direction.
  const runtimeProbe = run(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import { createOrders } from ${JSON.stringify(`./${packagePaths.layered}/src/wire/orders.mjs`)};
    import { nextAction } from ${JSON.stringify(`./${domainMachine}`)};
    const result = await createOrders();
    assert.equal(result, 3);
    assert.equal(nextAction("DASH"), "dashing");
  `]);
  assert.equal(runtimeProbe, "");

  const inspectedDomain = command(["inspect", domainIo]);
  assert.equal(inspectedDomain.analysis.status, "not-run",
    "path inspection must not execute core boundary rules");
  assert.deepEqual({
    owner: inspectedDomain.owner,
    scope: inspectedDomain.scope,
    packageId: inspectedDomain.packageId,
    workspaceId: inspectedDomain.owner.workspaceId,
    name: inspectedDomain.node.owner,
    path: inspectedDomain.path,
    boundaryPath: inspectedDomain.boundaryPath,
    rolePath: inspectedDomain.node.path,
    layout: inspectedDomain.package.layout,
    role: inspectedDomain.role,
  }, {
    owner: { kind: "package", packageId: "layered", workspaceId: "layered" },
    scope: { kind: "package", packageId: "layered" },
    packageId: "layered",
    workspaceId: "layered",
    name: "@example/layered",
    path: domainIo,
    boundaryPath: packagePaths.layered,
    rolePath: `${packagePaths.layered}/src/core`,
    layout: "layered",
    role: "domain",
  });
  for (const ruleId of ["BOUNDARY-001", "BOUNDARY-002", "BOUNDARY-003", "BOUNDARY-013", "BOUNDARY-011", "BOUNDARY-012", "BOUNDARY-037"]) {
    assert.ok(inspectedDomain.context.rules.includes(ruleId), `package inspection must include ${ruleId} for its resolved domain role`);
  }
  const inspectedRule = inspectedDomain.coverage.rules.find(({ ruleId }) => ruleId === "BOUNDARY-037");
  assert.ok(inspectedRule, "package inspection must expose the applicable core rule coverage");
  assert.equal(inspectedRule.status, "not-run");
  const inspectedExecutor = inspectedRule.executors.find(({ executor }) => executor.rule === "local/core-direct-io");
  assert.ok(inspectedExecutor, "package inspection must expose the available core-boundary executor");
  assert.equal(inspectedExecutor.status, "not-run");
  assert.equal(inspectedExecutor.provider.selected, true);
  assert.equal(inspectedDomain.node.owner, "@example/layered");
  assert.equal(inspectedDomain.node.path, `${packagePaths.layered}/src/core`);
  const inspectionText = textCommand(["inspect", domainIo]);
  assert.match(inspectionText, /Owner: package:layered/);
  assert.match(inspectionText, /Role: domain/);
  assert.match(inspectionText, /Boundary: packages\/layered/);
  assert.match(inspectionText, /Architecture node: packages\/layered\/src\/core/);
  assert.match(inspectionText, /Checks: not-run/);

  const inspectedAuto = command(["inspect", autoLayerViolation]);
  assert.equal(inspectedAuto.package.layout, "auto");
  assert.equal(inspectedAuto.role, "domain");
  const inspectedFlat = command(["inspect", flatGuess]);
  assert.equal(inspectedFlat.package.layout, "flat");
  assert.equal(inspectedFlat.role, null,
    "flat package inspection must not infer a domain role from src/domain");
  assert.deepEqual(inspectedFlat.context.rules.filter((ruleId) => [
    "BOUNDARY-011", "BOUNDARY-012", "BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-037", "BOUNDARY-038",
  ].includes(ruleId)), []);

  // Rule controls remain per-ID and path-scoped for package-owned sources.
  saveConfig((config) => ruleControl(config, "BOUNDARY-011", {
    enabled: false,
  }));
  const disabledResult = lint(1);
  assert.deepEqual(diagnosticsFor(disabledResult, customLayerViolation), []);
  assertRules(disabledResult, domainIo, "BOUNDARY-037");
  saveConfig((config) => ruleControl(config, "BOUNDARY-011", {
    enabled: true,
    severity: "warning",
    exceptions: [customLayerViolation],
  }));
  const exceptedWarning = lint(1);
  assert.deepEqual(diagnosticsFor(exceptedWarning, customLayerViolation), [],
    "a path exception for BOUNDARY-011 must not suppress independent rules");
  const warningOnAuto = diagnosticsFor(exceptedWarning, autoLayerViolation);
  assert.deepEqual(warningOnAuto.map(({ ruleId, severity }) => ({ ruleId, severity })), [
    { ruleId: "BOUNDARY-011", severity: "warning" },
  ]);

  passed = true;
  console.log("package-core installed-consumer acceptance passed");
} finally {
  if (passed) fs.rmSync(scratch, { recursive: true, force: true });
}
