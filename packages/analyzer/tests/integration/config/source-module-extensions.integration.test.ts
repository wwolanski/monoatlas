/*
 * @scenario-id monoatlas-analyzer-config-source-module-extensions
 * @targets package:analyzer
 * @scenario applies core JavaScript rules to MJS and preserves module parsing
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: applies core JavaScript rules to MJS and preserves module parsing
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { eslintConfigForFile } from "#tests/support/eslint-config.js";

import { createFixtureConfig } from "../../support/create-config.js";

let root!: string;
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
let eslint!: ESLint;
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-module-extensions-"));
  fs.writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ name: "module-extension-fixture", type: "module" }),
  );
  fs.writeFileSync(
    path.join(root, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext" },
      include: ["src/**/*"],
    }),
  );
  for (const extension of ["cjs", "mjs", "cts", "mts"]) {
    const file = path.join(root, "src", `module.${extension}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "export {};\n");
  }
  eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: createFixtureConfig({
      config: {
        root,
        paths: {
          source: "src",
          features: null,
          packages: null,
          tests: null,
          tsconfig: "tsconfig.json",
        },
        typescript: {
          manifest: ["src/**/*.mts", "src/**/*.cts"],
          projects: ["tsconfig.json"],
          lintProject: "tsconfig.json",
          defaultProjectFiles: [],
        },
      },
    }),
  });
});

async function lint(extension: string, source: string) {
  const filePath = path.join(root, "src", `module.${extension}`);
  fs.writeFileSync(filePath, `${source}\n`);
  const [result] = await eslint.lintText(source, { filePath });
  return result.messages;
}

describe("source module extensions receive matching ESLint contracts", () => {
  it("applies core JavaScript rules to MJS and preserves module parsing", async () => {
    const config = await eslintConfigForFile(eslint, "src/module.mjs");
    expect(config.languageOptions).toHaveProperty("sourceType", "module");
    expect(config.languageOptions).toHaveProperty("parserOptions.ecmaFeatures.jsx", true);
    expect(config.rules["no-debugger"][0]).toBe(2);
    expect(config.rules["react/no-find-dom-node"][0]).toBe(2);

    const messages = await lint("mjs", "debugger; export const value = 1;");
    expect(messages.map(({ ruleId }) => ruleId)).toContain("no-debugger");
    const reactMessages = await lint(
      "mjs",
      'import * as ReactDOM from "react-dom"; export function lookup(node) { return ReactDOM.findDOMNode(node); }',
    );
    expect(reactMessages.map(({ ruleId }) => ruleId)).toContain("react/no-find-dom-node");
    const validReactMessages = await lint(
      "mjs",
      'import * as ReactDOM from "react-dom"; export function render(node, container) { return ReactDOM.createPortal(node, container); }',
    );
    expect(validReactMessages.map(({ ruleId }) => ruleId)).not.toContain("react/no-find-dom-node");
  });

  it("applies core JavaScript rules to CJS without forcing module syntax", async () => {
    const config = await eslintConfigForFile(eslint, "src/module.cjs");
    expect(config.languageOptions).toHaveProperty("sourceType", "commonjs");
    expect(config.languageOptions).toHaveProperty("parserOptions");
    expect(config.languageOptions).not.toHaveProperty("parserOptions.ecmaFeatures.jsx", true);
    expect(config.rules["no-debugger"][0]).toBe(2);
    expect(config.rules["no-with"][0]).toBe(2);
    expect(config.rules["react/no-find-dom-node"][0]).toBe(2);

    const messages = await lint(
      "cjs",
      'const path = require("node:path"); var value = 1; delete value; with (value) { debugger; } module.exports = path.sep + value;',
    );
    expect(messages.map(({ ruleId }) => ruleId)).toEqual(
      expect.arrayContaining(["no-debugger", "no-delete-var", "no-with"]),
    );
    expect(messages.some(({ fatal }) => fatal)).toBe(false);
    expect(messages.map(({ ruleId }) => ruleId)).not.toContain("no-undef");
  });

  it.each(["mts", "cts"])("applies TypeScript and local type checks to .%s when included in the manifest", async (extension) => {
    const config = await eslintConfigForFile(eslint, `src/module.${extension}`);
    expect(config.rules["@typescript-eslint/no-explicit-any"][0]).toBe(2);
    expect(config.rules["local/type-files-only"][0]).toBe(2);
    expect(config.rules["monoatlas-react-hooks/rules-of-hooks"][0]).toBe(2);
    expect(config.rules["react/prop-types"][0]).toBe(0);

    const messages = await lint(
      extension,
      'import { useEffect } from "react"; export function Component({ enabled }: { enabled: boolean }): null { const value: any = 1; if (enabled) useEffect(() => {}, []); return null; } export { value };',
    );
    expect(messages.map(({ ruleId }) => ruleId)).toContain("@typescript-eslint/no-explicit-any");
    expect(messages.map(({ ruleId }) => ruleId)).toContain("monoatlas-react-hooks/rules-of-hooks");
    expect(messages.map(({ ruleId }) => ruleId)).not.toContain("react/prop-types");
    expect(messages.some(({ fatal }) => fatal)).toBe(false);
    const validMessages = await lint(
      extension,
      'import { useEffect } from "react"; export function Component({ enabled }: { enabled: boolean }): null { useEffect(() => {}, [enabled]); return null; }',
    );
    expect(validMessages.map(({ ruleId }) => ruleId)).not.toContain("monoatlas-react-hooks/rules-of-hooks");
    expect(validMessages.map(({ ruleId }) => ruleId)).not.toContain("react/prop-types");
  });
});
