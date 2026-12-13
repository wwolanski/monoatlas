/*
 * @scenario-id monoatlas-analyzer-oxlint-consistent-type-imports
 * @targets package:analyzer
 * @scenario Preserves type import findings, fixes and decorator metadata.
 * @flow Compare the lint paths in projects with and without legacy decorator metadata.
 * @expect Reports and fixes agree with ESLint for the same project and options.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { oxlintConsistentTypeImportsRoute, oxlintConsistentTypeImportsRule } from "#src/features/analysis/infrastructure/eslint/oxlint-consistent-type-imports.js";
import { lintOwnerFiles } from "#src/features/analysis/infrastructure/eslint/oxlint-runner.js";
import { createOxlintProjectLookup } from "#src/features/analysis/infrastructure/eslint/oxlint-tsconfig.js";

import { typedConfig, type TypedConfig } from "./oxlint-parser.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function fixture(projectName = "tsconfig.json") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-oxlint-consistent-type-imports-"));
  roots.push(root);
  const source = path.join(root, "src");
  fs.mkdirSync(source, { recursive: true });
  const project = path.join(root, projectName);
  fs.writeFileSync(project, JSON.stringify({
    compilerOptions: { strict: true, experimentalDecorators: true, emitDecoratorMetadata: true },
    include: ["src/**/*.ts"],
  }));
  fs.writeFileSync(path.join(source, "types.ts"), "export class Foo {}\nexport function run() {}\n");
  return { root, project, source };
}

function config(project: string, root: string): TypedConfig[] {
  return [{
    files: ["**/*.ts"],
    languageOptions: {
      parser: typedConfig(project, root).languageOptions.parser,
      parserOptions: { project, tsconfigRootDir: root, ecmaVersion: "latest", sourceType: "module" },
    },
    plugins: typedConfig(project, root).plugins,
    rules: {
      "@typescript-eslint/consistent-type-imports": ["error", {
        prefer: "type-imports",
        fixStyle: "separate-type-imports",
      }],
    },
  }];
}

