import { Linter } from "eslint";
import { describe, expect, it } from "vitest";

import { inspectEslintRule } from "#src/features/analysis/composition/operations/rule-inspection.js";
import { lintDiagnostics } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.js";
import type { FileResult, Registry } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.types.js";
import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

type LintMessage = FileResult["messages"][number];

const executor = "example/shared-selector-check";
const sharedDefinition = (code: string, messageIds?: string[]) => defineMessage({
  code, summary: "Preserve the selector contract.",
  reason: "Selectors must leave shared state unchanged.", fix: "Derive a copy.",
  executors: [{ provider: "example", integration: "custom-eslint-rule", rule: executor,
    ...(messageIds ? { messageIds } : {}) }],
});
const registry = { example: {
  effect: sharedDefinition("PURITY-901", ["effect"]),
  mutation: sharedDefinition("PURITY-902", ["mutation"]),
} };
const message = (overrides: Partial<LintMessage> = {}): LintMessage => ({
  ruleId: executor, messageId: "effect", severity: 2, line: 4, column: 2,
  message: "PURITY-902: human prose does not identify the rule.", ...overrides,
});
const normalize = (messages: LintMessage[], definitions: Registry = registry) => lintDiagnostics([
  { filePath: "/repo/src/selector.js", messages },
], { kind: "eslint", root: "/repo", registry: definitions });

