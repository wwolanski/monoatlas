/*
 * @scenario-id monoatlas-analyzer-config-reference-boundaries
 * @targets package:analyzer
 * @scenario checks %s module references across layer and shared boundaries
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: checks %s module references across layer and shared boundaries
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createFixtureConfig } from "../../support/create-config.js";

let root!: string;
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const source = "client/src";
const layers = { domain: "business", application: "usecases", infrastructure: "adapters", ui: "ui", composition: "wiring" };
const files = ["app/main.js", "shared/http/client.js", "shared/ui/button.js", "shared/domain/value.js", "shared/lib/value.js", "features/cart/index.js",
  ...Object.values(layers).map((layer) => `features/cart/${layer}/value.js`)];
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-reference-boundaries-"));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "reference-boundaries-fixture", type: "module" }));
  for (const file of [...files, ...files.map((file) => file.replace(/\.js$/, ".ts"))]) {
    fs.mkdirSync(path.dirname(path.join(root, source, file)), { recursive: true });
    fs.writeFileSync(path.join(root, source, file), "export const value = 1;\n");
  }
  fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { allowJs: true, baseUrl: ".", paths: { "@/*": [`${source}/*`] } }, include: [`${source}/**/*`] }));
});

async function lint(from: string, to: string, rules = {}, statement = "import", version = 2) {
  const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: createFixtureConfig({ config: {
    root, architecture: { profile: "feature-layered", layers, version },
    featureNames: ["cart"],
    paths: { source, features: `${source}/features`, packages: null, tests: null, tsconfig: "tsconfig.json" },
    typescript: { manifest: [`${source}/**/*.ts`] }, rules,
  } }) });
  const specifier = to.startsWith("npm:") ? to.slice(4) : `@/${to}`;
  const statements: Record<string, string> = {
    export: `export { value } from '${specifier}';\n`,
    import: `import '${specifier}';\n`,
    type: `type Value = import('${specifier}').Value;\n`,
    require: `const value = require('${specifier}');\n`,
    "import-equals": `import value = require('${specifier}');\n`,
    "shadowed-require": `function require(value: string): string { return value; }\nconst value = require('${specifier}');\n`,
  };
  const [result] = await eslint.lintText(statements[statement], { filePath: path.join(root, source, from) });
  expect(result.messages.filter((message) => message.fatal)).toEqual([]);
  return result.messages.filter((message) => /^(?:BOUNDARY|API|PLACEMENT|PURITY|STATE|ARCH)-\d+:/.test(message.message));
}

describe("reference profile boundaries", () => {
  it.each(["type", "require", "import-equals"])("checks %s module references across layer and shared boundaries", async (statement) => {
    for (const [from, to, code] of [
      ["features/cart/business/value.ts", "features/cart/usecases/value.ts", "BOUNDARY-001"],
      ["shared/lib/value.ts", "features/cart/index.ts", "BOUNDARY-019"],
      ["shared/lib/value.ts", "app/main.ts", "BOUNDARY-020"],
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
    expect(await lint("features/cart/ui/value.js", "features/cart/adapters/value.js", {}, "import", 2))
      .toContainEqual(expect.objectContaining({ message: expect.stringContaining("BOUNDARY-006:") }));
    expect(await lint("features/cart/usecases/value.js", "shared/http/client.js", {}, "import", 2))
      .toContainEqual(expect.objectContaining({ message: expect.stringContaining("BOUNDARY-023:") }));
    expect(await lint("features/cart/wiring/value.js", "features/cart/adapters/value.js", {}, "import", 2)).toEqual([]);
  });
  it.each([
    ["business", "usecases", "BOUNDARY-001"], ["business", "adapters", "BOUNDARY-002"],
    ["business", "ui", "BOUNDARY-003"], ["usecases", "adapters", "BOUNDARY-004"],
    ["usecases", "ui", "BOUNDARY-005"], ["ui", "adapters", "BOUNDARY-006"],
    ["adapters", "ui", "BOUNDARY-009"], ["business", "wiring", "BOUNDARY-013"],
  ])("preserves %s -> %s boundary with custom names", async (from, to, code) => {
    expect(await lint(`features/cart/${from}/value.js`, `features/cart/${to}/value.js`)).toContainEqual(expect.objectContaining({ message: expect.stringContaining(`${code}:`) }));
  });
  it.each([
    ["features/cart/ui/value.js", "app/main.js", "BOUNDARY-021"],
    ["features/cart/wiring/value.js", "app/main.js", "BOUNDARY-021"],
    ["features/cart/business/value.js", "shared/http/client.js", "BOUNDARY-023"],
    ["features/cart/usecases/value.js", "shared/ui/button.js", "BOUNDARY-022"],
    ["features/cart/ui/value.js", "shared/http/client.js", "BOUNDARY-023"],
    ["shared/domain/value.js", "shared/ui/button.js", "BOUNDARY-022"],
    ["shared/lib/value.js", "shared/http/client.js", "BOUNDARY-023"],
  ])("rejects profile dependency %s -> %s with %s", async (from, to, code) => {
    expect(await lint(from, to)).toContainEqual(expect.objectContaining({ message: expect.stringContaining(`${code}:`) }));
  });
  it.each([
    ["features/cart/wiring/value.js", "features/cart/adapters/value.js"],
    ["features/cart/adapters/value.js", "shared/http/client.js"],
    ["features/cart/ui/value.js", "features/cart/usecases/value.js"],
    ["app/main.js", "features/cart/index.js"],
  ])("allows intended direction %s -> %s", async (from, to) => {
    expect(await lint(from, to)).toEqual([]);
  });
  it("honors severity and path exceptions for the new boundary rule", async () => {
    const from = "features/cart/ui/value.js";
    expect(await lint(from, "app/main.js", { "BOUNDARY-021": { severity: "warning" } })).toContainEqual(expect.objectContaining({ severity: 1 }));
    expect(await lint(from, "app/main.js", { "BOUNDARY-021": { exceptions: [`${source}/${from}`] } })).toEqual([]);
  });
  it.each(["shared/domain/value.js", "shared/lib/value.js", "shared/ui/button.js", "shared/http/client.js"])(
    "keeps shared rules and their controls independent in %s", async (from) => {
      for (const [code, target] of [["BOUNDARY-019", "features/cart/index.js"], ["BOUNDARY-020", "app/main.js"]]) {
        expect(await lint(from, target)).toEqual([
          expect.objectContaining({ message: expect.stringContaining(`${code}:`), severity: 2 }),
        ]);
        expect(await lint(from, target, { [code]: false })).toEqual([]);
        expect(await lint(from, target, { [code]: { severity: "warning" } })).toEqual([
          expect.objectContaining({ message: expect.stringContaining(`${code}:`), severity: 1 }),
        ]);
        expect(await lint(from, target, { [code]: { exceptions: [`${source}/${from}`] } })).toEqual([]);
      }
    },
  );
  it("keeps infrastructure private through JavaScript public APIs", async () => {
    expect(await lint("features/cart/index.js", "features/cart/adapters/value.js", {}, "export")).toContainEqual(expect.objectContaining({ message: expect.stringContaining("API-001:") }));
  });
  it.each(["axios", "ky", "@tanstack/query-core", "firebase/app"])("rejects recognized transport framework %s in domain", async (dependency) => {
    expect(await lint("features/cart/business/value.js", `npm:${dependency}`)).toContainEqual(expect.objectContaining({ message: expect.stringContaining("BOUNDARY-012:") }));
  });
});
