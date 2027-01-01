import { managedVitestSuiteIds, resolveTestingExecutionPolicyRuleIds, resolveVitestPolicy } from "#src/features/architecture/index.js";
import type { TestingSuiteDeclaration, TestingSystemModel } from "#src/features/architecture/index.js";
import { latestTestRunGroup } from "#src/features/testing/domain/test-evidence.js";
import type { RuntimeEvidence, RuntimeFingerprint, TestExecutionBudgetEvidence, VitestExecutionPolicyEvaluation, VitestExecutionPolicyFinding, VitestExecutionPolicyRuleId, VitestExecutionProfileEvidence } from "#src/features/testing/domain/test-evidence.types.js";

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

const VITEST_POLICY_CHECKS = Object.freeze([
  { ruleId: "TEST-046", field: "isolate" },
  { ruleId: "TEST-047", field: "fileParallelism" },
  { ruleId: "TEST-048", field: "pool" },
  { ruleId: "TEST-049", field: "sequenceConcurrent" },
] as const);
const EXECUTION_POLICY_RULE_IDS = Object.freeze(["TEST-053", "TEST-054", "TEST-055"] as const);

type EnabledVitestPolicyRules = readonly string[] | Readonly<Record<string, readonly string[]>>;
function isVitestPolicyRuleArray(value: EnabledVitestPolicyRules): value is readonly string[] { return Array.isArray(value); }
function runProfiles(run: RuntimeEvidence): unknown[] { return Array.isArray(run.executionProfiles) ? Array.from(run.executionProfiles) : run.executionProfile == null ? [] : [run.executionProfile]; }
function profileIdentity(value: unknown): Record<string, unknown> | null { return isObject(value) && isObject(value.identity) ? value.identity : null; }

function profileDiagnosticMessage({ suiteId, variantId, shard, projectId, field, expected, observed, reason }: {
  suiteId: string; variantId: string; shard: string; projectId: string | null;
  field: string; expected: unknown; observed: unknown; reason?: string;
}) {
  const subject = `Vitest suite ${suiteId}, variant ${variantId}, shard ${shard}, project ${projectId ?? "<default>"}`;
  const actual = observed == null ? "not reported" : JSON.stringify(observed);
  const observation = `${subject} reported ${field} was ${actual}.`;
  if (!reason) return observation;
  if (reason.startsWith("setting-mismatch:")) {
    const option = field === "sequenceConcurrent" ? "sequence.concurrent" : field;
    return `${observation} Set ${option} to ${JSON.stringify(expected)} in the selected Vitest project and remove conflicting CLI overrides.`;
  }
  const context = reason === "missing-execution-profile" ? "No execution profile was recorded."
    : reason === "stale-execution-profile" || reason === "profile-fingerprint-mismatch" ? "The profile does not match current repository inputs."
      : reason === "untrusted-execution-profile" ? "The profile came from an untrusted evidence source."
        : `The profile could not be verified (${reason}).`;
  return `${subject} requires ${field} to be ${JSON.stringify(expected)}. ${context} Run this variant again with the matching Vitest adapter.`;
}

type NewExecutionPolicyRuleId = typeof EXECUTION_POLICY_RULE_IDS[number];
type ExecutionPolicyFinding = VitestExecutionPolicyFinding & { readonly ruleId: NewExecutionPolicyRuleId };

function runIdentity(run: RuntimeEvidence) {
  return { runId: run.runId, suiteId: run.scope?.suiteId ?? run.suiteId,
    variantId: run.scope?.variantId ?? run.variantId, shard: run.scope?.shard ?? run.shard ?? "default" };
}

function evidenceCurrentAndTrusted(run: RuntimeEvidence, suite: TestingSuiteDeclaration, expectedFingerprint?: RuntimeFingerprint): string | null {
  const identity = runIdentity(run);
  if (!text(identity.runId) || !text(identity.suiteId) || !text(identity.variantId) || !text(identity.shard)) return "missing-run-identity";
  const present = (value: unknown) => value !== undefined && value !== null;
  if (identity.suiteId !== suite.id || present(run.suiteId) && run.suiteId !== suite.id ||
      present(run.scope?.suiteId) && run.scope?.suiteId !== suite.id || present(run.variantId) && run.variantId !== identity.variantId ||
      present(run.scope?.variantId) && run.scope?.variantId !== identity.variantId) return "run-identity-mismatch";
  if (run.runner?.id !== suite.runner || suite.runnerVersion && run.runner?.version !== suite.runnerVersion) return "runner-identity-mismatch";
  if (run.execution?.status !== "completed" && run.status !== "completed") return "run-incomplete";
  if (!new Set(["local", "verified-ci"]).has(String(run.trust?.status))) return "untrusted-run";
  const runHash = run.fingerprint?.sha256 ?? run.fingerprint?.value;
  const expectedHash = expectedFingerprint?.sha256 ?? expectedFingerprint?.value;
  if (typeof runHash !== "string" || !/^[a-f0-9]{64}$/i.test(runHash)) return "missing-fingerprint";
  if (expectedHash && runHash !== expectedHash) return "stale-run";
  return null;
}

