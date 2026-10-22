import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ESLint } from "eslint";
import { afterAll, describe, expect, it } from "vitest";
import { createConfig } from "../support/create-config.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-reference-boundaries-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "reference-boundaries-fixture", type: "module" }));
const source = "client/src";
const layers = { domain: "business", application: "usecases", infrastructure: "adapters", ui: "presentation", composition: "wiring" };
const files = ["app/main.js", "shared/http/client.js", "shared/ui/button.js", "shared/domain/value.js", "shared/lib/value.js", "features/cart/index.js",
  ...Object.values(layers).map((layer) => `features/cart/${layer}/value.js`)];
for (const file of [...files, ...files.map((file) => file.replace(/\.js$/, ".ts"))]) {
  fs.mkdirSync(path.dirname(path.join(root, source, file)), { recursive: true });
  fs.writeFileSync(path.join(root, source, file), "export const value = 1;\n");
}
fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { allowJs: true, baseUrl: ".", paths: { "@/*": [`${source}/*`] } }, include: [`${source}/**/*`] }));

async function lint(from, to, rules = {}, statement = "import", version = 2) {
  const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: createConfig({ config: {
    root, architecture: { profile: "feature-layered", layers, version },
    paths: { source, features: `${source}/features`, packages: null, tests: null, tsconfig: "tsconfig.json" },
    typescript: { manifest: [`${source}/**/*.ts`] }, rules,
  } }) });
  const specifier = to.startsWith("npm:") ? to.slice(4) : `@/${to}`;
  const statements = {
    export: `export { value } from '${specifier}';\n`,
    import: `import '${specifier}';\n`,
    type: `type Value = import('${specifier}').Value;\n`,
    require: `const value = require('${specifier}');\n`,
    "import-equals": `import value = require('${specifier}');\n`,
    "shadowed-require": `function require(value: string): string { return value; }\nconst value = require('${specifier}');\n`,
  };
  const [result] = await eslint.lintText(statements[statement], { filePath: path.join(root, source, from) });
  expect(result.messages.filter((message) => message.fatal)).toEqual([]);
  return result.messages.filter((message) => /^ARCH-\d+:/.test(message.message));
}

describe("reference profile boundaries", () => {
  it.each(["type", "require", "import-equals"])("checks %s module references across layer and shared boundaries", async (statement) => {
    for (const [from, to, code] of [
      ["features/cart/business/value.ts", "features/cart/usecases/value.ts", "ARCH-001"],
      ["shared/lib/value.ts", "features/cart/index.ts", "ARCH-024"],
      ["shared/lib/value.ts", "app/main.ts", "ARCH-025"],
    ]) {
      expect(await lint(from, to, {}, statement)).toContainEqual(
        expect.objectContaining({ message: expect.stringContaining(`${code}:`) }),
      );
    }
  });
  it("does not treat a locally bound require function as a module import", async () => {
    expect(await lint("features/cart/business/value.ts", "features/cart/usecases/value.ts", {}, "shadowed-require")).toEqual([]);
  });
  it("preserves layer and shared-transport boundaries under decision composition", async () => {
    expect(await lint("features/cart/presentation/value.js", "features/cart/adapters/value.js", {}, "import", 2))
      .toContainEqual(expect.objectContaining({ message: expect.stringContaining("ARCH-006:") }));
    expect(await lint("features/cart/usecases/value.js", "shared/http/client.js", {}, "import", 2))
      .toContainEqual(expect.objectContaining({ message: expect.stringContaining("ARCH-026:") }));
    expect(await lint("features/cart/wiring/value.js", "features/cart/adapters/value.js", {}, "import", 2)).toEqual([]);
  });
  it.each([
    ["business", "usecases", "ARCH-001"], ["business", "adapters", "ARCH-002"],
    ["business", "presentation", "ARCH-003"], ["usecases", "adapters", "ARCH-004"],
    ["usecases", "presentation", "ARCH-005"], ["presentation", "adapters", "ARCH-006"],
    ["adapters", "presentation", "ARCH-010"], ["business", "wiring", "ARCH-015"],
  ])("preserves %s -> %s boundary with custom names", async (from, to, code) => {
    expect(await lint(`features/cart/${from}/value.js`, `features/cart/${to}/value.js`)).toContainEqual(expect.objectContaining({ message: expect.stringContaining(`${code}:`) }));
  });
  it.each([
    ["features/cart/presentation/value.js", "app/main.js"],
    ["features/cart/wiring/value.js", "app/main.js"],
    ["features/cart/business/value.js", "shared/http/client.js"],
    ["features/cart/usecases/value.js", "shared/ui/button.js"],
    ["features/cart/presentation/value.js", "shared/http/client.js"],
    ["shared/domain/value.js", "shared/ui/button.js"],
    ["shared/lib/value.js", "shared/http/client.js"],
  ])("rejects profile dependency %s -> %s", async (from, to) => {
    expect(await lint(from, to)).toContainEqual(expect.objectContaining({ message: expect.stringContaining("ARCH-026:") }));
  });
  it.each([
    ["features/cart/wiring/value.js", "features/cart/adapters/value.js"],
    ["features/cart/adapters/value.js", "shared/http/client.js"],
    ["features/cart/presentation/value.js", "features/cart/usecases/value.js"],
    ["app/main.js", "features/cart/index.js"],
  ])("allows intended direction %s -> %s", async (from, to) => {
    expect(await lint(from, to)).toEqual([]);
  });
  it("honors severity and path exceptions for the new boundary rule", async () => {
    const from = "features/cart/presentation/value.js";
    expect(await lint(from, "app/main.js", { "ARCH-026": { severity: "warning" } })).toContainEqual(expect.objectContaining({ severity: 1 }));
    expect(await lint(from, "app/main.js", { "ARCH-026": { exceptions: [`${source}/${from}`] } })).toEqual([]);
  });
  it.each(["shared/domain/value.js", "shared/lib/value.js", "shared/ui/button.js", "shared/http/client.js"])(
    "keeps shared rules and their controls independent in %s", async (from) => {
      for (const [code, target] of [["ARCH-024", "features/cart/index.js"], ["ARCH-025", "app/main.js"]]) {
        expect(await lint(from, target)).toEqual([
          expect.objectContaining({ message: expect.stringContaining(`${code}:`), severity: 2 }),
        ]);
        expect(await lint(from, target, { [code]: false })).toEqual([]);
        expect(await lint(from, target, { [code]: { severity: "warning" } })).toEqual([
          expect.objectContaining({ message: expect.stringContaining(`${code}:`), severity: 1 }),
        ]);
        expect(await lint(from, target, { [code]: { exceptions: [`${source}/${from}`] } })).toEqual([]);
        expect(await lint(from, target, { "ARCH-026": false })).toEqual([
          expect.objectContaining({ message: expect.stringContaining(`${code}:`) }),
        ]);
      }
    },
  );
  it("keeps infrastructure private through JavaScript public APIs", async () => {
    expect(await lint("features/cart/index.js", "features/cart/adapters/value.js", {}, "export")).toContainEqual(expect.objectContaining({ message: expect.stringContaining("ARCH-008:") }));
  });
  it.each(["axios", "ky", "@tanstack/query-core", "firebase/app"])("rejects recognized transport framework %s in domain", async (dependency) => {
    expect(await lint("features/cart/business/value.js", `npm:${dependency}`)).toContainEqual(expect.objectContaining({ message: expect.stringContaining("ARCH-013:") }));
  });
});
