import { packageDecisionKeys, packageExtensionKeys } from "#src/features/architecture/domain/architecture-choice-ids.js";
import { defaultChoiceSchemas, isProfileNullPlaceholder } from "#src/features/architecture/domain/architecture-defaults-schema.js";
import type { ArchitectureChoiceDeclarations, AuthoredRepositoryConfigV4 } from "#src/features/architecture/domain/architecture-defaults.types.js";
import { CONSUMER_TYPESCRIPT_PACKAGE, CONSUMER_TYPESCRIPT_SPECIFIER } from "#src/features/architecture/domain/consumer-typescript.js";
import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import { collectPortableDependencies } from "#src/features/architecture/domain/library-integrations.js";
import type { ArchitectureContentKind } from "#src/features/architecture/domain/model.types.js";
import { layerPathForValidation, packageFeatureEntries, packageFeatureIssue, packageFeaturePolicy, packageLayersOverlap } from "#src/features/architecture/domain/package-layers.js";
import { portableArchitectureIssue, portableScopes } from "#src/features/architecture/domain/portable-architecture.js";
import repositoryCatalog from "#src/features/architecture/domain/repository-config-catalog.json" with { type: "json" };
import { packageEntrySchema } from "#src/features/architecture/domain/repository-config-schema.js";
import type { PackageCapability, PackageContract, RepositoryPackage } from "#src/features/architecture/domain/repository-model.types.js";
import runtimeCatalog from "#src/features/architecture/domain/seed-runtime-catalog.json" with { type: "json" };

type Blueprint = PackageContract["kind"];
type Policy = RepositoryPackage["policy"];
interface SourceFile { path: string; contents: string; contentKind: ArchitectureContentKind }
interface BlueprintInput {
  name: string;
  blueprint: Blueprint;
  distribution: PackageContract["distribution"];
  examples: boolean;
  policy?: Partial<Policy>;
  architectureDefaults?: AuthoredRepositoryConfigV4["defaults"]["package"];
  inventoryWarehouse?: boolean;
}
const blueprintCapabilities: Readonly<Record<Blueprint, PackageCapability[]>> = Object.freeze({
  pure: ["browser", "node"],
  contracts: ["browser", "node"],
  browser: ["browser"],
  node: ["node"],
  tooling: ["tooling"],
});
const packageNamePattern = /^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/;

function sourceFor(name: string, blueprint: Blueprint, examples: boolean) {
  if (!examples) return "export {};\n";
  const packageName = JSON.stringify(name);
  switch (blueprint) {
    case "pure":
      return 'export { packageName, formatMoney } from "./money/format-money.js";\nexport { calculateLineTotal } from "./money/line-total.js";\nexport { InsufficientStockError, reserveStock } from "./inventory/reserve-stock.js";\n';
    case "contracts":
      return 'export { moneyContractVersion } from "./contracts/money.js";\nexport type { Money, MoneyFormatter } from "./contracts/money.js";\nexport type { Product } from "./contracts/product.js";\nexport { checkoutContractVersion } from "./contracts/checkout.js";\nexport type { CheckoutLine, CheckoutRequest } from "./contracts/checkout.js";\nexport { StockAvailabilitySchema, StockReservationRequestSchema, StockReservationResultSchema } from "./contracts/inventory.js";\nexport type { StockAvailability, StockReservationRequest, StockReservationResult } from "./contracts/inventory.js";\n';
    case "browser":
      return `export const packageName = ${packageName};\n\nexport function createMoneyLabel(amount: number, currency = "USD"): string {\n  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);\n}\n`;
    case "node":
      return `export const packageName = ${packageName};\n\nexport function createMoneyFormatter(currency = "USD") {\n  return { format: (amount: number) => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount) };\n}\n`;
    case "tooling":
      return `export const packageName = ${packageName};\n\nexport function normalizePackageName(value: string): string {\n  return value.trim().toLowerCase().replace(/\\s+/g, "-");\n}\n`;
    default:
      throw new TypeError(`Unsupported package blueprint: ${String(blueprint)}`);
  }
}

