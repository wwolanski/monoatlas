/*
 * @scenario-id monoatlas-analyzer-config-module-alias-boundaries
 * @targets package:analyzer
 * @scenario checks %s dependencies using the configured resolver
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: checks %s dependencies using the configured resolver
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createFixtureConfig } from "../../support/create-config.js";

let root!: string;
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
let eslint!: ESLint;
const files = [
  "src/features/orders/index.ts",
  "src/features/orders/domain/value.ts",
  "src/features/orders/application/use-cases/consume.ts",
  "src/features/billing/composition/consume.ts",
  "src/features/billing/domain/value.test.ts",
];
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-module-aliases-"));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
    name: "module-aliases-fixture", type: "module",
  }));
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), "export const value = 1;\n");
  }
  fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({
    compilerOptions: {
      baseUrl: ".",
      paths: { "@/*": ["src/*"], "~orders/*": ["src/features/orders/*"] },
    },
    include: ["src/**/*.ts"],
  }));
  eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: createFixtureConfig({ config: {
      root,
      architecture: { profile: "feature-layered", version: 2 },
      paths: { source: "src", features: "src/features", packages: null, tests: null, tsconfig: "tsconfig.json" },
      typescript: { manifest: ["src/**/*.ts"] },
    } }),
  });
});

async function diagnostics(from: string, target: string, statement: string = "import") {
  const statements: Record<string, string> = {
    import: `import "${target}";\n`,
    require: `const value = require("${target}");\n`,
    "import-equals": `import value = require("${target}");\n`,
    type: `type Value = import("${target}").Value;\n`,
    shadowed: `function require(value: string): string { return value; }\nrequire("${target}");\n`,
  };
  const [result] = await eslint.lintText(statements[statement], { filePath: path.join(root, from) });
  expect(result.messages.filter((message) => message.fatal)).toEqual([]);
  return result.messages.filter((message) => /^(BOUNDARY|API|PLACEMENT|PURITY|STATE|TEST)-\d+:/.test(message.message));
}

describe("module boundaries through additional TypeScript path aliases", () => {
  it.each(["import", "require", "import-equals", "type"])(
    "checks %s dependencies using the configured resolver",
    async (statement) => {
      for (const [from, target, rule] of [
        ["src/features/billing/composition/consume.ts", "~orders/domain/value.js", "BOUNDARY-007"],
        ["src/features/orders/application/use-cases/consume.ts", "~orders/index.js", "BOUNDARY-016"],
        ["src/features/billing/domain/value.test.ts", "~orders/domain/value.js", "TEST-001"],
      ]) {
        expect(await diagnostics(from, target, statement)).toContainEqual(
          expect.objectContaining({ message: expect.stringContaining(`${rule}:`) }),
        );
      }
    },
  );

  it.each([
    ["src/features/billing/composition/consume.ts", "~orders/index.js"],
    ["src/features/orders/application/use-cases/consume.ts", "~orders/domain/value.js"],
    ["src/features/billing/domain/value.test.ts", "~orders/index.js"],
  ])("allows valid alias dependencies from %s to %s", async (from, target) => {
    expect(await diagnostics(from, target)).toEqual([]);
  });

  it("does not resolve strings passed to a locally declared require function", async () => {
    expect(await diagnostics(
      "src/features/billing/domain/value.test.ts", "~orders/domain/value.js", "shadowed",
    )).toEqual([]);
  });
});
