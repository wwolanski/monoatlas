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
      return `export const packageName = ${packageName};\n\nexport function formatMoney(amount: number, currency = "USD"): string {\n  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);\n}\n`;
    case "contracts":
      return `export const moneyContractVersion = 1 as const;\n\nexport interface Money {\n  readonly amount: number;\n  readonly currency: string;\n}\n\nexport interface MoneyFormatter {\n  format(value: Money): string;\n}\n`;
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

function testFor(name, blueprint, distribution, examples) {
  const packageName = JSON.stringify(name);
  if (distribution === "source") {
    const assertion = examples ? {
      pure: "  expect(entry.formatMoney(12, \"USD\")).toMatch(/12\\.00/);\n",
      contracts: "  expect(entry.moneyContractVersion).toBe(1);\n",
      browser: "  expect(entry.createMoneyLabel(12, \"USD\")).toMatch(/12\\.00/);\n",
      node: "  expect(entry.createMoneyFormatter(\"USD\").format(12)).toMatch(/12\\.00/);\n",
      tooling: "  expect(entry.normalizePackageName(\" Money Tool \")).toBe(\"money-tool\");\n",
    }[blueprint] : "  expect(Object.keys(entry)).toEqual([]);\n";
    return `import { expect, test } from "vitest";\nimport * as entry from ${packageName};\n\ntest("${name} exposes its source public entry", () => {\n${assertion}});\n`;
  }
  const assertions = {
    pure: "  assert.match(entry.formatMoney(12, \"USD\"), /12\\.00/);\n",
    contracts: "  assert.equal(entry.moneyContractVersion, 1);\n",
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
  const files = [
    { path: "package.json", contents: `${JSON.stringify(packageManifest, null, 2)}\n` },
    { path: "tsconfig.json", contents: `${JSON.stringify(tsconfig, null, 2)}\n` },
    { path: "src/index.ts", contents: sourceFor(name, blueprint, examples) },
    { path: "tests/public-entry.test.mjs", contents: testFor(name, blueprint, distribution, examples) },
    { path: "README.md", contents: readme },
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