function portAdapterExamples({ layers, portsAndAdaptersLayout }: Policy): SourceFile[] {
  const directional = portsAndAdaptersLayout === "directional";
  const portPath = `${layers.application}/ports/${directional ? "out/" : ""}greeting-port.types.ts`;
  const adapterPath = `${layers.infrastructure}/adapters/${directional ? "out/" : ""}greeting-adapter.ts`;
  const useCasePath = `${layers.application}/use-cases/greeting-service.ts`;
  const compositionPath = `${layers.composition}/greeting-service.ts`;
  const interfaceSource = `export interface GreetingPort {\n  greet(name: string): string;\n}\n`;
  return [{ path: portPath, contents: interfaceSource, contentKind: "example" }, {
    path: useCasePath,
    contents: `import type { GreetingPort } from "${relativeImport(useCasePath, portPath)}";\n\nexport function createGreetingService(port: GreetingPort): (name: string) => string {\n  return (name) => port.greet(name);\n}\n`,
    contentKind: "example",
  }, {
    path: adapterPath,
    contents: `import type { GreetingPort } from "${relativeImport(adapterPath, portPath)}";\n\nexport function createGreetingAdapter(): GreetingPort {\n  return {\n    greet(name: string): string {\n      return \`Hello, \${name}!\`;\n    },\n  };\n}\n`,
    contentKind: "example",
  }, {
    path: compositionPath,
    contents: `import { createGreetingService as createService } from "${relativeImport(compositionPath, useCasePath)}";\nimport { createGreetingAdapter } from "${relativeImport(compositionPath, adapterPath)}";\n\nexport function createGreetingService(): (name: string) => string {\n  return createService(createGreetingAdapter());\n}\n`,
    contentKind: "example",
  }];
}

function exampleFiles(blueprint: Blueprint, name: string): SourceFile[] {
  switch (blueprint) {
    case "pure": return [{
      path: "src/money/format-money.ts",
      contents: `export const packageName = ${JSON.stringify(name)};

export function formatMoney(amount: number, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
}
`,
      contentKind: "example",
    }, {
      path: "src/money/line-total.ts",
      contents: `export function calculateLineTotal(unitPriceCents: number, quantity: number): number {
  if (!Number.isSafeInteger(unitPriceCents) || unitPriceCents < 0) throw new RangeError("unitPriceCents must be a non-negative safe integer");
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw new RangeError("quantity must be a positive safe integer");
  const total = unitPriceCents * quantity;
  if (!Number.isSafeInteger(total)) throw new RangeError("line total exceeds the safe integer range");
  return total;
}
`,
      contentKind: "example",
    }, {
      path: "src/inventory/reserve-stock.ts",
      contents: `export class InsufficientStockError extends RangeError {
  constructor() { super("requested stock exceeds availability"); }
}

export function reserveStock(available: number, requested: number): number {
  if (!Number.isSafeInteger(available) || available < 0) throw new RangeError("available must be a non-negative safe integer");
  if (!Number.isSafeInteger(requested) || requested <= 0) throw new RangeError("requested must be a positive safe integer");
  if (requested > available) throw new InsufficientStockError();
  return available - requested;
}
`,
      contentKind: "example",
    }];
    case "contracts": return [
      { path: "src/contracts/money.ts", contents: `export const moneyContractVersion = 1 as const;

export interface Money {
  readonly amount: number;
  readonly currency: string;
}

export interface MoneyFormatter {
  format(value: Money): string;
}
`, contentKind: "example" },
      { path: "src/contracts/product.ts", contents: `export interface Product {
  readonly sku: string;
  readonly name: string;
  readonly unitPriceCents: number;
}
`, contentKind: "example" },
      { path: "src/contracts/checkout.ts", contents: `import type { Product } from "./product.js";

export const checkoutContractVersion = 1 as const;

export interface CheckoutLine {
  readonly product: Product;
  readonly quantity: number;
}

export interface CheckoutRequest {
  readonly lines: readonly CheckoutLine[];
}
`, contentKind: "example" },
      { path: "src/contracts/inventory.ts", contents: `export interface StockAvailability {
  readonly sku: string;
  readonly available: number;
}

export interface StockReservationRequest {
  readonly sku: string;
  readonly quantity: number;
}

export interface StockReservationResult extends StockAvailability {
  readonly reserved: number;
}

export const StockAvailabilitySchema = {
  type: "object",
  properties: { sku: { type: "string", minLength: 1 }, available: { type: "integer", minimum: 0 } },
  required: ["sku", "available"],
  additionalProperties: false,
} as const;

export const StockReservationRequestSchema = {
  type: "object",
  properties: { sku: { type: "string", minLength: 1 }, quantity: { type: "integer", minimum: 1 } },
  required: ["sku", "quantity"],
  additionalProperties: false,
} as const;

export const StockReservationResultSchema = {
  type: "object",
  properties: {
    sku: { type: "string", minLength: 1 },
    reserved: { type: "integer", minimum: 1 },
    available: { type: "integer", minimum: 0 },
  },
  required: ["sku", "reserved", "available"],
  additionalProperties: false,
} as const;
`, contentKind: "example" },
    ];
    default: return [];
  }
}

