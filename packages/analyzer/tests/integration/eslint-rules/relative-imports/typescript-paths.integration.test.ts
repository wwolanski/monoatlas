/*
 * @scenario-id monoatlas-analyzer-eslint-rules-relative-imports-typescript-paths
 * @targets package:analyzer
 * @scenario checks emitted extensions on mapped aliases, including unresolved local imports
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: checks emitted extensions on mapped aliases, including unresolved local imports
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterEach, describe, expect, it } from "vitest";

import { explicitPortDependencyRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/explicit-port-dependencies.js";
import relativeImportExtension from "#src/features/analysis/infrastructure/eslint/rules/relative-imports/relative-import-extension.js";

import { eslintPlugin } from "../eslint-compat.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-eslint-ts-paths-"));
  roots.push(root);
  const write = (file: string, contents: string) => {
    const filename = path.join(root, file);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, contents);
    return filename;
  };
  write("tsconfig.json", JSON.stringify({ compilerOptions: { paths: { "@admin/*": ["./src/*"] } } }));
  write("src/features/orders/application/ports/order-port.ts", "export interface OrderPort { load(): void }\n");
  write("src/features/orders/application/use-cases/load.ts", "export const load = () => {};\n");
  const filename = write("src/features/orders/infrastructure/adapters/store.ts", "export {};\n");
  const settings = { root, alias: "@client/src", paths: { source: "src", features: "src/features" },
    architecture: { version: 2, extensions: { "ports-and-adapters": true } } };
  return (code: string, rule: string) => new Linter({ cwd: root }).verify(code, [{
    files: ["**/*.ts"], languageOptions: { parser: tseslint.parser },
    settings: { monoatlas: settings },
    plugins: { local: eslintPlugin({ "relative-import-extension": relativeImportExtension, ...explicitPortDependencyRules }) },
    rules: { [`local/${rule}`]: "error" },
  }], { filename });
}

describe("custom ESLint checks with application TypeScript aliases", () => {
  it("checks emitted extensions on mapped aliases, including unresolved local imports", () => {
    const lint = fixture();
    const rule = "relative-import-extension";
    expect(lint('import "@admin/features/orders/application/ports/order-port.js";', rule)).toEqual([]);
    expect(lint('import "@scope/package";', rule)).toEqual([]);
    for (const specifier of ["@admin/features/orders/application/ports/order-port", "@admin/missing"]) {
      expect(lint(`import "${specifier}";`, rule)).toMatchObject([{ messageId: "missingExtension" }]);
    }
  });

  it("enforces port boundaries on mapped aliases instead of treating them as external", () => {
    const lint = fixture();
    const rule = "explicit-port-dependencies";
    expect(lint('import type { OrderPort } from "@admin/features/orders/application/ports/order-port.js";', rule)).toEqual([]);
    expect(lint('import { load } from "@admin/features/orders/application/use-cases/load.js";', rule))
      .toMatchObject([{ messageId: "violation" }]);
  });

  it("checks emitted extensions using the importing owner's TypeScript paths", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-eslint-owner-paths-"));
    roots.push(root);
    const write = (file: string, contents: string) => {
      const filename = path.join(root, file);
      fs.mkdirSync(path.dirname(filename), { recursive: true });
      fs.writeFileSync(filename, contents);
      return filename;
    };
    write("apps/client/tsconfig.json", JSON.stringify({ compilerOptions: {
      baseUrl: ".", paths: { "@client/*": ["./src/*"] },
    } }));
    write("apps/admin/tsconfig.json", JSON.stringify({ compilerOptions: {
      baseUrl: ".", paths: { "@admin/*": ["./src/*"] },
    } }));
    const clientImporter = write("apps/client/src/features/orders/view.ts", "export {};");
    const adminImporter = write("apps/admin/src/features/orders/view.ts", "export {};");
    write("apps/client/src/features/orders/model.ts", "export const clientModel = true;");
    write("apps/admin/src/features/orders/model.ts", "export const adminModel = true;");
    const rule = "relative-import-extension";
    const lint = (filename: string, specifier: string) => new Linter({ cwd: root }).verify(
      `import "${specifier}";`, [{
        files: ["**/*.ts"], languageOptions: { parser: tseslint.parser },
        settings: { monoatlas: { root, alias: "@", paths: { source: ".", features: null } } },
        plugins: { local: eslintPlugin({ [rule]: relativeImportExtension }) },
        rules: { [`local/${rule}`]: "error" },
      }], { filename },
    );

    expect(lint(clientImporter, "@client/features/orders/model.js")).toEqual([]);
    expect(lint(adminImporter, "@admin/features/orders/model.js")).toEqual([]);
    expect(lint(clientImporter, "@client/features/orders/model")).toMatchObject([{ messageId: "missingExtension" }]);
    expect(lint(adminImporter, "@admin/features/orders/model")).toMatchObject([{ messageId: "missingExtension" }]);
  });
});
