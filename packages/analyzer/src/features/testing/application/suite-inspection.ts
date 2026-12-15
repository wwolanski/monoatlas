import type { TestingSuiteDeclaration, TestingSystemModel } from "#src/features/architecture/index.js";
import { matchesPathGlob } from "#src/features/architecture/primitives.js";
import { calculateTestWorkerBudget } from "#src/features/testing/domain/test-budget.js";
import type { TestBudgetInputs } from "#src/features/testing/domain/test-budget.types.js";
import type { RuntimeEvidence, VitestExecutionPolicyFinding } from "#src/features/testing/domain/test-evidence.types.js";

interface SuiteInspectionInput {
  system: TestingSystemModel;
  suites: readonly TestingSuiteDeclaration[];
  selectedPath?: string;
  runs: readonly RuntimeEvidence[];
  findings: readonly VitestExecutionPolicyFinding[];
  capabilities?: Readonly<Record<string, Readonly<Record<string, { status: string }>>>>;
  inputs?: TestBudgetInputs;
}

function argument(id: string) {
  return /^[\w./-]+$/.test(id) ? id : "'" + id.replaceAll("'", "'\\''") + "'";
}

function slowestModules(runs: readonly RuntimeEvidence[]) {
  return runs.flatMap((run) => {
    const started = Date.parse(String(run.execution?.startedAt ?? run.startedAt));
    const finished = Date.parse(String(run.execution?.finishedAt ?? run.finishedAt));
    const wallMs = finished >= started ? finished - started : null;
    const profiles = run.executionProfiles ?? (run.executionProfile ? [run.executionProfile] : []);
    return profiles.flatMap((profile) => (profile.modules ?? []).flatMap(({ moduleId, startedAtMs, endedAtMs }) => {
      const durationMs = endedAtMs - startedAtMs;
      return Number.isFinite(durationMs) && durationMs >= 0 ? [{ moduleId, durationMs, wallMs,
        variantId: profile.identity.variantId, shard: profile.identity.shard, runId: profile.identity.runId }] : [];
    }));
  }).sort((left, right) => right.durationMs - left.durationMs || left.moduleId.localeCompare(right.moduleId)).slice(0, 5);
}

/** Provide every matching path and gate. A fresh host estimate is separate from stored execution facts. */
export function describeTestSuites(input: SuiteInspectionInput): ReturnType<typeof describeSuite>[] {
  return input.suites.map((suite) => describeSuite(suite, input));
}

function describeSuite(suite: TestingSuiteDeclaration, { system, selectedPath, runs, findings, capabilities, inputs }: SuiteInspectionInput) {
  const gates = system.gates.filter((gate) => gate.requiredSuites.some(({ suite: id }) => id === suite.id));
  const evidence = runs.filter((run) => (run.scope?.suiteId ?? run.suiteId) === suite.id);
  const variants = suite.variants.map((variant) => ({
    ...variant, gates: gates.filter((gate) => gate.requiredSuites.some((entry) =>
      entry.suite === suite.id && entry.variants.includes(variant.id))).map(({ id }) => id),
    command: `matlas tests run --suite ${suite.id} --variant ${argument(variant.id)}`,
  }));
  return {
    suiteId: suite.id, owner: suite.owner, runner: suite.runner, runnerVersion: suite.runnerVersion,
    environment: suite.environment, executionPolicy: suite.executionPolicy ?? null,
    matchedPatterns: suite.files.include.filter((pattern) => !selectedPath || matchesPathGlob(selectedPath, pattern)),
    excludedPatterns: suite.files.exclude, prerequisites: suite.prerequisites, participants: suite.participants,
    requiredCapabilities: suite.requiredCapabilities, capabilities: capabilities?.[suite.id] ?? {},
    variants, gates: gates.map(({ id }) => id),
    repairCommands: [...variants.map(({ command }) => command), ...gates.flatMap(({ id }) =>
      [`matlas tests run --gate ${argument(id)}`, `matlas tests verify --gate ${argument(id)}`])],
    missingEvidence: findings.filter((entry) => entry.suiteId === suite.id && entry.enabled !== false && entry.passed === null),
    budgetPreview: suite.executionPolicy && inputs ? calculateTestWorkerBudget(suite.executionPolicy, inputs) : null,
    recordedBudgets: evidence.flatMap((run) => run.executionBudget ? [{ runId: run.executionBudget.identity.runId, ...run.executionBudget }] : []),
    slowestModules: slowestModules(evidence),
  };
}