function relativeImport(from: string, to: string) {
  const fromParts = from.split("/").slice(0, -1);
  const toParts = to.split("/");
  while (fromParts.length && toParts.length && fromParts[0] === toParts[0]) { fromParts.shift(); toParts.shift(); }
  return `${"../".repeat(fromParts.length)}${toParts.join("/").replace(/\.ts$/, ".js")}`;
}

function testFor(name: string, blueprint: Blueprint, distribution: string, examples: boolean, warehouse = false) {
  const packageName = JSON.stringify(name);
  const ownerId = name.split("/").at(-1);
  const scenario = `/*
 * @scenario-id ${ownerId}-public-entry
 * @targets package:${ownerId}
 * @scenario Consumer imports the package's declared public entry and uses its exported contract.
 * @flow Import public package entry → verify declared exports and a meaningful behavior.
 * @expect The workspace exposes the declared public API to a consumer.
 */\n`;
  if (distribution === "source") {
    const imports = {
      pure: "calculateLineTotal, formatMoney, reserveStock",
      contracts: "checkoutContractVersion, moneyContractVersion",
      browser: "createMoneyLabel",
      node: "createMoneyFormatter",
      tooling: "normalizePackageName",
    }[blueprint];
    const declaration = examples ? `import { ${imports} } from ${packageName};\n` : "";
    const assertion = examples ? {
      pure: "  expect(formatMoney(12, \"USD\")).toMatch(/12\\.00/);\n  expect(calculateLineTotal(1250, 2)).toBe(2500);\n  expect(reserveStock(24, 4)).toBe(20);\n",
      contracts: "  expect(moneyContractVersion).toBe(1);\n  expect(checkoutContractVersion).toBe(1);\n",
      browser: "  expect(createMoneyLabel(12, \"USD\")).toMatch(/12\\.00/);\n",
      node: "  expect(createMoneyFormatter(\"USD\").format(12)).toMatch(/12\\.00/);\n",
      tooling: "  expect(normalizePackageName(\" Money Tool \")).toBe(\"money-tool\");\n",
    }[blueprint] : `  const entry = await import(${packageName});\n  expect(Object.keys(entry)).toEqual([]);\n`;
    return `${scenario}import { expect, test } from "vitest";\n${declaration}\ntest("${name} exposes its source public entry", ${examples ? "" : "async "}() => {\n${assertion}});\n`;
  }
  const assertions = {
    pure: "  assert.match(entry.formatMoney(12, \"USD\"), /12\\.00/);\n  assert.equal(entry.calculateLineTotal(1250, 2), 2500);\n  assert.equal(entry.reserveStock(24, 4), 20);\n",
    contracts: "  assert.equal(entry.moneyContractVersion, 1);\n  assert.equal(entry.checkoutContractVersion, 1);\n",
    browser: "  assert.match(entry.createMoneyLabel(12, \"USD\"), /12\\.00/);\n",
    node: "  assert.match(entry.createMoneyFormatter(\"USD\").format(12), /12\\.00/);\n",
    tooling: "  assert.equal(entry.normalizePackageName(\" Money Tool \"), \"money-tool\");\n",
  };
  const moduleLoad = `  return import(${packageName});`;
  const exportAssertion = warehouse ? `  const stock = entry.createStockLedger({ "SKU-001": 24 });
  assert.equal(stock.getAvailableStock("SKU-001"), 24);
  stock.saveAvailableStock("SKU-001", 19);
  assert.equal(stock.getAvailableStock("SKU-001"), 19);
  assert.throws(() => stock.saveAvailableStock("SKU-001", 25), RangeError);
  assert.equal(stock.getAvailableStock("SKU-001"), 19);
  assert.equal(stock.getAvailableStock("unknown"), undefined);
` : examples ? assertions[blueprint] : "  assert.deepEqual(Object.keys(entry), []);\n";
  return `${scenario}import assert from "node:assert/strict";\nimport { test } from "node:test";\n\nasync function loadPublicEntry() {\n${moduleLoad}\n}\n\ntest("${name} exposes its declared public entry", async () => {\n  const entry = await loadPublicEntry();\n${exportAssertion}});\n`;
}