describe("Oxlint consistent-type-imports routing", () => {
  it("routes the AST rule through the JavaScript plugin", () => {
    const { root, project, source } = fixture();
    const eslintConfig = config(project, root);
    const effective = {
      languageOptions: eslintConfig[0].languageOptions,
      rules: eslintConfig[0].rules,
    };
    const file = path.join(source, "main.ts");
    fs.writeFileSync(file, "export const value = 1;\n");
    expect(oxlintConsistentTypeImportsRule(effective, "@typescript-eslint/consistent-type-imports", { file, root }))
      .toMatchObject({ target: "javascript", verifyWithEslintOnFinding: false });
    expect(oxlintConsistentTypeImportsRule(effective, "@typescript-eslint/no-explicit-any", { file, root })).toBeNull();
    expect(oxlintConsistentTypeImportsRule({ ...effective,
      rules: { ["@typescript-eslint/consistent-type-imports"]: "error" },
    }, "@typescript-eslint/consistent-type-imports", { file, root }))
      .toMatchObject({ target: "javascript" });
  });

  it.each(["tsconfig.json", "tsconfig.tools.json"])("preserves upstream findings and fixes with %s", async (projectName) => {
    const { root, project, source } = fixture(projectName);
    const mixed = path.join(source, "mixed.ts");
    fs.writeFileSync(mixed, [
      'import { Foo, run } from "./types";',
      "let item: Foo;",
      "run();",
      "export { item };",
    ].join("\n"));
    const decorated = path.join(source, "decorated.ts");
    fs.writeFileSync(decorated, [
      'import { Foo } from "./types";',
      "function dec(..._args: unknown[]) {}",
      "@dec",
      "export class Decorated { constructor(_value: Foo) {} }",
    ].join("\n"));
    const annotation = path.join(source, "annotation.ts");
    fs.writeFileSync(annotation, 'export type Alias = import("./types").Foo;\n');

    const input = { root,
      files: [mixed, decorated, annotation].map((file) => path.relative(root, file)),
      config: config(project, root), registry: {}, timeoutMs: 30_000 };
    const { results, execution } = await lintOwnerFiles(input);
    const upstream = await lintOwnerFiles({ ...input, eslintOnly: true });
    const findings = new Map([mixed, decorated, annotation].map((file) => [file,
      results.filter((result) => path.resolve(result.filePath) === file).flatMap(({ messages }) => messages)]));
    const mixedMessage = findings.get(mixed)?.find(({ ruleId }) => ruleId === "@typescript-eslint/consistent-type-imports");
    expect(mixedMessage).toMatchObject({ messageId: "someImportsAreOnlyTypes", fix: expect.any(Object) });
    expect(findings.get(decorated)?.filter(({ ruleId }) => ruleId === "@typescript-eslint/consistent-type-imports")).toEqual([]);
    expect(findings.get(annotation)?.find(({ ruleId }) => ruleId === "@typescript-eslint/consistent-type-imports"))
      .toMatchObject({ messageId: "noImportTypeAnnotations" });
    for (const { filePath, messages } of upstream.results) {
      const expected = messages.map(({ nodeType, ...message }) => {
        void nodeType;
        return { ...message, engine: "oxlint" };
      });
      expect(findings.get(filePath)).toEqual(expected);
    }
    expect(execution.some(({ executor }) => executor.provider === "oxlint")).toBe(true);
    expect(execution.some(({ fallback }) => fallback)).toBe(false);
  });

  it("falls back when the upstream parser controls project selection", () => {
    const { root, source } = fixture();
    const file = path.join(source, "main.ts");
    fs.writeFileSync(file, "export const value = 1;\n");
    const [base] = config(path.join(root, "tsconfig.json"), root);
    const eligible = { languageOptions: base.languageOptions, rules: base.rules };
    expect(oxlintConsistentTypeImportsRule({
      ...eligible,
      languageOptions: { ...base.languageOptions, parserOptions: { ...base.languageOptions.parserOptions, project: ["tsconfig.json"] } },
    }, "@typescript-eslint/consistent-type-imports", { file, root })).toBeNull();
    expect(oxlintConsistentTypeImportsRule({
      ...eligible,
      rules: { ...base.rules, "@typescript-eslint/consistent-type-imports": ["error", { prefer: "no-type-imports" }] },
    }, "@typescript-eslint/consistent-type-imports", { file, root }))
      .toMatchObject({ target: "javascript" });
    expect(oxlintConsistentTypeImportsRule({
      ...eligible,
      rules: { ...base.rules, "@typescript-eslint/consistent-type-imports": ["error", {
        prefer: "type-imports", fixStyle: "inline-type-imports", disallowTypeAnnotations: false,
      }] },
    }, "@typescript-eslint/consistent-type-imports", { file, root }))
      .toMatchObject({ target: "javascript" });

    const opaqueProject = { ...eligible, languageOptions: { ...base.languageOptions,
      parserOptions: { ...base.languageOptions.parserOptions, project: ["tsconfig.json"] } } };
    expect(oxlintConsistentTypeImportsRoute(opaqueProject, "@typescript-eslint/consistent-type-imports", {
      file, root, projectForFile: createOxlintProjectLookup(),
    })).toMatchObject({ route: null, reason: {
      code: "project-selection-not-standard", kind: "capability",
    } });

    const [standard] = config(path.join(root, "tsconfig.json"), root);
    expect(oxlintConsistentTypeImportsRoute({ languageOptions: standard.languageOptions, rules: standard.rules },
      "@typescript-eslint/consistent-type-imports", { file, root, projectForFile: createOxlintProjectLookup() }))
      .toMatchObject({ route: {
        target: "javascript", verifyWithEslintOnFinding: false,
      }, reason: null });
  });
});
