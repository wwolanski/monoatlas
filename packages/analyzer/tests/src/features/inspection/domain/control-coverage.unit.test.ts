import { describe, expect, it } from "vitest";

import { getControlCoverage, type ExecutionEvidence } from "@monoatlas/analyzer/architecture";

const executor = { provider: "monoatlas", integration: "native", rule: "reference-structure" };
const target = "src/features/orders";
const definition = { code: "STRUCTURE-004", certainty: "deterministic", capability: "repository.structure.reference", executors: [executor] };
const base = { rules: [definition.code], path: target, definitions: [definition], controls: { [definition.code]: { enabled: true } }, availableExecutors: [executor] };
type CoverageOptions = NonNullable<Parameters<typeof getControlCoverage>[0]>;
type Application = NonNullable<CoverageOptions["ruleApplications"]>["applications"][number];
type EvidenceRecord = Omit<ExecutionEvidence["records"][number], "ruleId"> & { ruleId?: string };
function coverage(options: CoverageOptions = {}) { return getControlCoverage({ ...base, ...options }); }
function evidence({ status = "completed", paths = [target], observed = true }: {
  status?: EvidenceRecord["status"]; paths?: string[]; observed?: boolean;
} = {}): { apiVersion: ExecutionEvidence["apiVersion"]; records: EvidenceRecord[] } {
  return { apiVersion: "monoatlas.execution/v1", records: [{ executor, ruleId: definition.code, status,
    scope: { kind: "paths", paths, coverage: observed ? "observed" : "unknown", description: "Checked structural boundaries only." },
    ...(status === "failed" ? { error: "Traversal failed" } : {}) }] };
}