/** Suggested paths for new designs. Authored layer paths always take precedence. */
export function packageLayerDefaults(featureFirst = false): Policy["layers"] {
  return Object.fromEntries(Object.entries(repositoryCatalog.packageLayers)
    .map(([role, path]) => [role, featureFirst ? path.replace("src/", "src/features/{feature}/") : path])) as Policy["layers"];
}

function inheritedFields(choices: ArchitectureChoiceDeclarations, schema: typeof defaultChoiceSchemas.package.owner,
  decisions: Readonly<Record<string, string>>, extensions: Readonly<Record<string, string>>) {
  const values = (kind: "decisions" | "extensions", fields: Readonly<Record<string, string>>) => {
    const declared = choices[kind] ?? {};
    return Object.entries(fields).filter(([id]) => Object.hasOwn(declared, id) &&
      (declared[id] !== null || !isProfileNullPlaceholder(schema, kind, id))).map(([id, field]) => [field, declared[id]] as const);
  };
  return Object.fromEntries<unknown>([...values("extensions", extensions), ...values("decisions", decisions)]);
}

function blueprintDefaults(defaults: NonNullable<BlueprintInput["architectureDefaults"]>, input: Partial<Policy>): Partial<Policy> {
  const decisions = Object.fromEntries<string>(Object.entries(packageDecisionKeys).filter(([id]) =>
    id !== "source-entrypoints" && id !== "allowed-dependencies"));
  const inherited = inheritedFields(defaults, defaultChoiceSchemas.package.owner,
    { ...decisions, facade: "facade", portable: "portable" }, packageExtensionKeys) as Partial<Policy>;
  const policy = { ...inherited, ...input };
  if (input.portsAndAdapters === false && !Object.hasOwn(input, "portsAndAdaptersLayout")) policy.portsAndAdaptersLayout = null;
  if (policy.layout !== "feature-layered" || !policy.features || !defaults.featureDefaults) return policy;
  const template = inheritedFields(defaults.featureDefaults, defaultChoiceSchemas.package.template,
    { "ports-and-adapters-layout": "portsAndAdaptersLayout", "public-entries": "publicEntries", portable: "portable" },
    { "ports-and-adapters": "portsAndAdapters" });
  return { ...policy, features: Object.fromEntries(Object.entries(policy.features).map(([name, choices]) => {
    const feature = { ...template, ...choices };
    if (choices.portsAndAdapters === false && !Object.hasOwn(choices, "portsAndAdaptersLayout")) feature.portsAndAdaptersLayout = null;
    return [name, feature] as const;
  })) };
}