describe("structured lint diagnostic mapping", () => {
  it("uses messageId to distinguish rules sharing an executor", () => {
    expect(normalize([message(), message({ messageId: "mutation", message: "PURITY-901: mismatched prose" })])
      .map(({ ruleId }) => ruleId)).toEqual(["PURITY-901", "PURITY-902"]);
  });

  it("maps the ESLint core no-control-regex diagnostic through the rule registry", () => {
    const messages = new Linter().verify(String.raw`const input = /[\x00-\x1f]/;`, {
      rules: { "no-control-regex": "error" },
    });
    expect(messages[0]).toMatchObject({ ruleId: "no-control-regex", messageId: "unexpected", severity: 2 });
    const [diagnostic] = lintDiagnostics([{
      filePath: "/repo/scripts/log-parser.mts",
      messages,
    }], { kind: "eslint", root: "/repo", registry: lintMessageRegistry });

    expect(diagnostic).toMatchObject({
      ruleId: "QUALITY-002",
      provider: { id: "eslint", rule: "no-control-regex" },
      location: { file: "scripts/log-parser.mts", line: 1, column: 15 },
      evidence: { messageId: "unexpected" },
      severity: "error",
    });
  });

  it("keeps ordinary upstream findings as located extras with provider identity", () => {
    const messages = new Linter().verify(String.raw`const escaped = "\_";`, {
      rules: { "no-useless-escape": "error" },
    });
    expect(messages[0]).toMatchObject({ ruleId: "no-useless-escape", severity: 2 });
    const [diagnostic] = lintDiagnostics([{
      filePath: "/repo/src/escape.js",
      messages,
    }], { kind: "eslint", root: "/repo", registry: lintMessageRegistry });
    expect(diagnostic).toMatchObject({
      ruleId: "no-useless-escape",
      provider: { id: "eslint", rule: "no-useless-escape" },
      location: { file: "src/escape.js", line: 1 },
      message: expect.stringContaining("Unnecessary escape"),
    });

    const [typescriptExtra] = normalize([message({
      ruleId: "@typescript-eslint/unbound-method",
      messageId: "unboundWithoutThisAnnotation",
      message: "Avoid extracting an unbound method.",
    })], lintMessageRegistry);
    expect(typescriptExtra).toMatchObject({
      ruleId: "@typescript-eslint/unbound-method",
      provider: { id: "typescript-eslint", rule: "@typescript-eslint/unbound-method" },
      location: { file: "src/selector.js", line: 4, column: 2 },
    });
  });

  it("inspects upstream rule metadata without inventing MonoAtlas controls", () => {
    const inspection = inspectEslintRule("@typescript-eslint/unbound-method");
    expect(inspection).toMatchObject({
      apiVersion: "monoatlas.provider-rule-inspection/v1",
      rule: {
        id: "@typescript-eslint/unbound-method",
        executorRuleId: "@typescript-eslint/unbound-method",
        description: expect.any(String),
      },
      provider: { id: "typescript-eslint", version: expect.any(String) },
      publicRuleIds: [],
      configuration: { controlsSupported: false },
    });
    expect(inspectEslintRule("import-x/no-unresolved")).toMatchObject({
      rule: { id: "import-x/no-unresolved" },
      provider: { id: "eslint-plugin-import-x", version: expect.any(String) },
    });
    expect(inspectEslintRule("no-control-regex").publicRuleIds).toEqual(["QUALITY-002"]);
    expect(() => inspectEslintRule("@typescript-eslint/unknown-rule")).toThrow(/Unknown ESLint provider rule/);
    expect(() => inspectEslintRule("UNKNOWN-999")).toThrow(/Unknown ESLint provider rule/);
  });

  it("rejects unknown MonoAtlas executor diagnostics", () => {
    expect(() => normalize([message({ ruleId: "local/not-registered", messageId: "violation" })]))
      .toThrow(/Unmapped MonoAtlas ESLint executor/);
  });

  it("treats a missing configured ESLint rule as an execution failure, not a finding", () => {
    const messages = new Linter({ configType: "eslintrc" }).verify("const value = 1;", {
      parserOptions: { ecmaVersion: 2022 },
      rules: { "no-such-rule": "error" },
    });
    expect(messages[0].ruleId).toBe("no-such-rule");
    expect(messages[0]).not.toHaveProperty("messageId");
    expect(messages[0]).not.toHaveProperty("fatal");
    expect(() => lintDiagnostics([{
      filePath: "/repo/src/main.js",
      messages,
    }], { kind: "eslint", root: "/repo", registry: lintMessageRegistry }))
      .toThrow(/Unknown ESLint provider rule no-such-rule/);
  });

  it("preserves fatal parser errors for operational handling without provider lookup", () => {
    const messages = new Linter().verify("const value = ;", {
      rules: { "no-unused-vars": "error" },
    });
    expect(messages[0]).toMatchObject({ ruleId: null, fatal: true, message: expect.stringContaining("Parsing error") });
    const [diagnostic] = lintDiagnostics([{
      filePath: "/repo/src/main.js",
      messages,
    }], { kind: "eslint", root: "/repo", registry: lintMessageRegistry });
    expect(diagnostic).toMatchObject({
      ruleId: "eslint/parsing-error",
      provider: { id: "eslint", rule: "parsing" },
      location: { file: "src/main.js" },
      evidence: { fatal: true },
      message: expect.stringContaining("Parsing error"),
    });
  });

  it("rejects an ambiguous shared executor instead of choosing the first definition", () => {
    const ambiguous = { example: {
      first: sharedDefinition("PURITY-901"), second: sharedDefinition("PURITY-902"),
    } };
    expect(() => normalize([message()], ambiguous)).toThrow(TypeError);
    expect(() => normalize([message()], ambiguous)).toThrow(/Ambiguous.*example\/shared-selector-check/);
  });

  it.each([undefined, "unknown"])("rejects an unmapped messageId: %s", (messageId) => {
    expect(() => normalize([message({ messageId })])).toThrow(TypeError);
  });

  it("preserves the actual automatic fix and suggested edits as evidence", () => {
    const fix: Linter.LintMessage["fix"] = { range: [10, 20], text: "copy.items" };
    const suggestions: Linter.LintMessage["suggestions"] = [{ messageId: "copy", desc: "Derive a copy", fix: { range: [5, 9], text: "[...state.items]" } }];
    const [diagnostic] = normalize([message({ fix, suggestions })]);
    expect(diagnostic).toMatchObject({
      ruleId: "PURITY-901", location: { file: "src/selector.js", line: 4, column: 2 },
      fix: { available: true, automatic: true }, evidence: { messageId: "effect", fix, suggestions },
    });
    expect(normalize([message({ suggestions })])[0].fix).toEqual({ available: true, automatic: false });
  });

  it("applies severity to each public requirement sharing an ESLint executor", () => {
    const diagnostics = lintDiagnostics([{ filePath: "/repo/src/selector.js", messages: [
      message(), message({ messageId: "mutation", severity: 1 }),
    ] }], {
      kind: "eslint", root: "/repo", registry,
      ruleControls: { "PURITY-901": { severity: "info" }, "PURITY-902": { severity: "error" } },
    });
    expect(diagnostics.map(({ ruleId, severity }) => [ruleId, severity]))
      .toEqual([["PURITY-901", "info"], ["PURITY-902", "error"]]);
  });

  it("rejects native diagnostics missing required template data", () => {
    const definition = defineMessage({
      code: "PURITY-903", reason: "Mutating the input changes shared state.", fix: "Derive a copy.", summary: "Input {{name}} must stay unchanged.",
      executors: [{ provider: "example", integration: "repository-check", rule: "native-selector" }],
    });
    const native = (record: {code: string; file?: string; name?: string}) => lintDiagnostics({ diagnostics: [record] }, {
      kind: "native-selector", root: "/repo", registry: { example: { native: definition } },
    });
    expect(() => native({ code: "PURITY-903", file: "src/selector.js" })).toThrow(TypeError);
    expect(() => native({ code: "PURITY-903", name: undefined })).toThrow(/templateDataSchema/);
    expect(native({ code: "PURITY-903", name: "snapshot" })[0].message).toContain("Input snapshot must stay unchanged.");
  });
});