describe("control coverage keeps intent, configuration and evidence separate", () => {
  it("does not infer execution from an available executor or declared rule", () => {
    expect(coverage()).toMatchObject({ apiVersion: "monoatlas.control-coverage/v1", analysis: { status: "not-run" }, rules: [{ status: "not-run", executors: [{ availability: "available", status: "not-run" }] }] });
    expect(coverage({ controls: null, availableExecutors: null }).rules[0]).toMatchObject({ configuration: { enabled: null }, executors: [{ availability: "unknown" }], status: "not-run" });
    expect(coverage({ availableExecutors: [], unknownExecutors: [executor] }).rules[0]).toMatchObject({ executors: [{ availability: "unknown" }], status: "not-run" });
  });

  it.each<[CoverageOptions, string]>([
    [{ controls: { [definition.code]: { enabled: false } } }, "disabled"],
    [{ exceptedRules: [definition.code] }, "excepted"],
    [{ ignored: true }, "ignored"],
    [{ ignoredRules: [definition.code] }, "ignored"],
    [{ availableExecutors: [] }, "unavailable"],
    [{ definitions: [] }, "unavailable"],
    [{ providerStates: { "monoatlas:native:reference-structure": { enabled: false } } }, "provider-disabled"],
    [{ providerStates: { "monoatlas:native:reference-structure": { selected: false } } }, "command-excluded"],
  ])("reports %j distinctly as %s", (options, status) => {
    expect(coverage(options).rules[0].status).toBe(status);
  });

  it("reports successful checking only for an explicitly observed path", () => {
    expect(coverage({ execution: evidence() }).rules[0].status).toBe("passed");
    expect(coverage({ path: `${target}/domain/value.ts`, execution: evidence() }).rules[0].status).toBe("unknown");
    expect(coverage({ execution: evidence({ observed: false }) }).rules[0].status).toBe("unknown");
    expect(coverage({ path: null, execution: evidence() }).rules[0].status).toBe("unknown");
  });

  it("requires the public rule ID even when only one shared executor definition is supplied", () => {
    const execution = evidence();
    delete execution.records[0].ruleId;
    expect(coverage({ execution }).rules[0].status).toBe("unknown");
    execution.records[0].ruleId = "STRUCTURE-005";
    expect(coverage({ execution }).rules[0]).toMatchObject({ status: "unknown", executors: [{ evidence: [] }] });
  });

  it("accepts exact execution evidence when availability has not been confirmed separately", () => {
    expect(coverage({ availableExecutors: null, execution: evidence() }).rules[0])
      .toMatchObject({ status: "passed", executors: [{ availability: "unknown", status: "passed" }] });
  });

  it("does not report a resolved requirement while its applicable owner or parameters remain unknown", () => {
    const application = (applicability: Application["applicability"], paths = [target], unresolvedInputs: { path: string }[] = []): Application => ({
      id: definition.code, ruleId: definition.code, kind: "rule", family: "structure", subject: "orders",
      summary: "Check structure", scope: "feature", owner: paths[0], target: { id: paths[0], owner: paths[0], paths },
      applicability, unresolvedInputs, parameters: {}, conditions: [], origins: [], combination: "all-constraints",
      controls: { enabled: true, severity: "error", exceptions: [], options: {} }, execution: { status: "not-run" },
    });
    const project = (applications: Application[], options: CoverageOptions = {}) => {
      const fixture: CoverageOptions = { execution: evidence(), ruleApplications: { apiVersion: "monoatlas.rule-applications/v1", applications }, ...options };
      return coverage(fixture).rules[0];
    };
    expect(project([application("unknown")]).status).toBe("unknown");
    expect(project([application("applicable", [target], [{ path: "architecture.decisions" }])]).status).toBe("unknown");
    expect(project([application("applicable"), application("unknown")]).status).toBe("unknown");
    expect(project([application("applicable"), application("unknown", [`${target}-other`])]).status).toBe("passed");
    expect(project([application("out-of-scope")]).status).toBe("out-of-scope");
    expect(project([application("unknown")], { controls: { [definition.code]: { enabled: false } } }).status).toBe("disabled");
    expect(project([application("unknown")], { diagnostics: [{ ruleId: definition.code, location: { file: target } }] }).status).toBe("violations");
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
    expect(coverage({ execution: evidence(), definitions: [{ ...definition, certainty: "semantic-review" }] }).rules[0].status).toBe("review");
  });

  it("does not mark an observed boundary passed when its subtree has a violation", () => {
    const diagnostic = { ruleId: definition.code, location: { file: `${target}/infrastructure/undeclared` } };
    expect(coverage({ execution: evidence(), diagnostics: [diagnostic] }).rules[0].status).toBe("violations");
    expect(coverage({ execution: evidence(), diagnostics: [{ ...diagnostic, location: { file: `${target}-other/undeclared` } }] }).rules[0].status).toBe("passed");
  });

  it("propagates a failed ESLint command while keeping a successful command's rule coverage unknown", () => {
    const eslint = { provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/public-entrypoint-only" };
    const options = { definitions: [{ ...definition, executors: [eslint] }], availableExecutors: [eslint] };
    const command: Omit<EvidenceRecord, "status"> = { executor: { provider: "eslint", integration: "command", rule: "eslint" }, scope: { kind: "repository", paths: [], coverage: "unknown", description: "Command outcome only." } };
    expect(coverage({ ...options, execution: { apiVersion: "monoatlas.execution/v1", records: [{ ...command, status: "failed", error: "Cannot parse config" }] } }).rules[0].status).toBe("failed");
    expect(coverage({ ...options, execution: { apiVersion: "monoatlas.execution/v1", records: [{ ...command, status: "completed" }] } }).rules[0].status).toBe("unknown");
  });

  it("rejects unsupported evidence instead of silently reinterpreting it", () => {
    const execution = evidence();
    Object.assign(execution, { apiVersion: "monoatlas.execution/v0", records: [] });
    expect(() => coverage({ execution })).toThrow(/Unsupported execution/);
    expect(coverage({ rules: [definition.code, definition.code] }).rules).toHaveLength(1);
    expect(coverage({ execution: evidence() })).toEqual(coverage({ execution: evidence() }));
  });
});