function blueprintPolicy(input: Partial<Policy> = {}, defaults?: BlueprintInput["architectureDefaults"]) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Package policy must be an object.");
  const selected = defaults ? blueprintDefaults(defaults, input) : input;
  const policy: Policy = {
    enabled: true, sourceLint: selected.enabled ?? true, layout: "flat", layers: packageLayerDefaults(Boolean(selected.features)),
    sourceEntrypoints: ["src/index.ts"], allowedDependencies: null, enforcePublicImports: true,
    portsAndAdapters: false, portsAndAdaptersLayout: null, ...selected,
  };
  const [issue] = validateDeclarations(packageEntrySchema, policy, "policy");
  if (issue) throw new TypeError(`${issue.field}: ${issue.message}`);
  if (policy.layout === "auto") throw new TypeError("Package blueprints require an explicit flat, layered or feature-layered layout.");
  const featureIssue = packageFeatureIssue(policy);
  if (featureIssue) throw new TypeError(featureIssue);
  if ((policy.portsAndAdapters || policy.features) && selected.enabled !== true) throw new TypeError("Enable package policy explicitly for ports-and-adapters.");
  if (policy.sourceEntrypoints.length !== 1 || policy.sourceEntrypoints[0] !== "src/index.ts") {
    throw new TypeError("Package policy sourceEntrypoints must contain only src/index.ts.");
  }
  if (policy.portable) {
    const portableIssue = portableArchitectureIssue(policy.portable, "package", policy.layout);
    if (portableIssue) throw new TypeError(`policy.portable: ${portableIssue}`);
  }
  const dependencies = policy.allowedDependencies ?? [];
  if (dependencies.some((name) => !packageNamePattern.test(name)) || new Set(dependencies).size !== dependencies.length) {
    throw new TypeError("Package policy allowedDependencies must be an array of unique package names or null.");
  }
  const roots = Object.values(policy.layers);
  if (roots.some((root) => !root.startsWith("src/") || layerPathForValidation(root, policy.layout).split("/").some((part) =>
    !part || part.startsWith(".") || [...part].some((char) => char.charCodeAt(0) < 32 || '\\:*?{}[]"'.includes(char))))) {
    throw new TypeError("Package policy layers must use visible roots beneath src/.");
  }
  if (roots.some((root, index) => roots.some((other, i) => index !== i && packageLayersOverlap(root, other)))) {
    throw new TypeError("Package policy layer roots must not overlap.");
  }
  return policy;
}