function validBudgetDecision(value: unknown): value is TestExecutionBudgetEvidence["decision"] {
  if (!isObject(value) || !["resolved", "unconstrained", "over-budget"].includes(String(value.status)) || !isObject(value.limits) ||
    !Array.isArray(value.sources) || !Array.isArray(value.warnings)) return false;
  const positiveOrNull = (number: unknown) => number === null || Number.isSafeInteger(number) && Number(number) > 0;
  const integerOrNull = (number: unknown) => number === null || Number.isSafeInteger(number);
  const limits = value.limits;
  return positiveOrNull(value.maxWorkers) && positiveOrNull(value.maxConcurrency) &&
    ["cpu", "policy", "user", "ci"].every((key) => positiveOrNull(limits[key])) && integerOrNull(limits.memory) &&
    (value.status === "over-budget" ? value.maxWorkers === null && limits.memory !== null && Number(limits.memory) < 1
      : (limits.memory === null || Number(limits.memory) > 0) && (value.maxWorkers === null || limits.cpu !== null)) &&
    value.sources.every((source: unknown) => ["cpu", "memory", "policy", "user", "ci", "fallback"].includes(String(source))) &&
    value.warnings.every((warning: unknown) => typeof warning === "string");
}

function policyFinding({ ruleId, suite, variantId, shard, projectId, expected, observed, status, reason, runId }: {
  ruleId: NewExecutionPolicyRuleId; suite: TestingSuiteDeclaration; variantId: string; shard: string; projectId: string | null;
  expected: unknown; observed?: unknown; status: VitestExecutionPolicyFinding["status"]; reason: string; runId?: string;
}): ExecutionPolicyFinding {
  const actual = observed === undefined ? "not reported" : JSON.stringify(observed);
  const message = ruleId === "TEST-053"
    ? `Test suite ${suite.id}, variant ${variantId}, shard ${shard}, project ${projectId ?? "<default>"} requires environment ${JSON.stringify(expected)}; observed ${actual}. ${reason === "environment-mismatch" ? "Set the selected Vitest project or file override to the declared environment and rerun this variant." : "Run this variant with a v2 adapter that records the required environment proof."}`
    : ruleId === "TEST-054"
      ? `Test suite ${suite.id}, variant ${variantId}, shard ${shard} requires a worker limit no higher than ${JSON.stringify(expected)}; observed ${actual}. ${reason === "worker-limit-exceeded" ? "Lower the worker allocation to the declared cap and rerun this variant." : "Run this suite through the controlled adapter and record its resolved worker limit."}`
      : `Test suite ${suite.id}, variant ${variantId}, shard ${shard} requires case concurrency no higher than ${JSON.stringify(expected)}; observed ${actual}. ${reason === "concurrency-limit-exceeded" ? "Lower case concurrency to the declared cap and rerun this variant." : "Run this suite through the controlled Vitest adapter and record its resolved concurrency limit."}`;
  return { ruleId, suiteId: suite.id, variantId, shard, projectId, owner: suite.owner, status,
    passed: status === "observed" ? true : status === "violation" ? false : null,
    expected, ...(observed === undefined ? {} : { observed }), reason, ...(runId ? { runId } : {}), message };
}

