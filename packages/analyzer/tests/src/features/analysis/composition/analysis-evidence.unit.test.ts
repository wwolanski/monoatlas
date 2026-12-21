import { describe, expect, it } from "vitest";

import { explainAnalysisEvidence } from "#src/features/analysis/composition/analysis-evidence.js";
import { bindExecutor } from "#src/features/analysis/composition/evidence-bindings.js";
import { compileAnalysisEvidence } from "#src/features/analysis/composition/evidence-obligations.js";
import { identity, subjectKey } from "#src/features/analysis/domain/evidence-plan.js";
import { expectedRecordIds, matchesExpectedRecords, reduceAnalysisEvidence } from "#src/features/analysis/domain/evidence-reduction.js";
import { explainAnalysisRun } from "#src/features/analysis/domain/explain-run.js";
import type { AnalysisRunRecord } from "#src/features/analysis/domain/explain-run.types.js";
import { loadConfig } from "#src/features/configuration/node.js";
import { assessRequirement } from "#src/features/rules/controls.js";
import { getRuleGuide, getRuleInspection, type RuleApplication } from "#src/features/rules/index.js";

function configFixture() {
  const tooling = { rules: {}, tools: { eslint: { enabled: true }, typecheck: { enabled: true }, knip: { enabled: true } } };
  return { ...loadConfig(process.cwd()), tooling };
}