function featureSources(policy: Policy, name: string, blueprint: Blueprint, examples: boolean, features: string[]) {
  const files: SourceFile[] = [];
  let entrypoint = "";
  for (const feature of features) {
    const [index, ...entries] = packageFeatureEntries(policy, feature);
    const resolved = packageFeaturePolicy(policy, feature);
    const entry = JSON.stringify("./" + relativeImport("src/index.ts", index));
    let contents = "";
    if (examples && feature === features[0]) {
      const domain = resolved.layers.domain;
      const examplesForFeature = exampleFiles(blueprint, name);
      const source = sourceFor(name, blueprint, true);
      if (examplesForFeature.length) {
        for (const file of examplesForFeature) files.push({ ...file, path: domain + file.path.slice(3) });
        contents = source.replaceAll('from "./', () => `from "./${relativeImport(index, domain)}/`);
      } else {
        const path = `${domain}/example.ts`;
        files.push({ path, contents: source, contentKind: "example" });
        const operation = blueprint === "browser" ? "createMoneyLabel" : blueprint === "node" ? "createMoneyFormatter" : "normalizePackageName";
        contents = `export { packageName, ${operation} } from "./${relativeImport(index, path)}";\n`;
      }
      entrypoint += contents.replaceAll(/from "[^"]+"/g, () => `from ${entry}`);
    }
    if (examples && resolved.portsAndAdapters) {
      files.push(...portAdapterExamples(resolved));
      const composition = `${resolved.layers.composition}/greeting-service.ts`;
      contents += `export { createGreetingService } from "./${relativeImport(index, composition)}";\n`;
      const alias = feature.replaceAll("_", "__").replaceAll("-", "_h");
      entrypoint += `export { createGreetingService as createGreetingService_${alias} } from ${entry};\n`;
    }
    const identity = `export type FeatureName = ${JSON.stringify(feature)};\n`;
    files.push({ path: index, contents: contents || identity, contentKind: "base" });
    for (const path of entries) files.push({ path, contents: identity, contentKind: "base" });
  }
  return { entrypoint: entrypoint || "export {};\n", files };
}

/** The POS API writes through stock. Movements owns the rule for an outgoing quantity. */
function warehouseSources(policy: Policy) {
  const stock = packageFeaturePolicy(policy, "stock");
  const movements = packageFeaturePolicy(policy, "movements");
  const [stockEntry] = packageFeatureEntries(policy, "stock");
  const [movementEntry] = packageFeatureEntries(policy, "movements");
  const direction = stock.portsAndAdaptersLayout === "directional" ? "out/" : "";
  const port = stock.portsAndAdapters ? `${stock.layers.application}/ports/${direction}stock-store-port.ts`
    : `${stock.layers.application}/stock-store.ts`;
  const adapter = stock.portsAndAdapters ? `${stock.layers.infrastructure}/adapters/${direction}memory-stock-adapter.ts`
    : `${stock.layers.infrastructure}/memory-stock.ts`;
  const useCase = `${stock.layers.application}/stock-ledger.ts`;
  const composition = `${stock.layers.composition}/create-stock-ledger.ts`;
  const issue = `${movements.layers.domain}/issued-quantity.ts`;
  const files: SourceFile[] = [];
  const add = (path: string, contents: string) => files.push({ path, contents, contentKind: "example" });
  add(issue, `export function issuedQuantity(before: number, after: number): number {
  if (!Number.isSafeInteger(after) || after < 0 || after > before) throw new RangeError("Invalid outgoing stock movement");
  return before - after;
}
`);
  add(movementEntry, `export { issuedQuantity } from "./${relativeImport(movementEntry, issue)}";\n`);
  add(port, `export interface StockStorePort {
  read(sku: string): number | undefined;
  write(sku: string, quantity: number): void;
}
`);
  add(adapter, `import type { StockStorePort } from "${relativeImport(adapter, port)}";

export function createMemoryStockAdapter(initial: Readonly<Record<string, number>>): StockStorePort {
  const stock = new Map(Object.entries(initial));
  return {
    read(sku) { return stock.get(sku); },
    write(sku, quantity) { stock.set(sku, quantity); },
  };
}
`);
  add(useCase, `import { issuedQuantity } from "${relativeImport(useCase, movementEntry)}";

import type { StockStorePort } from "./${relativeImport(useCase, port)}";

export interface StockLedger {
  getAvailableStock(sku: string): number | undefined;
  saveAvailableStock(sku: string, available: number): void;
}

export function stockLedger(store: StockStorePort): StockLedger {
  return {
    getAvailableStock(sku: string) { return store.read(sku); },
    saveAvailableStock(sku: string, available: number) {
      const before = store.read(sku);
      if (before === undefined) throw new RangeError("Unknown SKU");
      const issued = issuedQuantity(before, available);
      if (issued > 0) store.write(sku, available);
    },
  };
}
`);
  add(composition, `import { stockLedger, type StockLedger } from "${relativeImport(composition, useCase)}";
import { createMemoryStockAdapter } from "${relativeImport(composition, adapter)}";

export function createStockLedger(initial: Readonly<Record<string, number>>): StockLedger {
  return stockLedger(createMemoryStockAdapter(initial));
}
`);
  add(stockEntry, `export { createStockLedger } from "./${relativeImport(stockEntry, composition)}";\n`);
  for (const feature of Object.keys(policy.features ?? {})) {
    for (const path of packageFeatureEntries(policy, feature)) {
      if (path !== stockEntry && path !== movementEntry) {
        files.push({ path, contents: `export type FeatureName = ${JSON.stringify(feature)};\n`, contentKind: "base" });
      }
    }
  }
  return { entrypoint: `export { createStockLedger } from "./${relativeImport("src/index.ts", stockEntry)}";\n`, files };
}

