/*
 * @scenario-id monoatlas-oxlint-native-type-aware-routing
 * @targets package:analyzer
 * @scenario Native type-aware lint findings retain owner project semantics and ESLint metadata.
 * @flow Resolve typed owner configuration → route proven rules through Oxlint → enrich native positives with ESLint.
 * @expect Only matching typed projects use native rules, while ESLint preserves public message IDs, suggestions, and fixes.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import { afterEach, describe, expect, it } from "vitest";

import { applyRuleControls } from "#src/features/analysis/infrastructure/eslint/eslint-rule-controls.js";
import { lintOwnerFiles } from "#src/features/analysis/infrastructure/eslint/oxlint-runner.js";
import { createOxlintProjectLookup } from "#src/features/analysis/infrastructure/eslint/oxlint-tsconfig.js";
import { oxlintTypeAwareRoute, oxlintTypeAwareRule } from "#src/features/analysis/infrastructure/eslint/oxlint-type-aware.js";
import { adaptTypeScriptRuleConfig } from "#src/features/analysis/infrastructure/eslint/typescript-rule-adapter.js";
import { noFloatingPromises } from "#src/features/rules/domain/registry/typescript/no-floating-promises.js";
import { misusedPromiseMessages } from "#src/features/rules/domain/registry/typescript/no-misused-promises.js";

import { typedConfig, type TypedConfig } from "./oxlint-parser.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function fixture({ projectName = "tsconfig.json", include = ["src/**/*.ts"],
  compilerOptions = { strict: true, target: "ES2022" } }: { projectName?: string; include?: string[]; compilerOptions?: Record<string, unknown> } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-oxlint-types-"));
  roots.push(root);
  const project = path.join(root, projectName);
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  fs.writeFileSync(project, JSON.stringify({ compilerOptions, include }));
  const file = path.join(root, "src", "main.ts");
  fs.writeFileSync(file, "export const value = 1;\n");
  return { root, project, file };
}

const config = typedConfig;

