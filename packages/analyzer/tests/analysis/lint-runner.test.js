import { describe, expect, it, vi } from "vitest";
import { runLint, resolveEslintBin } from "@/infrastructure/eslint/lint-runner.js";
import { defineMessage, lintMessageRegistry } from "@/domain/rules/registry/index.js";

const lintMessage = { ruleId: "local/public-entrypoint-only", message: "BOUNDARY-007: Private import", severity: 1, line: 3, column: 8 };
const eslintResult = (messages = [], status = 0) => ({ status, stdout: JSON.stringify([{ filePath: "/repo/src/app/main.ts", messages }]), stderr: "" });
const checkResult = (diagnostics = [], errors = []) => ({ status: 0, stdout: JSON.stringify({ diagnostics, errors }), stderr: "" });
function run(responses = [eslintResult(), checkResult()], options = {}) {
  const execute = vi.fn();
  for (const response of responses) execute.mockReturnValueOnce(response);
  const result = runLint({ root: "/repo", execute, write: vi.fn(), writeOutput: vi.fn(), environment: {}, includeOutput: true, ...options });
  return { result, execute };
}

describe("structured lint runner", () => {
  it("normalizes ESLint warnings without blocking and preserves evidence", () => {
    const { result } = run([eslintResult([lintMessage]), checkResult()]);
    expect(result).toMatchObject({ ok: true, errors: [], combinedSummary: { problems: 1, errors: 0, warnings: 1, info: 0 } });
    expect(result.diagnostics[0]).toMatchObject({ ruleId: "BOUNDARY-007", severity: "warning", location: { file: "src/app/main.ts", line: 3, column: 8 } });
    expect(result.results[0].stdout).toContain("BOUNDARY-007");
    expect(result.execution.map(({ executor }) => executor)).toEqual([
      { provider: "eslint", integration: "command", rule: "eslint" },
      { provider: "repoatlas", integration: "repository-check", rule: "type-locality" },
    ]);
  });
  it("preserves configured info severity", () => {
    const { result } = run([eslintResult([lintMessage]), checkResult()], { ruleControls: { "BOUNDARY-007": { severity: "info" } } });
    expect(result).toMatchObject({ ok: true, combinedSummary: { errors: 0, warnings: 0, info: 1 } });
  });
  it("does not turn a public warning from a shared ESLint executor into an operational error", () => {
    const { result } = run([eslintResult([{ ...lintMessage, severity: 2 }], 1), checkResult()], {
      ruleControls: { "BOUNDARY-007": { severity: "warning" } },
    });
    expect(result).toMatchObject({ ok: true, errors: [], combinedSummary: { problems: 1, errors: 0, warnings: 1 } });
    expect(result.execution[0].status).toBe("completed");
  });
  it("rejects an ESLint executor alias before starting a provider", () => {
    const execute = vi.fn();
    expect(() => runLint({ execute, ruleControls: { "local/public-entrypoint-only": { severity: "info" } } }))
      .toThrow(/local\/public-entrypoint-only.*BOUNDARY-007/);
    expect(execute).not.toHaveBeenCalled();
  });
  it("preserves a registered info default when ESLint emits warn", () => {
    const definition = defineMessage({ code: "CUSTOM-002", summary: "Suggestion", defaultSeverity: "info", executors: [{ provider: "eslint", integration: "custom-eslint-rule", rule: "example/suggestion" }] });
    const { result } = run([eslintResult([{ ...lintMessage, ruleId: "example/suggestion", message: "CUSTOM-002: Suggestion" }]), checkResult()], { registry: { ...lintMessageRegistry, custom: { suggestion: definition } } });
    expect(result).toMatchObject({ ok: true, combinedSummary: { errors: 0, warnings: 0, info: 1 } });
  });
  it("runs subsequent checks after lint errors and counts each violation once", () => {
    const { result, execute } = run([eslintResult([{ ...lintMessage, severity: 2 }], 1), checkResult([{ code: "TYPE-003", file: "src/value.types.ts", name: "Value", severity: "warning" }])], { eslintArgs: ["--fix"] });
    expect(result).toMatchObject({ ok: false, errors: [], combinedSummary: { problems: 2, errors: 1, warnings: 1, info: 0 } });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[0][1]).toContain("--fix");
    expect(execute.mock.calls[0][1]).not.toContain("--max-warnings");
    expect(execute.mock.calls[1][1].at(-1)).toBe("--format=json");
  });
  it("preserves unrelated lint errors and reports fatal parser messages operationally", () => {
    const { result } = run([eslintResult([{ ...lintMessage, ruleId: "no-unused-vars", message: "Unused", severity: 2 }, { ...lintMessage, ruleId: null, message: "Parsing error", severity: 2, fatal: true }], 1), checkResult()]);
    expect(result.diagnostics.map(({ ruleId }) => ruleId)).toEqual(["no-unused-vars"]);
    expect(result.errors).toEqual([expect.objectContaining({ stage: "eslint", message: expect.stringContaining("Parsing error") })]);
    expect(result.execution[0]).toMatchObject({ executor: { rule: "eslint" }, status: "failed" });
  });
  it.each(["--config", "-cother.js", "--format=json", "-fjson", "--output-file=result.json", "--max-warnings=3", "--quiet"])("rejects conflicting option %s", (argument) => {
    expect(() => run([], { eslintArgs: [argument] })).toThrow(/RepoAtlas owns/);
  });
  it.each([
    { status: 2, stdout: "", stderr: "Broken config" },
    { status: 0, stdout: "not JSON", stderr: "" },
    { status: null, signal: "SIGTERM", stdout: "", stderr: "" },
    { error: new Error("spawn failed"), stdout: "", stderr: "" },
    { status: 0, stdout: "{}", stderr: "" },
  ])("fails closed on process/protocol errors and continues other checks", (response) => {
    const { result, execute } = run([response, checkResult()]);
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(execute).toHaveBeenCalledTimes(2);
    if (response.stdout === "not JSON") {
      expect(result.execution).toEqual([
        expect.objectContaining({
          executor: { provider: "eslint", integration: "command", rule: "eslint" },
          status: "failed",
          scope: expect.objectContaining({ kind: "repository", coverage: "unknown", paths: [] }),
        }),
        expect.objectContaining({
          executor: expect.objectContaining({ provider: "repoatlas", integration: "repository-check", rule: "type-locality" }),
          status: "completed",
        }),
      ]);
    }
  });
  it("records every distinct executor associated with a single extension command", () => {
    const definition = defineMessage({ code: "CUSTOM-001", summary: "Stale file",
      reason: "Generated files can become inconsistent with their source contract.",
      fix: "Regenerate the file from its owning source.",
      configuration: { architecture: { status: "unmapped", effects: [], reason: "File freshness has no declared architecture effects." }, inputs: [{ path: "generated file and owning source", role: "checker-facts", description: "The check compares a generated file with its owning source." }] }, executors: [
      { provider: "example", integration: "repository-check", rule: "generated" },
      { provider: "example-two", integration: "repository-check", rule: "generated" },
      { provider: "example", integration: "repository-check", rule: "generated" },
    ] });
    const { result } = run([checkResult(), checkResult()], {
      eslintArgs: ["--checks-only"],
      extensionChecks: [{ name: "generated", ruleId: "CUSTOM-001", run() {} }],
      registry: { custom: { generated: definition } },
    });
    expect(result.execution.filter(({ executor }) => executor.rule === "generated")).toEqual([
      expect.objectContaining({ executor: expect.objectContaining({ provider: "example", integration: "repository-check", rule: "generated" }), status: "completed" }),
      expect.objectContaining({ executor: expect.objectContaining({ provider: "example-two", integration: "repository-check", rule: "generated" }), status: "completed" }),
    ]);
  });
  it("propagates a thrown process-spawn failure to the lint stage adapter", () => {
    const execute = vi.fn(() => { throw new Error("spawn threw"); });
    expect(() => runLint({ root: "/repo", execute, write: vi.fn(), writeOutput: vi.fn(), environment: {} }))
      .toThrow("spawn threw");
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it("reports checker exceptions as operational errors", () => {
    const { result } = run([eslintResult(), checkResult([], [{ message: "Broken TS project" }])]);
    expect(result).toMatchObject({ ok: false, diagnostics: [], errors: [{ stage: "type-locality", message: "Broken TS project" }] });
  });
  it("preserves native warning and info counts", () => {
    const { result } = run([eslintResult(), checkResult([{ code: "TYPE-003", name: "Value", severity: "info" }, { code: "TYPE-004", name: "Other", severity: "warning" }])]);
    expect(result).toMatchObject({ ok: true, combinedSummary: { problems: 2, errors: 0, warnings: 1, info: 1 } });
  });
  it("uses registered extension metadata and severity", () => {
    const definition = defineMessage({ code: "CUSTOM-001", summary: "Stale file", reason: "Generated files can become inconsistent with their source contract.", fix: "Regenerate the file from its owning source.", defaultSeverity: "warning", configuration: { architecture: { status: "unmapped", effects: [], reason: "File freshness has no declared architecture effects." }, inputs: [{ path: "generated file and owning source", role: "checker-facts", description: "The check compares a generated file with its owning source." }] }, executors: [{ provider: "example", integration: "repository-check", rule: "generated" }] });
    const { result } = run([checkResult(), checkResult([{ code: "CUSTOM-001", message: "Regenerate schema" }])], { eslintArgs: ["--checks-only"], extensionChecks: [{ name: "generated", ruleId: "CUSTOM-001", run() {} }], registry: { ...lintMessageRegistry, custom: { generated: definition } } });
    expect(result).toMatchObject({ ok: true, combinedSummary: { warnings: 1, errors: 0 } });
    expect(result.diagnostics[0]).toMatchObject({ ruleId: "CUSTOM-001", provider: { id: "example", rule: "generated" } });
  });
  it("honors modes, disabled extension checks and unlimited heap", () => {
    const { result, execute } = run([eslintResult()], { eslintArgs: ["--eslint-only"], maxOldSpaceSizeMb: null });
    expect(result.ok).toBe(true);
    expect(execute.mock.calls[0][1][0]).toBe(resolveEslintBin());
    expect(execute).toHaveBeenCalledTimes(1);
    const disabledDefinition = defineMessage({ code: "CUSTOM-001", summary: "Custom check", reason: "This fixture check represents a disabled repository policy.", fix: "Enable the check when its generated artifact is present.", configuration: { architecture: { status: "unmapped", effects: [], reason: "The fixture check has no declared architecture effects." }, inputs: [{ path: "repository check result", role: "checker-facts", description: "The fixture check reports whether its named repository condition is satisfied." }] }, executors: [{ provider: "custom", integration: "repository-check", rule: "disabled" }] });
    const checks = run([checkResult()], { eslintArgs: ["--checks-only"], extensionChecks: [{ name: "disabled", ruleId: "CUSTOM-001", run() {} }], ruleControls: { "CUSTOM-001": false }, registry: { ...lintMessageRegistry, custom: { disabled: disabledDefinition } } });
    expect(checks.result.results.map(({ name }) => name)).toEqual(["type-locality"]);
  });
});