function blueprintSources(policy: Policy, name: string, blueprint: Blueprint, examples: boolean) {
  const features = Object.keys(policy.features ?? {}).sort();
  if (policy.layout === "feature-layered") return featureSources(policy, name, blueprint, examples, features);
  const files = examples ? exampleFiles(blueprint, name) : [];
  let entrypoint = sourceFor(name, blueprint, examples);
  if (!examples) return { entrypoint, files };
  if (policy.layout === "layered" && !features.length && blueprint === "pure") {
    for (const file of files) {
      const layer = file.path.endsWith("/format-money.ts") ? policy.layers.application : policy.layers.domain;
      const target = layer + file.path.slice(3);
      entrypoint = entrypoint.replace("./" + file.path.slice(4, -3) + ".js", () => "./" + relativeImport("src/index.ts", target));
      file.path = target;
    }
  } else if (features.length) {
    const { domain } = packageFeaturePolicy(policy, features[0]).layers;
    if (files.length) {
      for (const file of files) file.path = domain + file.path.slice(3);
      entrypoint = entrypoint.replaceAll('from "./', () => `from "./${domain.slice(4)}/`);
    } else {
      files.push({ path: `${domain}/example.ts`, contents: entrypoint, contentKind: "example" });
      entrypoint = `export * from "./${domain.slice(4)}/example.js";\n`;
    }
  }
  for (const feature of features.length ? features : [null]) {
    const resolved = packageFeaturePolicy(policy, feature);
    if (!resolved.portsAndAdapters) continue;
    const composition = `${resolved.layers.composition}/greeting-service.ts`;
    const alias = feature ? ` as createGreetingService_${feature.replaceAll("_", "__").replaceAll("-", "_h")}` : "";
    entrypoint += `export { createGreetingService${alias} } from ${JSON.stringify("./" + relativeImport("src/index.ts", composition))};\n`;
    files.push(...portAdapterExamples(resolved));
  }
  return { entrypoint, files };
}

