import { describe, expect, it } from "vitest";
import { getControlCoverage } from "@repoatlas/analyzer/architecture";

const executor = { provider: "repoatlas", integration: "native", rule: "reference-structure" };
const target = "src/features/orders";
const definition = { code: "STRUCTURE-004", certainty: "deterministic", capability: "repository.structure.reference", executors: [executor] };
const base = { rules: [definition.code], path: target, definitions: [definition], controls: { [definition.code]: { enabled: true } }, availableExecutors: [executor] };
function coverage(options = {}) { return getControlCoverage({ ...base, ...options }); }
function evidence({ status = "completed", paths = [target], observed = true } = {}) {
  return { apiVersion: "repoatlas.execution/v1", records: [{ executor, status,
    scope: { kind: "paths", paths, coverage: observed ? "observed" : "unknown", description: "Checked structural boundaries only." },
    ...(status === "failed" ? { error: "Traversal failed" } : {}) }] };
}

describe("control coverage keeps intent, configuration and evidence separate", () => {
  it("does not infer execution from an available executor or declared rule", () => {
    expect(coverage()).toMatchObject({ apiVersion: "repoatlas.control-coverage/v1", analysis: { status: "not-run" }, rules: [{ status: "not-run", executors: [{ availability: "available", status: "not-run" }] }] });
    expect(coverage({ controls: null, availableExecutors: null }).rules[0]).toMatchObject({ configuration: { enabled: null }, executors: [{ availability: "unknown" }], status: "not-run" });
    expect(coverage({ availableExecutors: [], unknownExecutors: [executor] }).rules[0]).toMatchObject({ executors: [{ availability: "unknown" }], status: "not-run" });
  });

  it.each([
    [{ controls: { [definition.code]: { enabled: false } } }, "disabled"],
    [{ exceptedRules: [definition.code] }, "excepted"],
    [{ ignored: true }, "ignored"],
    [{ ignoredRules: [definition.code] }, "ignored"],
    [{ availableExecutors: [] }, "unavailable"],
    [{ definitions: [] }, "unavailable"],
    [{ providerStates: { "repoatlas:native:reference-structure": { enabled: false } } }, "provider-disabled"],
    [{ providerStates: { "repoatlas:native:reference-structure": { selected: false } } }, "command-excluded"],
  ])("reports %j distinctly as %s", (options, status) => {
    expect(coverage(options).rules[0].status).toBe(status);
  });

  it("reports successful checking only for an explicitly observed path", () => {
    expect(coverage({ execution: evidence() }).rules[0].status).toBe("passed");
    expect(coverage({ path: `${target}/domain/value.ts`, execution: evidence() }).rules[0].status).toBe("unknown");
    expect(coverage({ execution: evidence({ observed: false }) }).rules[0].status).toBe("unknown");
    expect(coverage({ path: null, execution: evidence() }).rules[0].status).toBe("unknown");
  });

  it("distinguishes failures and positive evidence of a violation", () => {
    expect(coverage({ execution: evidence({ status: "failed" }) }).rules[0]).toMatchObject({ status: "failed", executors: [{ error: "Traversal failed" }] });
    const diagnostic = { ruleId: definition.code, location: { file: target } };
    expect(coverage({ execution: evidence(), diagnostics: [diagnostic] }).rules[0]).toMatchObject({ status: "violations", findings: [diagnostic] });
    expect(coverage({ path: `${target}/domain`, execution: evidence(), diagnostics: [diagnostic] }).rules[0].status).toBe("unknown");
  });

  it("keeps review separate even when related checks pass", () => {
    const review = { id: "ownership", label: "Ownership", description: "Review responsibility." };
    expect(coverage({ execution: evidence(), reviews: [review] }).reviews).toEqual([{ ...review, status: "review" }]);
  });

  it("does not mark an observed boundary passed when its subtree has a violation", () => {
    const diagnostic = { ruleId: definition.code, location: { file: `${target}/infrastructure/undeclared` } };
    expect(coverage({ execution: evidence(), diagnostics: [diagnostic] }).rules[0].status).toBe("violations");
    expect(coverage({ execution: evidence(), diagnostics: [{ ...diagnostic, location: { file: `${target}-other/undeclared` } }] }).rules[0].status).toBe("passed");
  });

  it("propagates a failed ESLint command while keeping a successful command's rule coverage unknown", () => {
    const eslint = { provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/public-entrypoint-only" };
    const options = { definitions: [{ ...definition, executors: [eslint] }], availableExecutors: [eslint] };
    const command = { executor: { provider: "eslint", integration: "command", rule: "eslint" }, scope: { kind: "repository", paths: [], coverage: "unknown", description: "Command outcome only." } };
    expect(coverage({ ...options, execution: { apiVersion: "repoatlas.execution/v1", records: [{ ...command, status: "failed", error: "Cannot parse config" }] } }).rules[0].status).toBe("failed");
    expect(coverage({ ...options, execution: { apiVersion: "repoatlas.execution/v1", records: [{ ...command, status: "completed" }] } }).rules[0].status).toBe("unknown");
  });

  it("rejects unsupported evidence instead of silently reinterpreting it", () => {
    expect(() => coverage({ execution: { apiVersion: "repoatlas.execution/v0", records: [] } })).toThrow(/Unsupported execution/);
    expect(coverage({ rules: [definition.code, definition.code] }).rules).toHaveLength(1);
    expect(coverage({ execution: evidence() })).toEqual(coverage({ execution: evidence() }));
  });
});