function evaluateEnvironmentProof({ suite, variantId, shard, projectId, runs, profiles, expectedFingerprint }: {
  suite: TestingSuiteDeclaration; variantId: string; shard: string; projectId: string | null; runs: readonly RuntimeEvidence[];
  profiles: readonly { run: RuntimeEvidence; value: unknown; identity: Record<string, unknown> | null }[];
  expectedFingerprint?: RuntimeFingerprint;
}): ExecutionPolicyFinding {
  const environmentProof = suite.executionPolicy?.environmentProof;
  const base = { suite, variantId, shard, projectId, ruleId: "TEST-053" as const, expected: suite.environment };
  if (environmentProof === "none" || !environmentProof) {
    return policyFinding({ ...base, status: "observed", observed: "not-required", reason: "not-applicable" });
  }
  const candidates = profiles.filter(({ identity }) => identity?.suiteId === suite.id && identity.variantId === variantId &&
    identity.shard === shard && identity.projectId === projectId);
  if (candidates.length > 1) return policyFinding({ ...base, status: "execution-error", observed: candidates.length, reason: "duplicate-execution-profile" });
  if (candidates.length === 0) return policyFinding({ ...base, status: profiles.length ? "execution-error" : "unavailable",
    observed: profiles.length ? "identity-mismatch" : undefined, reason: profiles.length ? "profile-identity-mismatch" : "missing-execution-profile" });
  const candidate = candidates[0];
  const runId = candidate.identity?.runId;
  if (!candidate.identity || typeof runId !== "string" || !text(runId) || candidate.run.runId !== runId ||
      !text(candidate.identity.suiteId) || !text(candidate.identity.variantId) || !text(candidate.identity.shard)) {
    return policyFinding({ ...base, status: "execution-error", observed: candidate.identity, reason: "profile-identity-mismatch", runId: text(runId) ? runId : undefined });
  }
  const runError = evidenceCurrentAndTrusted(candidate.run, suite, expectedFingerprint);
  if (runError) return policyFinding({ ...base, status: runError === "stale-run" ? "stale" : runError === "untrusted-run" ? "unavailable" : "execution-error",
    observed: runError, reason: runError, runId });
  const profile = candidate.value as Partial<VitestExecutionProfileEvidence>;
  if (profile.schemaVersion !== 2) return policyFinding({ ...base, status: "unavailable", observed: profile.schemaVersion,
    reason: "missing-v2-environment-profile", runId });
  if (profile.runnerVersion !== suite.runnerVersion || !text(profile.adapterVersion) || profile.complete !== true ||
      profile.inputFingerprint !== (candidate.run.fingerprint?.sha256 ?? candidate.run.fingerprint?.value)) {
    return policyFinding({ ...base, status: "stale", observed: { runnerVersion: profile.runnerVersion, complete: profile.complete },
      reason: "incomplete-or-stale-execution-profile", runId });
  }
  const environment = profile.environment;
  if (!isObject(environment) || environment.declared !== suite.environment || !isObject(environment.project) ||
      !["complete", "partial", "unavailable"].includes(String(environment.observation)) || !Array.isArray(environment.modules)) {
    return policyFinding({ ...base, status: "execution-error", observed: environment, reason: "invalid-environment-profile", runId });
  }
  if (!(environment.project.value === null || text(environment.project.value)) ||
      !(environment.project.source === null || text(environment.project.source))) return policyFinding({ ...base, status: "execution-error",
    observed: environment.project, reason: "invalid-project-environment", runId });
  if (environmentProof === "project") {
    if (!text(environment.project.value) || !text(environment.project.source)) return policyFinding({ ...base, status: "unavailable",
      observed: environment.project, reason: "missing-project-environment", runId });
    const observed = environment.project.value;
    return policyFinding({ ...base, status: observed === suite.environment ? "observed" : "violation", observed,
      reason: observed === suite.environment ? "environment-confirmed" : "environment-mismatch", runId });
  }
  const evaluateModuleEnvironments = (): ExecutionPolicyFinding => {
    if (environment.observation !== "complete") return policyFinding({ ...base, status: "unavailable", observed: environment.observation,
      reason: "incomplete-environment-observation", runId });
    const moduleRecords = environment.modules;
    const byModule = new Map<string, string | null>();
    for (const record of moduleRecords) {
      if (!isObject(record) || !text(record.moduleId) || !(record.environment === null || text(record.environment))) {
        return policyFinding({ ...base, status: "execution-error", observed: record, reason: "invalid-module-environment-record", runId });
      }
      if (byModule.has(record.moduleId)) return policyFinding({ ...base, status: "execution-error", observed: record.moduleId,
        reason: "duplicate-module-environment-record", runId });
      byModule.set(record.moduleId, record.environment);
    }
    const selectedFiles = [...new Set(runs.flatMap((run) => (run.discovery?.selectedFiles ?? []).filter(text)))];
    const projectByFile = new Map<string, Set<string | null>>();
    for (const testCase of runs.flatMap((run) => run.discovery?.cases ?? [])) if (text(testCase.file)) {
      const projects = projectByFile.get(testCase.file) ?? new Set<string | null>();
      projects.add(testCase.project ?? null);
      projectByFile.set(testCase.file, projects);
    }
    const expectedFiles = selectedFiles.filter((file) => {
      const projects = projectByFile.get(file);
      return !projects || projects.has(projectId);
    });
    if (!expectedFiles.length) return policyFinding({ ...base, status: "unavailable", observed: "no-selected-files", reason: "missing-module-scope", runId });
    const missingFiles = expectedFiles.filter((file) => !byModule.has(file) || !text(byModule.get(file)));
    if (missingFiles.length) return policyFinding({ ...base, status: "unavailable", observed: { missingFiles }, reason: "missing-module-environment", runId });
    const mismatches = expectedFiles.filter((file) => byModule.get(file) !== suite.environment)
      .map((file) => ({ moduleId: file, environment: byModule.get(file) }));
    return policyFinding({ ...base, status: mismatches.length ? "violation" : "observed", observed: mismatches.length ? mismatches : suite.environment,
      reason: mismatches.length ? "environment-mismatch" : "environment-confirmed", runId });
  };
  return evaluateModuleEnvironments();
}