describe("Oxlint type-aware routing", () => {
  it("routes only supported, no-fix, no-suggestion rules whose exact owned project includes the file", () => {
    const { root, project, file } = fixture();
    expect(oxlintTypeAwareRule(config(project, root), "@typescript-eslint/no-base-to-string",
      { file, root, registered: false })).toMatchObject({ target: "typescript/no-base-to-string", verifyWithEslintOnFinding: false });
    expect(oxlintTypeAwareRule(config(project, root), "@typescript-eslint/no-floating-promises",
      { file, root, registered: true })).toMatchObject({ target: "typescript/no-floating-promises", verifyWithEslintOnFinding: true });
    expect(oxlintTypeAwareRule(config(project, root), "@typescript-eslint/no-unnecessary-type-assertion",
      { file, root, registered: false })).toMatchObject({ target: "typescript/no-unnecessary-type-assertion", verifyWithEslintOnFinding: true });
  });

  it("keeps files on ESLint when tsconfig discovery or project membership differs", () => {
    const custom = fixture({ projectName: "typed-project.json" });
    expect(oxlintTypeAwareRule(config(custom.project, custom.root), "@typescript-eslint/no-base-to-string",
      { file: custom.file, root: custom.root, registered: false })).toBeNull();

    const excluded = fixture({ include: ["other/**/*.ts"] });
    expect(oxlintTypeAwareRule(config(excluded.project, excluded.root), "@typescript-eslint/no-base-to-string",
      { file: excluded.file, root: excluded.root, registered: false })).toBeNull();

    const baseUrl = fixture({ compilerOptions: { strict: true, baseUrl: "." } });
    expect(oxlintTypeAwareRule(config(baseUrl.project, baseUrl.root), "@typescript-eslint/no-base-to-string",
      { file: baseUrl.file, root: baseUrl.root, registered: false }))
      .toBeNull();
    expect(oxlintTypeAwareRoute(config(baseUrl.project, baseUrl.root), "@typescript-eslint/no-base-to-string",
      { file: baseUrl.file, root: baseUrl.root, registered: false, projectForFile: createOxlintProjectLookup() }))
      .toMatchObject({ route: null, reason: {
        code: "oxlint-tsconfig-baseUrl-unsupported", kind: "capability",
        message: expect.stringContaining("Option 'baseUrl' has been removed"),
      } });
  });

  it("keeps baseUrl alias await-thenable analysis on ESLint", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-oxlint-baseurl-alias-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    const project = path.join(root, "tsconfig.json");
    const imported = path.join(root, "src", "value.ts");
    const file = path.join(root, "src", "main.ts");
    fs.writeFileSync(project, JSON.stringify({ compilerOptions: {
      strict: true, target: "ES2022", baseUrl: ".", paths: { "@alias/*": ["src/*"] },
    }, include: ["src/**/*.ts"] }));
    fs.writeFileSync(imported, "export const value = 42;\n");
    fs.writeFileSync(file, 'import { value } from "@alias/value";\nawait value;\n');
    const selected = config(project, root);
    selected.files = ["**/*.ts"];
    selected.rules = { "@typescript-eslint/await-thenable": ["error"] };
    const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: [selected] });
    const results = await eslint.lintFiles([file]);
    expect(results.flatMap(({ messages }) => messages).map(({ ruleId }) => ruleId))
      .toContain("@typescript-eslint/await-thenable");

    fs.writeFileSync(project, JSON.stringify({ compilerOptions: {
      strict: true, target: "ES2022", paths: { "@alias/*": ["src/*"] },
    }, include: ["src/**/*.ts"] }));
    const standardRoute = oxlintTypeAwareRoute({ ...selected, languageOptions: selected.languageOptions },
      "@typescript-eslint/await-thenable", {
        file, root, registered: false, projectForFile: createOxlintProjectLookup(),
      });
    expect(standardRoute).toMatchObject({ route: {
      target: "typescript/await-thenable", verifyWithEslintOnFinding: true,
    }, reason: null });
    const standardResults = await eslint.lintFiles([file]);
    expect(standardResults.flatMap(({ messages }) => messages).map(({ ruleId }) => ruleId))
      .toContain("@typescript-eslint/await-thenable");
  });

  it("scopes parsed project membership to one lint plan", () => {
    const { root, project, file } = fixture();
    const selected = config(project, root);
    const projectForFile = createOxlintProjectLookup();
    expect(projectForFile(selected, file, root)).toBe(project);

    fs.writeFileSync(project, JSON.stringify({ compilerOptions: { strict: true }, files: [] }));
    expect(projectForFile(selected, file, root)).toBe(project);
    expect(createOxlintProjectLookup()(selected, file, root)).toBeNull();
  });

  it("resolves inherited TypeScript project membership", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-oxlint-types-extends-"));
    roots.push(root);
    const project = path.join(root, "tsconfig.json");
    const file = path.join(root, "src", "main.ts");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(path.join(root, "base.json"), JSON.stringify({ include: ["src/**/*.ts"] }));
    fs.writeFileSync(project, JSON.stringify({ extends: "./base.json", compilerOptions: { strict: true } }));
    fs.writeFileSync(file, "export const value = 1;\n");

    const projectForFile = createOxlintProjectLookup();
    expect(projectForFile(config(project, root), file, root)).toBe(project);
  });

  it("does not trust a project string when a parser program service takes precedence", () => {
    const { root, project, file } = fixture();
    const parser = config(project, root);
    parser.languageOptions.parserOptions.projectService = true;
    expect(oxlintTypeAwareRoute(parser, "@typescript-eslint/no-base-to-string", {
      file, root, registered: false, projectForFile: createOxlintProjectLookup(),
    })).toMatchObject({ route: null, reason: {
      code: "typescript-program-service-selection", kind: "capability",
    } });
  });

  it("explains why a typed rule needs ESLint and why positive findings are enriched", () => {
    const custom = fixture({ projectName: "typed-project.json" });
    const customRoute = oxlintTypeAwareRoute(config(custom.project, custom.root), "@typescript-eslint/no-base-to-string",
      { file: custom.file, root: custom.root, registered: false, projectForFile: createOxlintProjectLookup() });
    expect(customRoute).toMatchObject({ route: null, reason: {
      code: "project-selection-not-standard", kind: "capability",
    } });

    const standard = fixture();
    const selected = oxlintTypeAwareRoute(config(standard.project, standard.root), "@typescript-eslint/await-thenable",
      { file: standard.file, root: standard.root, registered: false, projectForFile: createOxlintProjectLookup() });
    expect(selected).toMatchObject({ route: {
      target: "typescript/await-thenable", verifyWithEslintOnFinding: true,
      verificationReason: { code: "upstream-diagnostic-contract" },
    }, reason: null });

    const configured = config(standard.project, standard.root);
    configured.rules = { "@typescript-eslint/await-thenable": ["error", { allowAny: true }] };
    expect(oxlintTypeAwareRoute(configured, "@typescript-eslint/await-thenable", {
      file: standard.file, root: standard.root, registered: false, projectForFile: createOxlintProjectLookup(),
    })).toMatchObject({ route: null, reason: { code: "unsupported-rule-options", kind: "capability" } });
  });

  it("routes documented native options and enriches only native no-floating-promises candidates", async () => {
    const { root, project, file } = fixture();
    fs.writeFileSync(file, [
      "declare function pending(): Promise<void>;",
      "void pending();",
      "pending();",
    ].join("\n"));
    const options = { ignoreVoid: false };
    expect(oxlintTypeAwareRoute({
      ...config(project, root),
      rules: { "@typescript-eslint/no-floating-promises": ["error", options] },
    }, "@typescript-eslint/no-floating-promises", {
      file, root, registered: true, projectForFile: createOxlintProjectLookup(),
    })).toMatchObject({ route: {
      target: "typescript/no-floating-promises", verifyWithEslintOnFinding: true,
    }, reason: null });

    const run = async (ignoreVoid: boolean) => lintOwnerFiles({ root, files: [file], registry: { typescript: { noFloatingPromises } },
      config: [{
        files: ["**/*.ts"],
        languageOptions: { ...config(project, root).languageOptions,
          parserOptions: { ...config(project, root).languageOptions.parserOptions,
            ecmaVersion: "latest", sourceType: "module" } },
        plugins: config(project, root).plugins,
        rules: { "@typescript-eslint/no-floating-promises": ["error", { ignoreVoid }] },
      }], timeoutMs: 30_000 });
    const ignored = await run(true);
    const checked = await run(false);
    const ignoredMessages = ignored.results.flatMap(({ messages }) => messages)
      .filter(({ ruleId }) => ruleId === "@typescript-eslint/no-floating-promises");
    const checkedMessages = checked.results.flatMap(({ messages }) => messages)
      .filter(({ ruleId }) => ruleId === "@typescript-eslint/no-floating-promises");
    expect(ignoredMessages).toHaveLength(1);
    expect(ignoredMessages[0].messageId).toBe("floatingVoid");
    expect(checkedMessages).toHaveLength(2);
    expect(checkedMessages.map(({ messageId }) => messageId)).toEqual([
      "floating", "floating",
    ]);
    for (const result of [ignored, checked]) {
      expect(result.execution).toContainEqual(expect.objectContaining({
        executor: { provider: "oxlint", integration: "command", rule: "oxlint" }, status: "completed",
      }));
      expect(result.execution).toContainEqual(expect.objectContaining({
        executor: { provider: "eslint", integration: "fallback", rule: "eslint-fallback" },
        fallback: expect.objectContaining({ rules: ["@typescript-eslint/no-floating-promises"] }),
      }));
    }
  });

  it("routes the fixed switch exhaustiveness contract to Oxlint's typed engine and reports missing union cases", async () => {
    const { root, project, file } = fixture();
    const options = {
      allowDefaultCaseForExhaustiveSwitch: true,
      considerDefaultExhaustiveForUnions: false,
      requireDefaultForNonUnion: false,
    };
    fs.writeFileSync(file, [
      'type Layout = "wide" | "compact";',
      "export function label(layout: Layout): string {",
      "  switch (layout) {",
      '    case "wide": return "wide";',
      "  }",
      "}",
    ].join("\n"));
    const typed = config(project, root);
    typed.files = ["**/*.ts"];
    typed.rules = { "@typescript-eslint/switch-exhaustiveness-check": ["error", options] };
    expect(oxlintTypeAwareRoute(typed, "@typescript-eslint/switch-exhaustiveness-check", {
      file, root, registered: false, projectForFile: createOxlintProjectLookup(),
    })).toMatchObject({ route: {
      target: "typescript/switch-exhaustiveness-check", verifyWithEslintOnFinding: true,
    }, reason: null });

    const eslint = await lintOwnerFiles({ root, files: [file], config: [typed], registry: {}, eslintOnly: true });
    expect(eslint.results.flatMap(({ messages }) => messages)).toEqual(expect.arrayContaining([
      expect.objectContaining({ message: expect.stringMatching(/compact/u) }),
    ]));
    const result = await lintOwnerFiles({ root, files: [file], config: [typed], registry: {}, timeoutMs: 30_000 });
    expect(result.errors).toEqual([]);
    expect(result.results.flatMap(({ messages }) => messages)).toEqual(expect.arrayContaining([
      expect.objectContaining({ message: expect.stringMatching(/compact/u) }),
    ]));
  });

  it("routes default no-misused-promises findings through ESLint enrichment and rejects mismatched options", async () => {
    const { root, project, file } = fixture();
    expect(oxlintTypeAwareRule(config(project, root), "@typescript-eslint/no-misused-promises",
      { file, root, registered: true, hasMessageIds: true })).toMatchObject({
      target: "typescript/no-misused-promises", verifyWithEslintOnFinding: true,
    });
    const configured = config(project, root);
    configured.rules = { "@typescript-eslint/no-misused-promises": ["error", { checksConditionals: false }] };
    expect(oxlintTypeAwareRule(configured, "@typescript-eslint/no-misused-promises",
      { file, root, registered: true, hasMessageIds: true })).toMatchObject({
      target: "typescript/no-misused-promises", verifyWithEslintOnFinding: true,
    });
    const differingChannels = config(project, root);
    differingChannels.rules = {
      "@typescript-eslint/no-misused-promises": ["error", { checksConditionals: false }],
      "@typescript-eslint/no-misused-promises--monoatlas-warning": ["warn", { checksSpreads: false }],
    };
    expect(oxlintTypeAwareRoute(differingChannels, "@typescript-eslint/no-misused-promises",
      { file, root, registered: true, hasMessageIds: true })).toMatchObject({
      route: null, reason: { code: "no-misused-promises-channel-options-conflict", kind: "capability" },
    });

    fs.writeFileSync(file, [
      "declare const condition: Promise<boolean>;",
      "if (condition) {}",
      "[1].filter(async () => true);",
      "const object = { ...condition };",
      "const acceptsVoid: (callback: () => void) => void = () => {};",
      "acceptsVoid(async () => {});",
      "if (true) {}",
      "[1].filter((value) => Boolean(value));",
      "const ordinary = { ...{ value: 1 } };",
      "acceptsVoid(() => {});",
      "export { object };",
    ].join("\n"));
    const typed = config(project, root);
    const baseConfig: TypedConfig[] = [{
      files: ["**/*.ts"], languageOptions: { ...typed.languageOptions,
        parserOptions: { ...typed.languageOptions.parserOptions, ecmaVersion: "latest", sourceType: "module" } },
      plugins: typed.plugins,
      rules: { "@typescript-eslint/no-misused-promises": "error" },
    }];
    const registry = { typescript: misusedPromiseMessages };
    const { results, execution } = await lintOwnerFiles({ root, files: [file], config: baseConfig, registry, timeoutMs: 30_000 });
    const messages = results.flatMap(({ messages: findings }) => findings);
    expect(messages.map(({ messageId }) => messageId).sort()).toEqual([
      "conditional", "predicate", "spread", "voidReturnArgument",
    ].sort());
    expect(execution).toContainEqual(expect.objectContaining({
      executor: { provider: "oxlint", integration: "command", rule: "oxlint" }, status: "completed",
    }));

    const ruleControls = { "TYPESCRIPT-004": { severity: "warning" }, "TYPESCRIPT-006": false };
    const adapted = adaptTypeScriptRuleConfig(baseConfig, { root, ruleControls });
    const controlled = applyRuleControls(adapted.config, ruleControls, registry, root);
    const selected = { ...baseConfig[0], rules: {
      "@typescript-eslint/no-misused-promises": [2],
      "@typescript-eslint/no-misused-promises--monoatlas-warning": [1],
    } };
    expect(oxlintTypeAwareRule(selected, "@typescript-eslint/no-misused-promises--monoatlas-warning",
      { file, root, registered: true, hasMessageIds: true })).toMatchObject({
      target: "typescript/no-misused-promises", verifyWithEslintOnFinding: true,
    });
    const params = { root, files: [file], config: controlled, registry, ruleControls, timeoutMs: 30_000 };
    const [hybrid, eslint] = await Promise.all([
      lintOwnerFiles(params), lintOwnerFiles({ ...params, eslintOnly: true }),
    ]);
    expect(hybrid.results[0].messages).toEqual(eslint.results[0].messages);
    expect(hybrid.results[0].messages).toContainEqual(expect.objectContaining({ messageId: "TYPESCRIPT-004::conditional", severity: 1 }));
    expect(hybrid.results[0].messages).toHaveLength(3);
  });

  it("uses native type-aware findings to select ESLint enrichment and retains fix metadata", async () => {
    const { root, project, file } = fixture();
    fs.writeFileSync(file, [
      "Promise.resolve();",
      "async function example() {",
      "  await 1;",
      "  const value: string = 'ready';",
      "  value!;",
      "}",
      "export { example };",
    ].join("\n"));
    const configWithRules: TypedConfig[] = [{
      files: ["**/*.ts"],
      languageOptions: { ...config(project, root).languageOptions, parserOptions: {
        ...config(project, root).languageOptions.parserOptions, ecmaVersion: "latest", sourceType: "module",
      } },
      plugins: config(project, root).plugins,
      rules: {
        "@typescript-eslint/no-floating-promises": "error",
        "@typescript-eslint/await-thenable": "error",
        "@typescript-eslint/no-unnecessary-type-assertion": "error",
      },
    }];
    const { results, execution } = await lintOwnerFiles({ root, files: [file], config: configWithRules,
      registry: { typescript: { noFloatingPromises } }, timeoutMs: 30_000 });
    const messages = results.flatMap(({ messages: findings }) => findings);
    expect(messages.map(({ ruleId }) => ruleId).sort()).toEqual([
      "@typescript-eslint/await-thenable", "@typescript-eslint/no-floating-promises",
      "@typescript-eslint/no-unnecessary-type-assertion",
    ].sort());
    expect(messages.find(({ ruleId }) => ruleId === "@typescript-eslint/no-floating-promises"))
      .toMatchObject({ messageId: "floatingVoid", suggestions: expect.any(Array) });
    expect(messages.find(({ ruleId }) => ruleId === "@typescript-eslint/await-thenable"))
      .toMatchObject({ messageId: "await", suggestions: expect.any(Array) });
    expect(messages.find(({ ruleId }) => ruleId === "@typescript-eslint/no-unnecessary-type-assertion"))
      .toMatchObject({ messageId: "unnecessaryAssertion", fix: expect.any(Object) });
    expect(execution).toContainEqual(expect.objectContaining({
      executor: { provider: "oxlint", integration: "command", rule: "oxlint" }, status: "completed",
    }));
  });

  it("keeps Vitest-specific unsafe-assignment and unbound-method context through native-first verification", async () => {
    const { root, project, file: production } = fixture();
    const testFile = path.join(root, "src/example.test.ts");
    fs.symlinkSync(path.join(process.cwd(), "node_modules"), path.join(root, "node_modules"), "junction");
    fs.writeFileSync(production, [
      "class Service { send(this: Service): void {} }",
      "const service = new Service();",
      "const detached = service.send;",
      "declare const arbitrary: any;",
      "const assigned: string = arbitrary;",
      "export { detached, assigned };",
    ].join("\n"));
    fs.writeFileSync(testFile, [
      'import { expect as assert } from "vitest";',
      "class Service { send(this: Service): void {} }",
      "const service = new Service();",
      "declare const received: { label: string };",
      "assert(received).toMatchObject({ label: assert.any(String) });",
      "assert(service.send).toHaveBeenCalled();",
    ].join("\n"));
    const adapted = adaptTypeScriptRuleConfig([{
      files: ["**/*.ts"],
      languageOptions: { parser: typedConfig(project, root).languageOptions.parser, parserOptions: {
        project, tsconfigRootDir: root, ecmaVersion: "latest", sourceType: "module",
      } },
      plugins: typedConfig(project, root).plugins,
      rules: { "@typescript-eslint/no-unsafe-assignment": "error", "@typescript-eslint/unbound-method": "error" },
    }], { root });
    const { results, execution } = await lintOwnerFiles({ root, files: [production, testFile],
      config: adapted.config, registry: {}, timeoutMs: 30_000 });
    const findings = new Map(results.map(({ filePath, messages }) => [path.resolve(filePath), messages]));
    expect(findings.get(production)?.filter(({ ruleId }) => ruleId === "@typescript-eslint/no-unsafe-assignment"))
      .toHaveLength(1);
    expect(findings.get(production)?.filter(({ ruleId }) => ruleId === "@typescript-eslint/unbound-method"))
      .toHaveLength(1);
    expect(findings.get(testFile)?.filter(({ ruleId }) =>
      ["@typescript-eslint/no-unsafe-assignment", "@typescript-eslint/unbound-method"].includes(ruleId ?? ""))).toEqual([]);
    expect(execution).toContainEqual(expect.objectContaining({
      executor: { provider: "oxlint", integration: "command", rule: "oxlint" }, status: "completed",
    }));
  });
});
