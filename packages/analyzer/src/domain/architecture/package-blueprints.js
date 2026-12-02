import { CONSUMER_TYPESCRIPT_PACKAGE, CONSUMER_TYPESCRIPT_SPECIFIER } from "#src/domain/architecture/consumer-typescript.js";
const blueprintCapabilities = Object.freeze({
  pure: ["browser", "node"],
  contracts: ["browser", "node"],
  browser: ["browser"],
  node: ["node"],
  tooling: ["tooling"],
});
const packageNamePattern = /^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/;

function sourceFor(name, blueprint, examples) {
  if (!examples) return "export {};\n";
  const packageName = JSON.stringify(name);
  switch (blueprint) {
    case "pure":
      return 'export { packageName, formatMoney } from "./money/format-money.js";\nexport { calculateLineTotal } from "./money/line-total.js";\n';
    case "contracts":
      return 'export { moneyContractVersion } from "./contracts/money.js";\nexport type { Money, MoneyFormatter } from "./contracts/money.js";\nexport type { Product } from "./contracts/product.js";\nexport { checkoutContractVersion } from "./contracts/checkout.js";\nexport type { CheckoutLine, CheckoutRequest } from "./contracts/checkout.js";\n';
    case "browser":
      return `export const packageName = ${packageName};\n\nexport function createMoneyLabel(amount: number, currency = "USD"): string {\n  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);\n}\n`;
    case "node":
      return `export const packageName = ${packageName};\n\nexport function createMoneyFormatter(currency = "USD") {\n  return { format: (amount: number) => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount) };\n}\n`;
    case "tooling":
      return `export const packageName = ${packageName};\n\nexport function normalizePackageName(value: string): string {\n  return value.trim().toLowerCase().replace(/\\s+/g, "-");\n}\n`;
    default:
      throw new TypeError(`Unsupported package blueprint: ${blueprint}`);
  }
}

function exampleFiles(blueprint, name) {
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
    ];
    default: return [];
  }
}

function testFor(name, blueprint, distribution, examples) {
  const packageName = JSON.stringify(name);
  if (distribution === "source") {
    const assertion = examples ? {
      pure: "  expect(entry.formatMoney(12, \"USD\")).toMatch(/12\\.00/);\n  expect(entry.calculateLineTotal(1250, 2)).toBe(2500);\n",
      contracts: "  expect(entry.moneyContractVersion).toBe(1);\n  expect(entry.checkoutContractVersion).toBe(1);\n",
      browser: "  expect(entry.createMoneyLabel(12, \"USD\")).toMatch(/12\\.00/);\n",
      node: "  expect(entry.createMoneyFormatter(\"USD\").format(12)).toMatch(/12\\.00/);\n",
      tooling: "  expect(entry.normalizePackageName(\" Money Tool \")).toBe(\"money-tool\");\n",
    }[blueprint] : "  expect(Object.keys(entry)).toEqual([]);\n";
    return `import { expect, test } from "vitest";\nimport * as entry from ${packageName};\n\ntest("${name} exposes its source public entry", () => {\n${assertion}});\n`;
  }
  const assertions = {
    pure: "  assert.match(entry.formatMoney(12, \"USD\"), /12\\.00/);\n  assert.equal(entry.calculateLineTotal(1250, 2), 2500);\n",
    contracts: "  assert.equal(entry.moneyContractVersion, 1);\n  assert.equal(entry.checkoutContractVersion, 1);\n",
    browser: "  assert.match(entry.createMoneyLabel(12, \"USD\"), /12\\.00/);\n",
    node: "  assert.match(entry.createMoneyFormatter(\"USD\").format(12), /12\\.00/);\n",
    tooling: "  assert.equal(entry.normalizePackageName(\" Money Tool \"), \"money-tool\");\n",
  };
  const moduleLoad = `  return import(${packageName});`;
  const exportAssertion = examples ? assertions[blueprint] : "  assert.deepEqual(Object.keys(entry), []);\n";
  return `import assert from "node:assert/strict";\nimport { test } from "node:test";\n\nasync function loadPublicEntry() {\n${moduleLoad}\n}\n\ntest("${name} exposes its declared public entry", async () => {\n  const entry = await loadPublicEntry();\n${exportAssertion}});\n`;
}

/** Render an explicit package contract and portable starter files without filesystem access. */
export function renderPackageBlueprint({ name, blueprint, distribution, examples }) {
  if (typeof name !== "string" || !packageNamePattern.test(name)) throw new TypeError("Package name must be a valid npm package name.");
  if (!Object.hasOwn(blueprintCapabilities, blueprint)) throw new TypeError(`Unsupported package blueprint: ${blueprint}`);
  if (!new Set(["publishable", "source"]).has(distribution)) throw new TypeError(`Unsupported package distribution: ${distribution}`);
  if (typeof examples !== "boolean") throw new TypeError("Package examples must be a boolean.");

  const capabilities = [...blueprintCapabilities[blueprint]];
  const runtimeKind = blueprint === "tooling" ? "tooling" : "runtime";
  const importTarget = distribution === "source" ? "./src/index.ts" : "./dist/index.js";
  const typesTarget = distribution === "source" ? "./src/index.ts" : "./dist/index.d.ts";
  const packageManifest = {
    name,
    version: "0.1.0",
    type: "module",
    ...(distribution === "source" ? { private: true } : {}),
    exports: { ".": { types: typesTarget, import: importTarget, default: importTarget } },
    files: [distribution === "source" ? "src" : "dist"],
    scripts: { build: "tsc -p tsconfig.json", test: distribution === "source" ? "vitest run" : "npm run build && node --test" },
    devDependencies: {
      ...(blueprint === "node" || blueprint === "tooling" ? { "@types/node": "22.20.5" } : {}),
      [CONSUMER_TYPESCRIPT_PACKAGE]: CONSUMER_TYPESCRIPT_SPECIFIER,
      ...(distribution === "source" ? { vitest: "4.1.12" } : {}),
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
  const examplesEnabled = examples === true;
  const files = [
    { path: "package.json", contents: `${JSON.stringify(packageManifest, null, 2)}\n`, contentKind: "structural" },
    { path: "tsconfig.json", contents: `${JSON.stringify(tsconfig, null, 2)}\n`, contentKind: "structural" },
    { path: "src/index.ts", contents: sourceFor(name, blueprint, examples), contentKind: "base" },
    ...(examplesEnabled ? exampleFiles(blueprint, name) : []),
    { path: "tests/public-entry.test.mjs", contents: testFor(name, blueprint, distribution, examples), contentKind: "starter" },
    { path: "README.md", contents: readme, contentKind: "starter" },
  ];
  return {
    capabilities,
    contract: {
      kind: blueprint,
      distribution,
      entries: { ".": { source: "src/index.ts", capabilities: [...capabilities], kind: runtimeKind } },
    },
    policy: {
      enabled: true,
      layout: "flat",
      layers: { domain: "src/domain", application: "src/application", infrastructure: "src/infrastructure", ui: "src/ui", composition: "src/composition" },
      sourceEntrypoints: ["src/index.ts"],
      allowedDependencies: null,
      enforcePublicImports: true,
      typeLocality: false,
    },
    files,
  };
}