function evaluateWorkerAndConcurrencyLimits({ suite, variantId, shard, projectId, runs, expectedFingerprint,
  activeRuleIds, profiles }: { suite: TestingSuiteDeclaration; variantId: string; shard: string; projectId: string | null;
  runs: readonly RuntimeEvidence[]; expectedFingerprint?: RuntimeFingerprint; activeRuleIds: readonly NewExecutionPolicyRuleId[];
  profiles: readonly { run: RuntimeEvidence; value: unknown; identity: Record<string, unknown> | null }[]; }): ExecutionPolicyFinding[] {
  const executionPolicy = suite.executionPolicy;
  if (!executionPolicy) return [];
  const findings: ExecutionPolicyFinding[] = [];
  const matchingReceipts: { run: RuntimeEvidence; receipt: TestExecutionBudgetEvidence }[] = [];
  const allReceipts: { run: RuntimeEvidence; receipt: TestExecutionBudgetEvidence }[] = [];
  for (const run of runs) {
    const receipts = run.executionBudgets ?? (run.executionBudget ? [run.executionBudget] : []);
    for (const receipt of receipts) {
      allReceipts.push({ run, receipt });
      if (isObject(receipt) && isObject(receipt.identity) && receipt.identity.suiteId === suite.id && receipt.identity.variantId === variantId &&
          receipt.identity.shard === shard && receipt.identity.projectId === projectId) matchingReceipts.push({ run, receipt });
    }
  }
  const evaluateLimit = (ruleId: "TEST-054" | "TEST-055") => {
    const workerRule = ruleId === "TEST-054";
    const declaredLimit = workerRule ? executionPolicy.maxWorkers : executionPolicy.maxConcurrency;
    const budgetCapRequired = workerRule && executionPolicy.budget !== null;
    if (!activeRuleIds.includes(ruleId) || declaredLimit === null && !budgetCapRequired) return;
    if (matchingReceipts.length !== 1) {
      const reason = allReceipts.length ? "budget-receipt-identity-mismatch" : "missing-budget-receipt";
      findings.push(policyFinding({ suite, variantId, shard, projectId, ruleId, expected: declaredLimit,
        observed: allReceipts.length ? allReceipts.length : undefined,
        status: allReceipts.length ? "execution-error" : "unavailable", reason }));
      return;
    }
    const { run, receipt } = matchingReceipts[0];
    const runId = isObject(receipt.identity) ? receipt.identity.runId : undefined;
    const base = { suite, variantId, shard, projectId, ruleId, expected: declaredLimit, runId: text(runId) ? runId : undefined };
    if (!text(runId) || runId !== run.runId || !text(receipt.identity.suiteId) || !text(receipt.identity.variantId) || !text(receipt.identity.shard)) {
      findings.push(policyFinding({ ...base, status: "execution-error", observed: receipt.identity, reason: "budget-receipt-identity-mismatch" }));
      return;
    }
    const runError = evidenceCurrentAndTrusted(run, suite, expectedFingerprint);
    if (runError) {
      findings.push(policyFinding({ ...base, status: runError === "stale-run" ? "stale" : runError === "untrusted-run" ? "unavailable" : "execution-error",
        observed: runError, reason: runError }));
      return;
    }
    const checkBudgetReceipt = (): boolean => {
      const declaredBudget = executionPolicy.budget;
      const receiptBudget = receipt.budget;
      const budgetMatches = declaredBudget === null ? receiptBudget === null : isObject(receiptBudget) &&
        receiptBudget.reserveCpu === declaredBudget.reserveCpu && receiptBudget.reserveMiB === declaredBudget.reserveMiB &&
        receiptBudget.workerMiB === declaredBudget.workerMiB;
      if (receipt.schemaVersion !== 1 || !budgetMatches || !validBudgetDecision(receipt.decision) ||
          receipt.decision.maxConcurrency !== executionPolicy.maxConcurrency || receipt.decision.limits.policy !== executionPolicy.maxWorkers || !isObject(receipt.applied)) {
        findings.push(policyFinding({ ...base, status: "execution-error", observed: receipt, reason: "invalid-budget-receipt" }));
        return false;
      }
      return true;
    };
    if (!checkBudgetReceipt()) return;
    const expected = declaredLimit ?? (workerRule && executionPolicy.budget !== null ? receipt.decision.maxWorkers : null);
    const identifiedBase = { ...base, expected };
    const applied = workerRule ? receipt.applied.maxWorkers : receipt.applied.maxConcurrency;
    const resolved = workerRule ? receipt.decision.maxWorkers : receipt.decision.maxConcurrency;
    const positiveOrNull = (value: unknown) => value === null || Number.isSafeInteger(value) && Number(value) > 0;
    const observed = { requestedLimit: resolved, appliedLimit: applied, limits: receipt.decision.limits, budget: receipt.budget,
      sources: receipt.decision.sources, measuredActive: workerRule ? receipt.measurements?.activeWorkers : receipt.measurements?.activeConcurrency };
    if (!positiveOrNull(applied) || !positiveOrNull(resolved)) {
      findings.push(policyFinding({ ...identifiedBase, status: "execution-error", observed, reason: "invalid-budget-limit" }));
      return;
    }
    if (workerRule && receipt.decision.status === "over-budget") {
      findings.push(policyFinding({ ...identifiedBase, status: "violation", observed, reason: "budget-over-limit" }));
      return;
    }
    if (applied === null || resolved === null) {
      findings.push(policyFinding({ ...identifiedBase, status: "unavailable", observed, reason: "missing-applied-limit" }));
      return;
    }
    const checkDeclaredLimits = (): boolean => {
      if (declaredLimit !== null && (resolved > declaredLimit || applied > declaredLimit)) {
        findings.push(policyFinding({ ...identifiedBase, status: "violation", observed, reason: workerRule ? "worker-limit-exceeded" : "concurrency-limit-exceeded" }));
        return false;
      }
      if (workerRule && Object.values(receipt.decision.limits).some((limit) => limit !== null && limit > 0 && resolved > limit)) {
        findings.push(policyFinding({ ...identifiedBase, status: "violation", observed, reason: "worker-limit-exceeded" }));
        return false;
      }
      if (applied > resolved) {
        findings.push(policyFinding({ ...identifiedBase, status: "violation", observed, reason: workerRule ? "worker-limit-exceeded" : "concurrency-limit-exceeded" }));
        return false;
      }
      return true;
    };
    if (!checkDeclaredLimits()) return;
    const checkVitestProfileLimits = (): boolean => {
      if (suite.runner === "vitest") {
        const field = workerRule ? "maxWorkers" : "maxConcurrency";
        const profileCandidates = profiles.filter(({ identity }) => identity?.suiteId === suite.id && identity.variantId === variantId && identity.shard === shard);
        if (!profileCandidates.length) {
          findings.push(policyFinding({ ...identifiedBase, status: "unavailable", observed: undefined, reason: "missing-v2-execution-profile" }));
          return false;
        }
        const profileValues: { projectId: unknown; value: number }[] = [];
        for (const candidate of profileCandidates) {
          const profileRunId = candidate.identity?.runId;
          const profile = candidate.value;
          if (!candidate.identity || !text(profileRunId) || candidate.run.runId !== profileRunId || !isObject(profile)) {
            findings.push(policyFinding({ ...identifiedBase, status: "execution-error", observed: candidate.identity, reason: "profile-identity-mismatch" }));
            return false;
          }
          const profileRunError = evidenceCurrentAndTrusted(candidate.run, suite, expectedFingerprint);
          if (profileRunError || profile.schemaVersion !== 2 || profile.runnerVersion !== suite.runnerVersion ||
              !text(profile.adapterVersion) || profile.complete !== true ||
              profile.inputFingerprint !== (candidate.run.fingerprint?.sha256 ?? candidate.run.fingerprint?.value)) {
            findings.push(policyFinding({ ...identifiedBase, status: profileRunError === "stale-run" ? "stale" : "unavailable",
              observed: profileRunError ?? { schemaVersion: profile.schemaVersion, runnerVersion: profile.runnerVersion, complete: profile.complete },
              reason: profileRunError ?? "missing-v2-execution-profile", runId: profileRunId }));
            return false;
          }
          if (!isObject(profile.settings)) {
            findings.push(policyFinding({ ...identifiedBase, status: "unavailable", observed: undefined, reason: `missing-profile-setting:${field}`, runId: profileRunId }));
            return false;
          }
          const setting = profile.settings[field];
          const normalized = typeof setting === "number" ? setting
            : typeof setting === "string" && /^\d+$/.test(setting) ? Number(setting) : null;
          if (normalized === null || !Number.isSafeInteger(normalized) || normalized <= 0) {
            findings.push(policyFinding({ ...identifiedBase, status: setting === null || setting === undefined ? "unavailable" : "execution-error",
              observed: setting, reason: setting === null || setting === undefined ? `missing-profile-setting:${field}` : `invalid-profile-setting:${field}`, runId: profileRunId }));
            return false;
          }
          profileValues.push({ projectId: candidate.identity.projectId, value: normalized });
          if (normalized > (declaredLimit ?? resolved)) {
            findings.push(policyFinding({ ...identifiedBase, status: "violation", observed: { profileSetting: setting, projectId: candidate.identity.projectId },
              reason: workerRule ? "worker-limit-exceeded" : "concurrency-limit-exceeded", runId: profileRunId }));
            return false;
          }
          if (normalized !== applied || normalized !== resolved) {
            findings.push(policyFinding({ ...identifiedBase, status: "execution-error", observed: { profileSetting: setting,
              appliedLimit: applied, resolvedLimit: resolved, projectId: candidate.identity.projectId },
              reason: `profile-setting-mismatch:${field}`, runId: profileRunId }));
            return false;
          }
        }
        if (!profileValues.length) {
          findings.push(policyFinding({ ...identifiedBase, status: "unavailable", observed: undefined, reason: `missing-profile-setting:${field}` }));
          return false;
        }
      }
      return true;
    };
    if (!checkVitestProfileLimits()) return;
    const measured = workerRule ? receipt.measurements?.activeWorkers : receipt.measurements?.activeConcurrency;
    if (measured !== undefined && measured !== null && (!Number.isSafeInteger(measured) || measured < 0)) {
      findings.push(policyFinding({ ...identifiedBase, status: "execution-error", observed, reason: "invalid-runtime-measurement" }));
      return;
    }
    if (measured !== undefined && measured !== null && measured > (declaredLimit ?? resolved)) {
      findings.push(policyFinding({ ...identifiedBase, status: "violation", observed, reason: workerRule ? "worker-limit-exceeded" : "concurrency-limit-exceeded" }));
      return;
    }
    findings.push(policyFinding({ ...identifiedBase, status: "observed", observed, reason: "declared-limit-confirmed" }));
  };
  evaluateLimit("TEST-054");
  evaluateLimit("TEST-055");
  return findings;
}