/** Render an explicit package contract and portable starter files without filesystem access. */
export function renderPackageBlueprint({ name, blueprint, distribution, examples, policy, architectureDefaults, inventoryWarehouse }: BlueprintInput): {
  capabilities: PackageCapability[]; contract: PackageContract; policy: Policy; files: SourceFile[];
} {
  if (typeof name !== "string" || !packageNamePattern.test(name)) throw new TypeError("Package name must be a valid npm package name.");
  if (!Object.hasOwn(blueprintCapabilities, blueprint)) throw new TypeError(`Unsupported package blueprint: ${String(blueprint)}`);
  if (!new Set(["publishable", "source"]).has(distribution)) throw new TypeError(`Unsupported package distribution: ${distribution}`);
  if (typeof examples !== "boolean") throw new TypeError("Package examples must be a boolean.");

  const generatedPolicy = blueprintPolicy(policy, architectureDefaults);
  if (inventoryWarehouse && (!examples || blueprint !== "node" || distribution !== "publishable" ||
      generatedPolicy.layout !== "feature-layered" || !generatedPolicy.features?.stock || !generatedPolicy.features.movements)) {
    throw new TypeError("The warehouse example requires a built Node package with stock and movements features.");
  }
  const sources = inventoryWarehouse ? warehouseSources(generatedPolicy) : blueprintSources(generatedPolicy, name, blueprint, examples);
  const capabilities = [...blueprintCapabilities[blueprint]];
  const runtimeKind = blueprint === "tooling" ? "tooling" : "runtime";
  const importTarget = distribution === "source" ? "./src/index.ts" : "./dist/index.js";
  const typesTarget = distribution === "source" ? "./src/index.ts" : "./dist/index.d.ts";
  const scopes = portableScopes({ pkg: { id: name, root: ".", policy: generatedPolicy } });
  const portableRuntimeDependencies = collectPortableDependencies(scopes);
  const react = scopes.some(({ portable }) => portable?.extensions.react) ? runtimeCatalog["react-vite"] : null;
  const packageManifest = {
    name,
    version: "0.1.0",
    type: "module",
    ...(distribution === "source" ? { private: true } : {}),
    exports: { ".": { types: typesTarget, import: importTarget, default: importTarget } },
    files: [distribution === "source" ? "src" : "dist"],
    scripts: { build: "tsc -p tsconfig.json", test: distribution === "source" ? "vitest run" : "npm run build && node --test" },
    ...(react ? { peerDependencies: { react: react.dependencies.react } } : {}),
    ...(Object.keys(portableRuntimeDependencies).length ? { dependencies: portableRuntimeDependencies } : {}),
    devDependencies: {
      ...(react ? { "@types/react": react.devDependencies["@types/react"] } : {}),
      ...(blueprint === "node" || blueprint === "tooling" ? { "@types/node": "22.20.5" } : {}),
      [CONSUMER_TYPESCRIPT_PACKAGE]: CONSUMER_TYPESCRIPT_SPECIFIER,
      ...(distribution === "source" ? { vitest: "5.1.2" } : {}),
    },
  };
  const node = blueprint === "node" || blueprint === "tooling";
  const browser = blueprint === "browser";
  const tsconfig = {
    compilerOptions: {
      target: "ES2022",
      module: node ? "NodeNext" : "ESNext",
      moduleResolution: node ? "NodeNext" : "Bundler",
      rootDir: "src",
      outDir: "dist",
      declaration: true,
      declarationMap: true,
      composite: true,
      strict: true,
      skipLibCheck: true,
      lib: browser ? ["ES2022", "DOM"] : ["ES2022"],
      ...(node ? { types: ["node"] } : { types: [] }),
    },
    include: ["src/**/*.ts"],
  };
  const testCommand = distribution === "source" ? "vitest run" : "npm run build && node --test";
  const readme = `# ${name}\n\nThis package is a ${blueprint} workspace package. Its public API starts at \`src/index.ts\`.\n\nRun \`npm run build\` to emit the TypeScript project and \`npm test\` to check the public entry with \`${testCommand}\`.\n`;
  const files: SourceFile[] = [
    { path: "package.json", contents: `${JSON.stringify(packageManifest, null, 2)}\n`, contentKind: "structural" },
    { path: "tsconfig.json", contents: `${JSON.stringify(tsconfig, null, 2)}\n`, contentKind: "structural" },
    { path: "src/index.ts", contents: sources.entrypoint, contentKind: "base" },
    ...sources.files,
    { path: "tests/src/public-entry.unit.test.mjs", contents: testFor(name, blueprint, distribution, examples, inventoryWarehouse), contentKind: "starter" },
    { path: "README.md", contents: readme, contentKind: "starter" },
  ];
  return {
    capabilities,
    contract: {
      kind: blueprint,
      distribution,
      entries: { ".": { source: "src/index.ts", capabilities: [...capabilities], kind: runtimeKind } },
    },
    policy: generatedPolicy,
    files,
  };
}
