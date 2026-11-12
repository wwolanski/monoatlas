import { Linter } from "eslint";
import { describe, expect, it } from "vitest";

import { defineMessage } from "@/domain/rules/registry/define-message.js";
import { lintMessageRegistry } from "@/domain/rules/registry/index.js";
import { lintDiagnostics } from "@/infrastructure/eslint/lint-diagnostics.js";

const executor = "example/shared-selector-check";
const sharedDefinition = (code, messageIds) => defineMessage({
  code, summary: "Preserve the selector contract.",
  executors: [{ provider: "example", integration: "custom-eslint-rule", rule: executor,
    ...(messageIds ? { messageIds } : {}) }],
});
const registry = { example: {
  effect: sharedDefinition("PURITY-901", ["effect"]),
  mutation: sharedDefinition("PURITY-902", ["mutation"]),
} };
const message = (overrides = {}) => ({
  ruleId: executor, messageId: "effect", severity: 2, line: 4, column: 2,
  message: "PURITY-902: human prose does not identify the rule.", ...overrides,
});
const normalize = (messages, definitions = registry) => lintDiagnostics([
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
    const fix = { range: [10, 20], text: "copy.items" };
    const suggestions = [{ messageId: "copy", desc: "Derive a copy", fix: { range: [5, 9], text: "[...state.items]" } }];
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
      code: "PURITY-903", summary: "Input {{name}} must stay unchanged.",
      executors: [{ provider: "example", integration: "repository-check", rule: "native-selector" }],
    });
    const native = (record) => lintDiagnostics({ diagnostics: [record] }, {
      kind: "native-selector", root: "/repo", registry: { example: { native: definition } },
    });
    expect(() => native({ code: "PURITY-903", file: "src/selector.js" })).toThrow(TypeError);
    expect(() => native({ code: "PURITY-903", name: undefined })).toThrow(/templateDataSchema/);
    expect(native({ code: "PURITY-903", name: "snapshot" })[0].message).toContain("Input snapshot must stay unchanged.");
  });
});