/** Evaluate only runtime facts attached to current, trusted run receipts. */
export function evaluateVitestExecutionPolicy({ system, runs, expectedFingerprints = {}, enabledRuleIds, suiteIds, targets }: {
  readonly system: TestingSystemModel;
  readonly runs: readonly RuntimeEvidence[];
  readonly expectedFingerprints?: Readonly<Record<string, RuntimeFingerprint>>;
  /** Omit to enable all rules. A suite keyed record supports owner-specific controls. */
  readonly enabledRuleIds?: EnabledVitestPolicyRules;
  /** Restrict an interactive run to the suite being executed; verification defaults to the full declared scope. */
  readonly suiteIds?: readonly string[];
  /** Restrict a gate or single run to its selected variants. */
  readonly targets?: readonly { readonly suiteId: string; readonly variantId: string }[];
}): VitestExecutionPolicyEvaluation {
  const policy = resolveVitestPolicy(system);
  const selectedSuites = suiteIds ? new Set(suiteIds) : null;
  const managedIds = new Set(policy ? managedVitestSuiteIds(system) : []);
  const managedSuites = policy ? system.suites.filter(({ id }) => managedIds.has(id) && (!selectedSuites || selectedSuites.has(id))) : [];
  const selectedTargets = targets ? new Set(targets.map(({ suiteId, variantId }) => `${suiteId}:${variantId}`)) : null;
  const v3Suites = system.apiVersion === "monoatlas.testing-system/v3"
    ? system.suites.filter(({ id }) => (!selectedSuites || selectedSuites.has(id)) &&
      resolveTestingExecutionPolicyRuleIds(system, id).some((ruleId) => EXECUTION_POLICY_RULE_IDS.includes(ruleId as NewExecutionPolicyRuleId))) : [];
  const eligibleSuites = [...new Map([...managedSuites, ...v3Suites].map((suite) => [suite.id, suite])).values()];
  const rulesAvailableFor = (suiteId: string): readonly VitestExecutionPolicyRuleId[] => [
    ...(managedIds.has(suiteId) && policy ? VITEST_POLICY_CHECKS.map(({ ruleId }) => ruleId) : []),
    ...resolveTestingExecutionPolicyRuleIds(system, suiteId).filter((ruleId): ruleId is NewExecutionPolicyRuleId =>
      EXECUTION_POLICY_RULE_IDS.includes(ruleId as NewExecutionPolicyRuleId)),
  ];
  const activeRuleIds = (suiteId: string): readonly VitestExecutionPolicyRuleId[] => {
    const available = rulesAvailableFor(suiteId);
    if (enabledRuleIds === undefined) return available;
    const enabled = isVitestPolicyRuleArray(enabledRuleIds) ? enabledRuleIds : enabledRuleIds[suiteId] ?? [];
    return available.filter((ruleId) => enabled.includes(ruleId));
  };
  const anyActive = eligibleSuites.some((suite) => suite.variants.some((variant) =>
    (!selectedTargets || selectedTargets.has(`${suite.id}:${variant.id}`)) && activeRuleIds(suite.id).length > 0));
  if (!eligibleSuites.length || !anyActive) return { status: "not-applicable", passed: true, policy: policy ?? null, findings: [], limitations: [] };

  const findings: VitestExecutionPolicyFinding[] = [];
  const limitations: string[] = [];
  const hasVitestSettingsChecks = (suiteId: string) => VITEST_POLICY_CHECKS.some(({ ruleId }) => activeRuleIds(suiteId).includes(ruleId));
  for (const suite of eligibleSuites) for (const variant of suite.variants) {
    if (selectedTargets && !selectedTargets.has(`${suite.id}:${variant.id}`)) continue;
    const enabledForSuite = activeRuleIds(suite.id);
    if (!enabledForSuite.length) continue;
    const expectedFingerprint = expectedFingerprints[`${suite.id}:${variant.id}`];
    const currentGroup = latestTestRunGroup(runs, suite.id, variant.id, expectedFingerprint);
      const scopedRuns = currentGroup;
    const declaredShards = variant.shards?.length ? variant.shards : [...new Set(scopedRuns.map((run) =>
      typeof run.scope?.shard === "string" ? run.scope.shard : typeof run.shard === "string" ? run.shard : "default"))];
    for (const shard of declaredShards.length ? declaredShards : ["default"]) {
      const expectedProjectIds: (string | null)[] = variant.project !== null ? [variant.project] : (() => {
        const ids = new Set<string | null>();
        for (const run of scopedRuns) {
          if ((run.scope?.shard ?? run.shard ?? "default") !== shard) continue;
          for (const testCase of [...(run.cases ?? []), ...(run.attempts ?? []), ...(run.discovery?.cases ?? [])]) {
            if (testCase.project !== undefined) ids.add(testCase.project ?? null);
          }
          for (const profile of runProfiles(run)) {
            const identity = profileIdentity(profile);
            if (typeof identity?.projectId === "string" || identity?.projectId === null) ids.add(identity.projectId);
          }
          for (const receipt of run.executionBudgets ?? (run.executionBudget ? [run.executionBudget] : [])) {
            if (typeof receipt.identity?.projectId === "string" || receipt.identity?.projectId === null) ids.add(receipt.identity.projectId);
          }
        }
        return ids.size ? [...ids] : [null];
      })();
      const runsForShard = scopedRuns.filter((run) => (run.scope?.shard ?? run.shard ?? "default") === shard);
      const profiles = runsForShard
        .flatMap((run) => runProfiles(run).map((value) => ({ run, value, identity: profileIdentity(value) })));
      const newRuleIds = enabledForSuite.filter((ruleId): ruleId is NewExecutionPolicyRuleId =>
        EXECUTION_POLICY_RULE_IDS.includes(ruleId as NewExecutionPolicyRuleId));
      findings.push(...evaluateWorkerAndConcurrencyLimits({ suite, variantId: variant.id, shard, projectId: variant.project ?? null,
        runs: runsForShard, expectedFingerprint, activeRuleIds: newRuleIds, profiles }));
      for (const projectId of expectedProjectIds) {
        const evaluateProject = () => {
          const base = { suiteId: suite.id, variantId: variant.id, shard, projectId, owner: suite.owner };
          if (newRuleIds.includes("TEST-053")) {
            const environmentFinding = evaluateEnvironmentProof({ suite, variantId: variant.id, shard, projectId, runs: runsForShard,
              profiles, expectedFingerprint });
            findings.push(environmentFinding);
          }
          if (!policy || !hasVitestSettingsChecks(suite.id)) return;
          const profileCandidates = profiles.filter(({ identity }) => identity && identity.suiteId === suite.id &&
            identity.variantId === variant.id && identity.shard === shard && identity.projectId === projectId);
          const failAll = (status: "unavailable" | "stale" | "execution-error", reason: string, runId?: string) => {
            for (const check of VITEST_POLICY_CHECKS) if (enabledForSuite.includes(check.ruleId)) {
              findings.push({ ...base, ruleId: check.ruleId, status, passed: null, expected: policy.execution[check.field],
                reason, ...(runId ? { runId } : {}), message: profileDiagnosticMessage({ ...base, field: check.field,
                  expected: policy.execution[check.field], observed: undefined, reason }) });
            }
          };
          if (profileCandidates.length > 1) { failAll("execution-error", "duplicate-execution-profile"); return; }
          if (!profileCandidates.length) {
            const anyProfile = profiles.length > 0;
            failAll(anyProfile ? "execution-error" : "unavailable", anyProfile ? "profile-identity-mismatch" : "missing-execution-profile");
            return;
          }
          const candidate = profileCandidates[0];
          if (!candidate?.identity) { failAll("execution-error", "profile-identity-mismatch"); return; }
          const identity = candidate.identity;
          const profileEvidence = candidate.value as Partial<VitestExecutionProfileEvidence>;
          const runId = identity.runId;
          if (typeof runId !== "string" || !runId || candidate.run.runId !== runId) {
            failAll("execution-error", "run-identity-mismatch", typeof runId === "string" ? runId : undefined);
            return;
          }
          if (profileEvidence.schemaVersion !== 1 && profileEvidence.schemaVersion !== 2) { failAll("execution-error", "unsupported-profile-version", runId); return; }
          if (identity.projectId !== projectId) { failAll("execution-error", "project-identity-mismatch", runId); return; }
          if (profileEvidence.runnerVersion !== suite.runnerVersion) { failAll("execution-error", "runner-version-mismatch", runId); return; }
          const runHash = candidate.run.fingerprint?.value ?? candidate.run.fingerprint?.sha256;
          const actualFingerprint = profileEvidence.inputFingerprint;
          const expectedHash = expectedFingerprint?.value ?? expectedFingerprint?.sha256;
          if (expectedHash && (actualFingerprint !== expectedHash || runHash !== expectedHash)) {
            failAll("stale", "stale-execution-profile", runId);
            return;
          }
          if (typeof actualFingerprint !== "string" || !/^[a-f0-9]{64}$/i.test(actualFingerprint) || actualFingerprint !== runHash) {
            failAll("stale", "profile-fingerprint-mismatch", runId);
            return;
          }
          const trusted = new Set(["local", "verified-ci"]).has(String(candidate.run.trust?.status));
          if (!trusted || profileEvidence.complete !== true || !text(profileEvidence.adapterVersion)) {
            const reason = !trusted ? "untrusted-execution-profile" : !text(profileEvidence.adapterVersion)
              ? "missing-adapter-version" : "incomplete-execution-profile";
            failAll("unavailable", reason, runId);
            return;
          }
          for (const check of VITEST_POLICY_CHECKS) {
            if (!enabledForSuite.includes(check.ruleId)) continue;
            const expected = policy.execution[check.field];
            const observed = profileEvidence.settings?.[check.field];
            const missing = observed === null || observed === undefined;
            const validType = check.field === "pool" ? typeof observed === "string" : typeof observed === "boolean";
            const status = missing ? "unavailable" : !validType ? "execution-error" : observed === expected ? "observed" : "violation";
            const reason = missing ? `missing-setting:${check.field}` : !validType ? `invalid-setting-type:${check.field}`
              : observed === expected ? undefined : `setting-mismatch:${check.field}`;
            findings.push({ ...base, ruleId: check.ruleId, expected, observed, status,
              passed: status === "observed" ? true : status === "violation" ? false : null,
              ...(reason ? { reason } : {}), runId,
              message: profileDiagnosticMessage({ ...base, field: check.field, expected, observed, reason }) });
          }
        };
        evaluateProject();
      }
    }
  }
  if (!findings.length) return { status: "not-applicable", passed: true, policy: policy ?? null, findings: [], limitations: [] };
  const statuses = new Set(findings.map(({ status }) => status));
  const hasErrorViolation = findings.some(({ ruleId, status }) => status === "violation" && ruleId !== "TEST-047");
  const status = statuses.has("execution-error") ? "execution-error" : hasErrorViolation ? "failed" : statuses.has("stale") ? "stale"
    : statuses.has("unavailable") ? "insufficient" : statuses.has("violation") ? "warning" : "passed";
  const missingMeasurement = (ruleId: "TEST-054" | "TEST-055") =>
    findings.some((finding) => finding.ruleId === ruleId && finding.status === "observed" &&
      (!isObject(finding.observed) || finding.observed.measuredActive == null));
  if (missingMeasurement("TEST-054")) limitations.push("active-worker-measurement-unavailable");
  if (missingMeasurement("TEST-055")) limitations.push("active-concurrency-measurement-unavailable");
  return { status, passed: status === "passed" || status === "warning", policy: policy ?? null, findings,
    limitations: [...new Set([...limitations, ...(status === "warning" ? ["vitest-file-parallelism-disabled"] : [])])] };
}