describe("analysis evidence", () => {
  it("binds static Vitest checks only to the selected test files and leaves runtime proof to the runner", () => {
    const config = configFixture();
    const pkg = config.model.packages.find(({ id }) => id === "analyzer");
    if (!pkg || !config.model.testingSystem) throw new Error("Missing self-check testing config");
    const { workspaceId, owner, root } = pkg;
    const test = root + "/tests/src/foo.unit.test.ts";
    const files = [test, root + "/tests/fixtures/foo.unit.test.ts", root + "/src/foo.ts"]
      .map(path => ({ workspaceId, path }));
    const input = { config, command: "check", eslintArgs: [], projects: [],
      inventory: { nodes: [{ id: workspaceId, root, owner }], files },
      scope: { full: true, selectedWorkspaceIds: [workspaceId] }, work: [{ id: "testing-static", workId: "testing" }] };
    const plan = compileAnalysisEvidence(input);
    for (const ruleId of ["TEST-038", "TEST-044", "VITEST-032", "VITEST-037"]) {
      const obligations = plan.obligations.filter(item => item.ruleId === ruleId && item.keys.length);
      expect(obligations.map(item => item.keys), ruleId).toEqual([[test]]);
      expect(plan.bindings.filter(item => item.obligationId === obligations[0].obligationId))
        .toMatchObject([{ workId: "testing", reason: null }]);
    }
    expect(plan.obligations.some(item => item.ruleId === "TEST-046")).toBe(false);
    for (const id of ["VITEST-016", "VITEST-019"]) {
      const providers = plan.bindings.filter(binding => plan.obligations.some(item =>
        item.ruleId === id && item.obligationId === binding.obligationId && item.keys.includes(test)));
      expect(providers.filter(({ executor }) => executor.provider === "oxlint")).toHaveLength(1);
      expect(providers.some(({ executor }) => executor.provider === "@vitest/eslint-plugin")).toBe(true);
    }
    const v2 = config.model.testingSystem;
    const v3 = { ...v2, apiVersion: "monoatlas.testing-system/v3" as const, vitestPolicy: v2.vitestPolicy ?? null,
      suites: v2.suites.map((suite) => ({ ...suite, executionPolicy: {
        environmentProof: suite.runner === "vitest" ? "project" as const : "none" as const,
        maxWorkers: suite.runner === "vitest" ? 2 : null,
        maxConcurrency: suite.runner === "vitest" ? 3 : null, budget: null,
      } })) };
    const v2Config = { ...config, model: { ...config.model, testingSystem: {
      ...config.model.testingSystem, apiVersion: "monoatlas.testing-system/v2" as const, vitestPolicy: null,
    } } };
    const v2Plan = compileAnalysisEvidence({ ...input, config: v2Config });
    expect(v2Plan.obligations.some((item) => ["TEST-050", "TEST-051", "TEST-052"].includes(item.ruleId))).toBe(false);
    const v3Config = { ...config, model: { ...config.model, testingSystem: v3 } };
    const v3Plan = compileAnalysisEvidence({ ...input, config: v3Config });
    for (const id of ["TEST-050", "TEST-051", "TEST-052", "VITEST-040"]) {
      const obligations = v3Plan.obligations.filter((item) => item.ruleId === id && item.keys.length);
      expect(obligations.map((item) => item.keys), id).toEqual([[test]]);
    }
    expect(v3Plan.obligations.some((item) => ["TEST-053", "TEST-054", "TEST-055"].includes(item.ruleId))).toBe(false);
    expect(v3Plan.bindings.filter((binding) => binding.executor.provider === "oxlint" && binding.executor.rule === "vitest/hoisted-apis-on-top" &&
      v3Plan.obligations.some((item) => item.ruleId === "VITEST-040" && item.obligationId === binding.obligationId && item.keys.includes(test))))
      .toHaveLength(1);
    const selectedV016Bindings = (eslintArgs: string[]) => {
      const plan = compileAnalysisEvidence({ ...input, eslintArgs, config: v3Config });
      const obligationIds = new Set(plan.obligations.filter((item) => item.ruleId === "VITEST-016" && item.keys.includes(test))
        .map((item) => item.obligationId));
      return plan.bindings.filter((binding) => obligationIds.has(binding.obligationId));
    };
    const checksOnlyBindings = selectedV016Bindings(["--checks-only"]);
    const eslintOnlyBindings = selectedV016Bindings(["--eslint-only"]);
    expect(checksOnlyBindings.filter(({ executor }) => executor.provider === "oxlint").map(({ selected }) => selected)).toEqual([true]);
    const checksOnlyPlugin = checksOnlyBindings.filter(({ executor }) => executor.provider === "@vitest/eslint-plugin");
    expect(checksOnlyPlugin.length).toBeGreaterThan(0);
    expect(checksOnlyPlugin.every(({ selected }) => selected === false)).toBe(true);
    expect(eslintOnlyBindings.filter(({ executor }) => executor.provider === "oxlint").map(({ selected }) => selected)).toEqual([false]);
    const eslintOnlyPlugin = eslintOnlyBindings.filter(({ executor }) => executor.provider === "@vitest/eslint-plugin");
    expect(eslintOnlyPlugin.length).toBeGreaterThan(0);
    expect(eslintOnlyPlugin.every(({ selected }) => selected === true)).toBe(true);
    const disabledV3 = compileAnalysisEvidence({ ...input, config: { ...v3Config,
      tooling: { ...v3Config.tooling, rules: { "TEST-050": { enabled: false } } } } });
    const disabledObligation = disabledV3.obligations.find((item) => item.ruleId === "TEST-050" && item.keys.includes(test));
    expect(disabledObligation).toMatchObject({ selection: "RULE_DISABLED", controls: { enabled: false } });
    expect(disabledV3.bindings.filter(({ obligationId }) => obligationId === disabledObligation?.obligationId)
      .every(({ reason }) => reason === "RULE_DISABLED")).toBe(true);
    const exceptedV3 = compileAnalysisEvidence({ ...input, config: { ...v3Config,
      tooling: { ...v3Config.tooling, rules: { "TEST-051": { exceptions: [test] } } } } });
    expect(exceptedV3.obligations.find((item) => item.ruleId === "TEST-051" && item.keys.includes(test))?.controls.exceptions)
      .toContain(test);
    const disabled = { ...config.model.testingSystem, apiVersion: "monoatlas.testing-system/v2" as const, vitestPolicy: null };
    const inactive = compileAnalysisEvidence({ ...input, config: { ...config, model: { ...config.model, testingSystem: disabled } } });
    expect(inactive.obligations.some(item => ["VITEST-032", "TEST-038"].includes(item.ruleId))).toBe(false);
    expect(inactive.bindings.some(({ executor }) => executor.provider === "oxlint" && executor.rule.startsWith("vitest/"))).toBe(false);
  });

  it("agrees with the rule guide on eligible owners before command and configuration selection", () => {
    const config = configFixture();
    const profiles = [
      ["client", config.model.applications.find((app) => app.profile?.id === "react-client")],
      ["server", config.model.applications.find((app) => app.profile?.id === "node-server")],
      ["package", config.model.packages[0]],
    ] as const;
    const input = { config, command: "check", eslintArgs: [], projects: [], inventory: { nodes: [], files: [] },
      scope: { full: true, selectedWorkspaceIds: [] }, work: [{ id: "testing-static", workId: "testing" }] };
    for (const { code, possibleWorkspaces } of getRuleGuide()) {
      const { rule } = getRuleInspection(code);
      const application: RuleApplication = {
        id: code, ruleId: code, kind: rule.kind, subject: rule.subject, summary: rule.summary, family: rule.family,
        scope: "repository", owner: "repository", target: { id: code, owner: "repository", paths: ["."] },
        applicability: "unknown", conditions: [], origins: [], unresolvedInputs: [], parameters: {},
        combination: "all-constraints", controls: { enabled: true, severity: "error", options: {}, exceptions: [] },
        execution: { status: "not-run" },
      };
      for (const [profile, workspace] of profiles) {
        if (!workspace) throw new Error("Missing test workspace for " + profile);
        const { workspaceId, owner, root } = workspace;
        const eligible = rule.executors.some((executor) => bindExecutor(input, application, {
          obligationId: code, applicationId: code, ruleId: code, workspaceId, kind: "paths", keys: [root],
          controls: application.controls, selection: null,
        }, executor, { id: workspaceId, root, owner }).supportsOwner === true);
        expect(eligible, code + " in " + profile).toBe(possibleWorkspaces.includes(profile));
      }
    }
  });


  it("plans declared feature entries even when the inventory lacks their files", () => {
    const config = configFixture();
    const pkg = config.model.packages[0];
    const { workspaceId, owner, root } = pkg;
    const policy = { ...pkg.policy, enabled: true, layout: "feature-layered" as const,
      layers: { domain: "src/features/{feature}/domain", application: "src/features/{feature}/application",
        infrastructure: "src/features/{feature}/infrastructure", composition: "src/features/{feature}/composition", ui: "src/features/{feature}/ui" },
      features: { orders: { portsAndAdapters: false, portsAndAdaptersLayout: null, publicEntries: ["pricing.ts"] } } };
    const model = { ...config.model, packages: [{ ...pkg, policy }, ...config.model.packages.slice(1)] };
    const present = root + "/src/features/orders/index.ts";
    const source = root + "/src/features/orders/domain/price.ts";
    const files = [
      ...[present, source, root + "/src/index.ts"].map(path => ({ workspaceId, path })),
      { workspaceId, path: root + "/src/features/orders/price.test.ts", testOnly: true },
      { workspaceId, path: root + "/src/features/orders/vitest.config.ts", toolingConfig: true },
    ];
    const plan = compileAnalysisEvidence({ config: { ...config, model }, command: "check", eslintArgs: [],
      inventory: { nodes: [{ id: workspaceId, root, owner }], files }, projects: [],
      scope: { full: true, selectedWorkspaceIds: [workspaceId] }, work: [{ id: "repository", workId: "W1" }] });
    const keys = (ruleId: string) => plan.obligations.find(item => item.ruleId === ruleId && item.workspaceId === workspaceId)?.keys;
    expect(keys("STRUCTURE-011")).toEqual([present, root + "/src/features/orders/pricing.ts"]);
    expect(keys("API-020")).toEqual([present]);
    expect(keys("STRUCTURE-012")).toEqual([source, present]);
    expect(plan.applications.find(({ target }) => target.id === `package:${root}:domain`)?.target.paths)
      .toEqual([root + "/src/features/orders/domain"]);
  });

  it("plans native package type rules independently of package policy and lint", () => {
    const config = configFixture();
    config.tooling.tools.eslint.enabled = false;
    const pkg = config.model.packages[0];
    const { workspaceId, owner, root } = pkg;
    const model = { ...config.model, packages: [{ ...pkg, policy: { ...pkg.policy, enabled: false, sourceLint: false } }, ...config.model.packages.slice(1)] };
    const source = root + "/src/index.ts";
    const tooling = { ...config.tooling, rules: { "TYPE-003": { enabled: false } },
      typeLocality: { ignoredPrefixes: [root + "/generated/"] } };
    const plan = compileAnalysisEvidence({ config: { ...config, model, tooling }, command: "check", eslintArgs: [],
      inventory: { nodes: [{ id: workspaceId, root, owner }], files: [
        { workspaceId, path: source }, { workspaceId, path: root + "/src/index.d.ts" },
        { workspaceId, path: root + "/generated/schema.ts" }, { workspaceId, path: root + "/config.ts", toolingConfig: true },
        { workspaceId, path: root + "/demo.test.ts", testOnly: true }, { workspaceId, path: root + "/src/index.js" },
      ] },
      projects: [], scope: { full: true, selectedWorkspaceIds: [workspaceId] },
      work: [{ id: "tools", workId: "W2", context: { ownerWorkspaceIds: [workspaceId], toolPart: "packages" } }] });
    const obligations = plan.obligations.filter(item => ["TYPE-001", "TYPE-003", "TYPE-004"].includes(item.ruleId));
    expect(obligations).toHaveLength(3);
    for (const obligation of obligations) {
      expect(obligation.keys).toEqual([source]);
      const binding = plan.bindings.find(item => item.obligationId === obligation.obligationId);
      expect(binding?.reason).toBe(obligation.ruleId === "TYPE-003" ? "RULE_DISABLED" : null);
      expect(binding?.workId).toBe(obligation.ruleId === "TYPE-003" ? null : "W2");
    }
    expect(expectedRecordIds(plan, "W2")).toHaveLength(2);
  });

  it("preserves owner selection and grouped contributions across a mixed inventory", () => {
    const config = configFixture();
    const nodes = [...config.model.applications, ...config.model.packages].map(({ workspaceId, root, owner }) =>
      ({ id: workspaceId, root, owner }));
    const files = nodes.map(({ id, root }) => ({ path: root + "/src/index.ts", workspaceId: id }));
    const plan = compileAnalysisEvidence({ config, command: "check", eslintArgs: [],
      inventory: { nodes, files }, projects: [], scope: { full: false, selectedWorkspaceIds: [nodes[0].id] },
      work: [{ id: "repository", workId: "W1" }, { id: "tools", workId: "W2" }] });
    const obligations = plan.obligations.filter(({ ruleId }) => ruleId === "DEPS-003");
    expect(obligations.some(({ selection }) => selection === "OWNER_OMITTED")).toBe(true);
    const target = obligations.find(({ workspaceId }) => workspaceId === nodes[0].id);
    const producers = plan.bindings.filter(({ obligationId }) => obligationId === target?.obligationId);
    expect(new Set(producers.map(({ group }) => group)).size).toBe(2);
    expect(new Set(producers.map(({ workId }) => workId))).toEqual(new Set(["W1", "W2"]));
    expect(new Set(plan.bindings.map(({ bindingId }) => bindingId)).size).toBe(plan.bindings.length);
    expect(plan.applications.every(({ execution }) => execution.status === "not-run")).toBe(true);
    expect(Object.isFrozen(plan.bindings)).toBe(true);
  });
  it("matches string testing owners and only recognizes the exact reported file", () => {
    const config = configFixture();
    const workspaceId = "tests";
    const owner = { kind: "package", packageId: "quality", workspaceId };
    const plan = compileAnalysisEvidence({ config, command: "check", eslintArgs: [],
      inventory: { nodes: [{ id: workspaceId, owner, root: "tests" }],
        files: ["tests/Upper.ts", "tests/upper.ts"].map((path) => ({ path, workspaceId })) },
      projects: [], scope: { full: true, selectedWorkspaceIds: [workspaceId] },
      work: [{ id: "testing-static", workId: "W4" }] });
    const target = plan.obligations.find((item) => item.ruleId === "VITEST-001" && item.workspaceId === workspaceId);
    const binding = plan.bindings.find((item) => item.obligationId === target?.obligationId &&
      item.executor.provider === "@vitest/eslint-plugin");
    if (!binding) throw new Error("Missing Vitest binding");
    expect(binding.workId).toBe("W4");
    const files = ["tests/Upper.ts", "tests/upper.ts"].map((file) => ({
      ruleId: "VITEST-001", executor: binding.executor, owner: "package:quality", status: "completed",
      scope: { kind: "file", paths: [file], coverage: "observed" },
    }));
    const selected = { ...plan, bindings: [binding] };
    expect(matchesExpectedRecords(selected, "W4", files)).toBe(true);
    expect(matchesExpectedRecords(selected, "W4", files.slice(0, 1))).toBe(false);
    expect(matchesExpectedRecords(selected, "W4", [files[0], files[0]])).toBe(false);
    expect(matchesExpectedRecords({ ...plan, bindings: [{ ...binding, enabled: false }] }, "W4", [])).toBe(true);
    const result = reduceAnalysisEvidence(plan, { diagnostics: [], errors: [], freshness: { status: "current" },
      execution: { records: files.slice(0, 1) } }, new Map([["W4", { attempt: 1 }]]));
    expect(result.evidence.map(({ recognized }) => recognized)).toEqual([["tests/Upper.ts"]]);
    expect(result.assessments.find((entry) => entry.obligationId === target?.obligationId)?.verdict).toBe("inconclusive");
  });

  it("preserves typed identities and rejects paths outside the repository", () => {
    expect(identity({ a: true, b: 42 })).toEqual(identity({ b: 42, a: true }));
    expect(identity([1, 2])).not.toEqual(identity([2, 1]));
    expect(identity("1")).not.toEqual(identity(1));
    expect(subjectKey("./App\\foo/../Index.ts")).toEqual("App/Index.ts");
    for (const path of ["/outside", "root/../../outside", "C:\\outside"]) expect(() => subjectKey(path)).toThrow(TypeError);
  });

  it("requires every group but accepts declared alternatives per subject", () => {
    const clean = { group: "graph", recognized: new Set(["a", "b"]), violation: false, reason: null };
    const failed = { group: "graph", recognized: new Set<string>(), violation: false, reason: "PROVIDER_FAILED" };
    const input = { selection: null, applicability: "applicable" as const, unresolved: false, subjects: ["a", "b"] };
    expect(assessRequirement({ ...input, contributions: [clean, failed] }).verdict).toBe("passed");
    expect(assessRequirement({ ...input, contributions: [clean, { ...failed, group: "knip" }] }).verdict).toBe("inconclusive");
    expect(assessRequirement({ ...input, contributions: [{ ...clean, violation: true }, { ...failed, group: "knip" }] }))
      .toMatchObject({ verdict: "violated", gaps: ["PROVIDER_FAILED"] });
    expect(assessRequirement({ ...input, unresolved: true, contributions: [clean] }).verdict).toBe("inconclusive");
    expect(assessRequirement({ ...input, subjects: [], contributions: [clean] }).verdict).toBe("inconclusive");
    expect(assessRequirement({ ...input, selection: "RULE_DISABLED", contributions: [clean] }).verdict).toBeNull();
    expect(assessRequirement({ ...input, applicability: "unknown", contributions: [clean] }).verdict).toBe("inconclusive");
    expect(assessRequirement({ ...input, subjects: [], empty: "proven-vacuous", contributions: [clean] }).verdict).toBe("passed");
    expect(assessRequirement({ ...input, subjects: [], empty: "proven-vacuous", contributions: [failed] }).verdict).toBe("inconclusive");
  });

  it("links only attributed project evidence, keeping historical findings separate", () => {
    const config = configFixture();
    const owner = { kind: "repository" };
    const project = "tsconfig.json";
    const plan = compileAnalysisEvidence({ config, command: "typecheck", eslintArgs: [],
      inventory: { nodes: [{ id: "$root", owner, root: "." }], files: [] },
      projects: [{ path: project, workspaceId: "$root" }], scope: { full: true, selectedWorkspaceIds: ["$root"] },
      work: [{ id: "typecheck-project", workId: "W1", context: { job: { projectId: project } } }] });
    const ruleId = "TYPECHECK-001";
    const record = { owner, ruleId, executor: { provider: "typescript", integration: "cli", rule: "tsc", project },
      status: "completed", scope: { kind: "projects", projects: [project], paths: [], coverage: "observed" } };
    const report = { execution: { records: [record] }, diagnostics: [], errors: [], freshness: { status: "current" as const } };
    expect(expectedRecordIds(plan, "W1")).toHaveLength(1);
    expect(matchesExpectedRecords(plan, "W1", [record])).toBe(true);
    for (const invalid of [
      { ...record, ruleId: undefined }, { ...record, status: "skipped" },
      { ...record, executor: { ...record.executor, rule: "other" } },
      { ...record, owner: "application:unknown" }, { ...record, scope: { ...record.scope, coverage: "unknown" } },
      { ...record, scope: { ...record.scope, projects: ["other.json"] } },
    ]) expect(matchesExpectedRecords(plan, "W1", [invalid])).toBe(false);
    expect(matchesExpectedRecords(plan, "W1", [])).toBe(false);
    expect(matchesExpectedRecords(plan, "W1", [record, record])).toBe(false);
    const producer = new Map([["W1", { attempt: 1 }]]);
    const result = reduceAnalysisEvidence(plan, report, producer);
    const find = (value: typeof result) => value.assessments.find((entry) => entry.ruleId === ruleId);
    expect(find(result)?.verdict).toBe("passed");
    const run: AnalysisRunRecord = { ...result, runId: "run", planDigest: identity("plan"),
      jobs: [{ workId: "W1", provider: "typecheck-project", project, owners: ["$root"], ordinal: 0,
        inputDigest: identity("project", project), part: null }],
      attempts: [{ workId: "W1", disposition: "completed", attempts: [
        { attempt: 1, lease: "L1", startedAtMs: 42, queueWaitMs: 12, endedAtMs: 55 },
      ] }],
      eventIds: { bindingIds: { [result.evidence[0].bindingId]: "e3" },
        evidenceIds: { [result.evidence[0].evidenceId]: "e17" }, assessments: { [result.evidence[0].bindingId]: "e18" } } };
    const query = { runId: run.runId, workId: "W1", ruleId, owner: "$root", applicationId: find(result)?.applicationId };
    expect(explainAnalysisRun(run, query).explanations).toMatchObject([{ missing: [], eventId: "e18",
      application: { ruleId }, assessment: { verdict: "passed" }, evidence: [{ eventId: "e17" }],
      bindings: [{ execution: { attempts: [{ attempt: 1 }] }, eventId: "e3" }] }]);
    expect(explainAnalysisRun({ ...run, evidence: [] }, query).explanations[0].missing).toEqual(find(result)?.evidenceIds);
    expect(explainAnalysisRun(run, { ...query, workId: "W2" }).explanations).toEqual([]);
    expect(() => explainAnalysisRun(run, { runId: "foreign" })).toThrow(RangeError);
    expect(find(reduceAnalysisEvidence(plan, report, new Map()))?.gaps).toContain("INVALID_REPLY");
    expect(find(reduceAnalysisEvidence(plan, report, new Map([["W1", { producerId: "a".repeat(64) }]])))?.verdict).toBe("passed");
    for (const [disposition, reason] of [["skipped", "WORK_SKIPPED"], ["blocked", "WORK_BLOCKED"],
      ["unavailable", "UNAVAILABLE_PROVIDER"], ["cancelled", "PROVIDER_CANCELLED"],
      ["timed-out", "PROVIDER_TIMEOUT"], ["failed", "PROVIDER_FAILED"]] as const) {
      const missing = reduceAnalysisEvidence(plan, { ...report, execution: { records: [] } }, producer, report.diagnostics,
        new Map([["W1", disposition]]));
      expect(find(missing)?.gaps, disposition).toContain(reason);
    }
    const diagnostic = { ruleId, provider: { id: "typescript", rule: "TS100" }, evidence: { project }, severity: "error" };
    expect(find(reduceAnalysisEvidence(plan, { ...report, diagnostics: [diagnostic] }, producer))?.verdict).toBe("violated");
    expect(find(reduceAnalysisEvidence(plan, { ...report, diagnostics: [diagnostic], freshness: { status: "stale" } }, producer))?.verdict)
      .toBe("inconclusive");
    expect(find(reduceAnalysisEvidence(plan, { ...report, execution: { records: [{ ...record, ruleId: undefined }] } }, producer))?.verdict)
      .toBe("inconclusive");
    for (const [status, reason] of [["not-selected", "NOT_SELECTED"], ["command-excluded", "NOT_SELECTED"],
      ["disabled", "TOOL_DISABLED"], ["unavailable", "UNAVAILABLE_PROVIDER"], ["not-applicable", "OUT_OF_SCOPE"],
      ["unknown", "UNKNOWN_COVERAGE"]] as const) {
      const partial = reduceAnalysisEvidence(plan, { ...report, execution: { records: [{ ...record, status }] } }, producer);
      expect(find(partial)?.gaps, status).toContain(reason);
    }
    const lintRuleId = "TYPE-006";
    const lintExecutor = { provider: "eslint", integration: "custom-eslint-rule", rule: "@typescript-eslint/no-floating-promises" };
    const lintPlan = {
      ...plan,
      applications: [{ ...plan.applications[0], id: "A-LINT", ruleId: lintRuleId }],
      obligations: [{ ...plan.obligations[0], obligationId: "O-LINT", applicationId: "A-LINT", ruleId: lintRuleId,
        kind: "paths" as const, keys: ["src/index.ts"], selection: null }],
      bindings: [{ ...plan.bindings[0], bindingId: "B-LINT", applicationId: "A-LINT", obligationId: "O-LINT",
        group: "eslint-lint", executor: lintExecutor, workId: "W1", selected: true, enabled: true, available: true, reason: null }],
    };
    const lintRecord = { ...record, ruleId: lintRuleId, executor: lintExecutor, owner,
      scope: { kind: "paths", paths: ["src/index.ts"], coverage: "observed" } };
    const lintFinding = { ruleId: lintRuleId, provider: { id: "oxlint", rule: "typescript/no-floating-promises" },
      evidence: { logicalExecutor: lintExecutor }, location: { file: "src/index.ts", line: 4 }, severity: "error" };
    const lintAssessment = reduceAnalysisEvidence(lintPlan,
      { ...report, execution: { records: [lintRecord] }, diagnostics: [lintFinding] }, producer).assessments[0];
    expect(lintAssessment).toMatchObject({ verdict: "violated", reason: "CURRENT_VIOLATION" });
    expect(find(reduceAnalysisEvidence(plan, { ...report, execution: { records: [record, structuredClone(record)] } },
      producer))?.verdict).toBe("passed");
    expect(find(reduceAnalysisEvidence(plan, { ...report, execution: { records: [record, { ...record, status: "failed" }] } },
      producer))?.gaps).toContain("INVALID_REPLY");
    const duplicate = reduceAnalysisEvidence(plan, { ...report, diagnostics: [diagnostic] }, producer,
      [diagnostic, { ...diagnostic, severity: "warning" }]);
    expect(duplicate.evidence[0].findings).toMatchObject([
      { diagnosticIndex: 0, sourceIndex: 0 }, { diagnosticIndex: 0, sourceIndex: 1 },
    ]);
    const suppressed = structuredClone(plan);
    const target = suppressed.obligations.find((entry) => entry.ruleId === ruleId);
    if (!target) throw new Error("Missing project obligation");
    target.controls = { ...target.controls, exceptions: ["src/**"] };
    const sibling = reduceAnalysisEvidence(suppressed, { ...report, execution: { records: [
      { ...record, scope: { ...record.scope, paths: ["other/src/observed.ts"] } },
    ] } }, producer);
    expect(find(sibling)?.verdict).toBe("passed");
    const filtered = reduceAnalysisEvidence(suppressed, { ...report,
      diagnostics: [{ ...diagnostic, location: { file: "src/excepted.ts" } }] }, producer);
    expect(find(filtered)?.verdict).toBe("inconclusive");
    expect(filtered.evidence[0].findings[0]).toMatchObject({ exception: "src/**", effective: false });
    expect([...explainAnalysisEvidence(plan, result)].find((event) => event.type === "EVIDENCE_COMMITTED"))
      .toMatchObject({ workId: "W1", attempt: 1, evidenceIds: find(result)?.evidenceIds });
  });
});
