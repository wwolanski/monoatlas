import type { TestingFindingReport, TestingReportView, TestingSuitePlan, TestingSuiteReport } from "@web/features/test-system/ui/model/testing-report.types.js";

type JsonRecord = Record<string, unknown>;
type VariantDiscoveryFacts = { expectedFiles: string[] | null; selectedFiles: string[] | null };

const record = (value: unknown): JsonRecord => value && typeof value === "object" && !Array.isArray(value)
  ? value as JsonRecord : {};
const MAX_PROJECTED_ITEMS = 500;
const array = (value: unknown): unknown[] => Array.isArray(value) ? value.slice(0, MAX_PROJECTED_ITEMS) : [];
const text = (value: unknown, fallback = "unknown"): string => typeof value === "string" && value.trim()
  ? value.slice(0, 2_000) : fallback;
const optionalCount = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null;
const countFact = (value: unknown): number | null => Array.isArray(value) ? value.length : optionalCount(value);
function detail(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "string") return value.slice(0, 2_000);
  try { return JSON.stringify(value).slice(0, 2_000); } catch { return "Unable to render this detail."; }
}
function containsCappedArray(value: unknown): boolean {
  const pending: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  let visited = 0;
  while (pending.length && visited < 10_000) {
    const current = pending.pop()!;
    visited += 1;
    if (Array.isArray(current.value)) {
      if (current.value.length > MAX_PROJECTED_ITEMS) return true;
      if (current.depth < 32) current.value.forEach((entry) => pending.push({ value: entry, depth: current.depth + 1 }));
    } else if (current.value && typeof current.value === "object" && current.depth < 32) {
      const entries = Object.values(current.value);
      if (entries.length > MAX_PROJECTED_ITEMS) return true;
      entries.forEach((entry) => pending.push({ value: entry, depth: current.depth + 1 }));
    }
  }
  return pending.length > 0;
}
const hashOf = (value: unknown): string | null => {
  if (typeof value === "string" && value.trim()) return value;
  const entry = record(value);
  const hash = entry.sha256 ?? entry.value;
  return typeof hash === "string" && hash.trim() ? hash : null;
};
function attemptGroups(value: unknown): Map<string, JsonRecord[]> {
  const grouped = new Map<string, JsonRecord[]>();
  for (const raw of array(value)) {
    const attempt = record(raw);
    const caseId = text(attempt.caseId ?? attempt.id, "");
    if (!caseId) continue;
    grouped.set(caseId, [...(grouped.get(caseId) ?? []), attempt]);
  }
  return grouped;
}

function finalAttempt(attempts: readonly JsonRecord[]): JsonRecord {
  return [...attempts].sort((left, right) => {
    const leftAttempt = optionalCount(left.attempt);
    const rightAttempt = optionalCount(right.attempt);
    if (leftAttempt === null || rightAttempt === null) return 0;
    return leftAttempt - rightAttempt;
  }).at(-1) ?? {};
}

function freshnessLabel({
  reportFreshness, run, suite, fingerprint,
}: { reportFreshness: unknown; run: JsonRecord; suite: JsonRecord; fingerprint: string | null }): string {
  const explicit = text(record(reportFreshness).status, "");
  const reasons = [...array(suite.reasons), ...array(run.reasons)].map(String);
  if (run.inputsUnchanged === false || suite.inputsUnchanged === false || reasons.includes("inputs-changed-during-run")) {
    return "stale (inputs changed)";
  }
  if (reasons.includes("stale-fingerprint") || reasons.includes("fingerprint-mismatch")) return "stale (fingerprint mismatch)";
  if (explicit === "current") return "current (reported)";
  if (!fingerprint || reasons.includes("missing-fingerprint")) return "unknown";
  if (run.inputsUnchanged === true || suite.inputsUnchanged === true || suite.status === "passed" && reasons.length === 0) {
    return "current (reported)";
  }
  return "hash reported; freshness unknown";
}

function attemptFacts(run: JsonRecord, evaluation: JsonRecord, declaration: JsonRecord): Pick<TestingSuiteReport, "cases" | "skipped" | "flaky" | "quarantine"> {
  const attempts = attemptGroups(run.attempts);
  const attemptValues = [...attempts.values()];
  const hasAttempts = Array.isArray(run.attempts);
  const attemptsHaveCaseIds = hasAttempts && array(run.attempts).every((entry) => Boolean(text(record(entry).caseId ?? record(entry).id, "")));
  const finalStatuses = attemptValues.map((group) => text(finalAttempt(group).status, ""));
  return {
    cases: hasAttempts ? attemptsHaveCaseIds ? attempts.size : null : optionalCount(evaluation.observedCases ?? declaration.observedCases),
    skipped: hasAttempts && attemptsHaveCaseIds
      ? finalStatuses.filter((status) => ["skipped", "todo", "expected-failure"].includes(status)).length
      : hasAttempts ? null : countFact(record(evaluation.outcomes).skipped ?? evaluation.skipped),
    flaky: hasAttempts && attemptsHaveCaseIds ? attemptValues.filter((group) => {
      const statuses = group.map((entry) => text(entry.status, ""));
      return statuses.includes("failed") && finalAttempt(group).status === "passed";
    }).length : hasAttempts ? null : countFact(record(evaluation.outcomes).flaky ?? evaluation.flaky),
    quarantine: hasAttempts && attemptsHaveCaseIds && attemptValues.some((group) => group.some((attempt) => attempt.quarantined === true))
      ? attemptValues.filter((group) => group.some((attempt) => attempt.quarantined === true)).length
      : hasAttempts && !attemptsHaveCaseIds ? null : countFact(evaluation.quarantined ?? evaluation.quarantine ?? declaration.quarantined ?? declaration.quarantine),
  };
}

function projectSuite({
  declaration, evaluation, run, variantId, shard, reportFreshness, variantDiscoveryFacts,
}: {
  declaration: JsonRecord;
  evaluation: JsonRecord;
  run: JsonRecord;
  variantId?: string;
  shard?: string;
  reportFreshness: unknown;
  variantDiscoveryFacts?: VariantDiscoveryFacts;
}): TestingSuiteReport {
  const scope = record(run.scope);
  const suiteId = text(scope.suiteId ?? run.suiteId ?? evaluation.suiteId ?? evaluation.id ?? declaration.id);
  const selectedVariant = variantId ?? text(scope.variantId ?? run.variantId ?? evaluation.variantId, "unknown");
  const selectedShard = shard ?? text(scope.shard ?? run.shard, "all");
  const discovery = record(run.discovery ?? evaluation.discovery ?? declaration.discovery);
  const expectedFiles = variantDiscoveryFacts ? variantDiscoveryFacts.expectedFiles : discovery.expectedFiles;
  const selectedFiles = variantDiscoveryFacts ? variantDiscoveryFacts.selectedFiles : discovery.selectedFiles;
  const selectedFileSet = new Set(array(selectedFiles).map(String));
  const missingFilePaths = Array.isArray(expectedFiles) && Array.isArray(selectedFiles)
    ? [...new Set(array(expectedFiles).map(String).filter((file) => !selectedFileSet.has(file)))] : null;
  const missingFiles = missingFilePaths?.length ?? null;
  const reasons = [...new Set([
    ...array(evaluation.reasons).map(String),
    ...array(run.reasons).map(String),
    ...(missingFilePaths ?? []).map((file) => `missing-discovered-file:${file}`),
  ])];
  const fingerprint = hashOf(run.fingerprint) ?? hashOf(evaluation.fingerprint) ?? hashOf(declaration.fingerprint);
  const participantsValue = Array.isArray(evaluation.participants) ? evaluation.participants : declaration.participants;
  const participants = array(participantsValue).map((entry) => {
    const participant = record(entry);
    return { owner: text(participant.owner), kind: text(participant.kind) };
  });
  const paths = record(evaluation.paths ?? declaration.paths);
  const files = record(evaluation.files ?? declaration.files);
  const expectedLocation = text(evaluation.expectedLocation ?? declaration.expectedLocation ?? paths.expected ?? array(files.include).join(", "));
  const suiteStatus = text(evaluation.status, text(record(run.execution).status, text(run.status, "not-run")));
  const suiteDiscovery = record(evaluation.discovery ?? declaration.discovery);
  const undiscoveredFromReasons = reasons.filter((reason) => reason.startsWith("missing-discovered-file:")).length;
  const undiscovered = missingFiles ?? countFact(evaluation.undiscovered ?? declaration.undiscovered ?? suiteDiscovery.undiscovered)
    ?? (undiscoveredFromReasons ? undiscoveredFromReasons : null);

  return {
    key: `${suiteId}:${selectedVariant}:${selectedShard}`,
    suiteId,
    variantId: selectedVariant,
    shard: selectedShard,
    owner: text(evaluation.owner ?? declaration.owner),
    level: text(evaluation.level ?? evaluation.kind ?? declaration.level ?? declaration.kind),
    runner: text(evaluation.runner ?? declaration.runner),
    status: suiteStatus,
    expectedLocation,
    participants,
    ...attemptFacts(run, evaluation, declaration),
    unassigned: countFact(evaluation.unassigned ?? declaration.unassigned ?? suiteDiscovery.unassigned),
    undiscovered,
    fingerprint,
    freshness: freshnessLabel({ reportFreshness, run, suite: evaluation, fingerprint }),
    reasons,
  };
}

function suiteRows(reportSuites: unknown[], declaredSuites: unknown[], runs: unknown[], reportFreshness: unknown): TestingSuiteReport[] {
  const declarations = declaredSuites.map(record);
  const evaluations = reportSuites.map(record);
  const findDeclaration = (suiteId: string): JsonRecord => declarations.find((suite) => text(suite.id ?? suite.suiteId, "") === suiteId) ?? {};
  const findEvaluation = (suiteId: string, variantId: string): JsonRecord => evaluations.find((suite) =>
    text(suite.suiteId ?? suite.id, "") === suiteId && text(suite.variantId, "") === variantId) ?? {};

  if (runs.length) {
    const variantDiscovery = new Map<string, {
      expectedFiles: Set<string>;
      selectedFiles: Set<string>;
      expectedRunCount: number;
      selectedRunCount: number;
      runCount: number;
    }>();
    for (const value of runs) {
      const run = record(value);
      const scope = record(run.scope);
      const suiteId = text(scope.suiteId ?? run.suiteId ?? run.id);
      const variantId = text(scope.variantId ?? run.variantId, "unknown");
      const key = `${suiteId}:${variantId}`;
      const facts = variantDiscovery.get(key) ?? {
        expectedFiles: new Set<string>(), selectedFiles: new Set<string>(), expectedRunCount: 0, selectedRunCount: 0, runCount: 0,
      };
      facts.runCount += 1;
      const discovery = record(run.discovery);
      if (Array.isArray(discovery.expectedFiles)) {
        facts.expectedRunCount += 1;
        for (const file of discovery.expectedFiles) if (typeof file === "string") facts.expectedFiles.add(file);
      }
      if (Array.isArray(discovery.selectedFiles)) {
        facts.selectedRunCount += 1;
        for (const file of discovery.selectedFiles) if (typeof file === "string") facts.selectedFiles.add(file);
      }
      variantDiscovery.set(key, facts);
    }
    const rows = runs.map((value) => {
      const run = record(value);
      const scope = record(run.scope);
      const suiteId = text(scope.suiteId ?? run.suiteId ?? run.id);
      const variantId = text(scope.variantId ?? run.variantId, "unknown");
      const evaluation = findEvaluation(suiteId, variantId);
      const declaration = findDeclaration(suiteId);
      const facts = variantDiscovery.get(`${suiteId}:${variantId}`);
      const variantDiscoveryFacts = facts && (facts.expectedRunCount > 0 || facts.selectedRunCount > 0) ? {
        expectedFiles: facts.expectedRunCount > 0 ? [...facts.expectedFiles] : null,
        selectedFiles: facts.selectedRunCount === facts.runCount ? [...facts.selectedFiles] : null,
      } : undefined;
      return projectSuite({ declaration, evaluation, run, reportFreshness, variantDiscoveryFacts });
    });
    const represented = new Set(rows.map(({ suiteId, variantId }) => `${suiteId}:${variantId}`));
    for (const evaluation of evaluations) {
      const suiteId = text(evaluation.suiteId ?? evaluation.id, "");
      const variantId = text(evaluation.variantId, "unknown");
      if (suiteId && !represented.has(`${suiteId}:${variantId}`)) {
        rows.push(projectSuite({ declaration: findDeclaration(suiteId), evaluation, run: {}, reportFreshness }));
      }
    }
    return uniqueSuiteKeys(rows);
  }

  const sources = evaluations.length ? evaluations : declarations;
  const rows: TestingSuiteReport[] = [];
  for (const source of sources) {
    const suite = source;
    const suiteId = text(suite.suiteId ?? suite.id, "");
    const declaration = findDeclaration(suiteId);
    const variants = array(declaration.variants ?? suite.variants).map(record);
    const declaredVariantId = text(suite.variantId, "");
    if (declaredVariantId) {
      rows.push(projectSuite({ declaration, evaluation: suite, run: {}, reportFreshness }));
      continue;
    }
    if (variants.length) {
      for (const variant of variants) {
        const variantId = text(variant.id, "unknown");
        const shards = array(variant.shards).length ? array(variant.shards).map((entry) =>
          typeof entry === "string" ? entry : text(record(entry).id, "unknown")) : ["all"];
        for (const shard of shards) rows.push(projectSuite({ declaration, evaluation: suite, run: {}, variantId, shard, reportFreshness }));
      }
    } else rows.push(projectSuite({ declaration, evaluation: suite, run: {}, reportFreshness }));
  }
  return uniqueSuiteKeys(rows);
}

function capabilityEntries(report: JsonRecord, staticReport: JsonRecord, system: JsonRecord): { name: string; status: string }[] {
  const entries = new Map<string, string>();
  const add = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const raw of value) {
        const capability = record(raw);
        const name = text(capability.id ?? capability.name, "");
        if (name) entries.set(name, text(capability.status));
      }
      return;
    }
    for (const [name, raw] of Object.entries(record(value))) {
      const capability = record(raw);
      entries.set(name, text(capability.status ?? raw));
    }
  };
  add(staticReport.capabilities);
  add(system.capabilities);
  add(report.capabilities);
  return [...entries].map(([name, status]) => ({ name, status }));
}

function uniqueSuiteKeys(rows: TestingSuiteReport[]): TestingSuiteReport[] {
  const used = new Set<string>();
  return rows.map((row, index) => {
    if (!used.has(row.key)) {
      used.add(row.key);
      return row;
    }
    let key = `${row.key}:${index + 1}`;
    let suffix = 1;
    while (used.has(key)) key = `${row.key}:${index + 1}:${suffix++}`;
    used.add(key);
    return { ...row, key };
  });
}

function suitePlans(value: unknown): TestingSuitePlan[] {
  return array(value).map((raw) => {
    const plan = record(raw);
    return {
      suiteId: text(plan.suiteId), owner: text(plan.owner), runner: text(plan.runner), runnerVersion: text(plan.runnerVersion, "unspecified"),
      environment: text(plan.environment), matchedPatterns: array(plan.matchedPatterns).map(String),
      excludedPatterns: array(plan.excludedPatterns).map(String), executionPolicy: plan.executionPolicy ?? null,
      budgetPreview: plan.budgetPreview ?? null, recordedBudgets: array(plan.recordedBudgets),
      variants: array(plan.variants), gates: array(plan.gates),
      repairCommands: array(plan.repairCommands).map((entry) => text(entry)),
      prerequisites: array(plan.prerequisites), missingEvidence: array(plan.missingEvidence),
      slowestModules: array(plan.slowestModules),
    };
  });
}

function findingReport(value: unknown): TestingFindingReport {
  const item = record(value);
  const location = record(item.location);
  const scope = item.scope ?? item.owner ?? item.suiteId;
  return {
    ruleId: text(item.ruleId ?? item.code),
    status: text(item.status, item.passed === false ? "failed" : "observed"),
    message: text(item.message ?? item.details ?? item.reason, ""),
    location: detail(location.path ?? location.file ?? item.path ?? item.file ?? item.location),
    scope: detail(scope),
    expected: detail(item.expected),
    observed: detail(item.observed),
    cause: detail(item.cause ?? item.reason),
    repair: detail(item.repair ?? item.fix),
    verification: detail(item.verification ?? item.verify),
  };
}

/** Accept only MonoAtlas projections. A runner's raw JSON is not normalized evidence. */
export function normalizeTestingReport(value: unknown): TestingReportView {
  const report = record(value);
  const operationReport = report.apiVersion === "monoatlas.test-operation/v1";
  const nestedResult = record(report.result);
  const payload = operationReport && Object.keys(nestedResult).length ? nestedResult : report;
  const system = record(payload.system);
  const staticReport = record(payload.static);
  const inspection = payload.apiVersion === "monoatlas.testing-inspection/v1";
  const gate = payload.apiVersion === "monoatlas.test-gate/v1";
  const discovery = payload.apiVersion === "monoatlas.test-discovery/v1";
  const imported = payload.apiVersion === "monoatlas.test-import/v1";
  if (!inspection && !gate && !discovery && !imported && !operationReport) {
    throw new TypeError("Choose a MonoAtlas testing inspection, discovery, import, operation or gate report JSON file.");
  }

  const reportFreshness = payload.freshness;
  const reportedTrust = text(record(payload.provenance).trust ?? record(payload.trust).status, "unverified");
  const suites = suiteRows(array(payload.suites), array(system.suites), array(payload.runs), reportFreshness);
  const fingerprints = suites.map((suite) => suite.fingerprint).filter((hash): hash is string => Boolean(hash));
  const fingerprint = hashOf(payload.fingerprint);
  const reportedFreshness = text(record(reportFreshness).status, "");
  const freshness = reportedFreshness === "current" ? "current (reported)" : text(reportedFreshness,
    suites.length && suites.every((suite) => suite.freshness === "current (reported)") ? "current (reported)"
      : suites.some((suite) => suite.freshness.startsWith("stale")) ? "stale" : inspection ? "not-run" : "unknown");
  const requirementReport = record(payload.requirements);
  const requirementValues: unknown[] = array(requirementReport.requirements).length
    ? array(requirementReport.requirements) : array(system.requirements);
  const requirementEntries = requirementValues.map((value) => {
    const item = record(value);
    const review = record(item.review);
    const reviewed = item.reviewed === true || item.reviewStatus === "confirmed" || review.status === "recorded" || review.required === false;
    return {
      id: text(item.id),
      status: text(item.status, item.passed === true ? "passed" : item.passed === false ? "insufficient" : "not-assessed"),
      linkedTests: countFact(item.linkedTests),
      activeTests: countFact(item.activeTests),
      reviewed,
    };
  });
  const coverage = array(payload.coverage).map((value) => {
    const item = record(value);
    return {
      owner: text(item.owner),
      suiteId: text(item.suiteId),
      variantId: text(item.variantId),
      status: text(item.status),
      metrics: Object.fromEntries(Object.entries(record(item.metrics)).map(([key, metric]) => [key, optionalCount(metric)])),
      missing: array(item.missing).map(String),
    };
  });
  const topFindings = array(payload.findings);
  const findings = (topFindings.length ? topFindings : array(staticReport.findings)).map(findingReport);
  const reportedPassed = gate && payload.status === "passed" && payload.passed === true;
  const limitations = [...new Set([...array(payload.limitations), ...array(staticReport.limitations)])]
    .map((entry) => typeof entry === "string" ? entry : text(record(entry).message));
  const errors = [...array(payload.errors), ...array(staticReport.errors)].map((entry) => {
    const item = record(entry);
    return { stage: text(item.stage ?? item.phase, "testing"), code: text(item.code, "unknown"),
      message: text(item.message ?? item.details ?? item.reason, "No error detail was reported.") };
  });
  const reasons = array(payload.reasons).map((entry) => typeof entry === "string" ? text(entry) : text(record(entry).message ?? record(entry).reason));
  const selectedFiles = array(payload.selectedFiles).map((entry) => text(entry));
  const status = text(payload.status ?? report.status);

  return {
    kind: inspection ? "inspection" : gate ? "gate" : discovery ? "discovery" : imported ? "import" : "operation",
    operation: typeof report.operation === "string" ? text(report.operation) : null,
    status,
    truncated: containsCappedArray(payload),
    gateId: typeof payload.gateId === "string" ? text(payload.gateId) : null,
    suiteId: typeof payload.suiteId === "string" ? text(payload.suiteId) : null,
    variantId: typeof payload.variantId === "string" ? text(payload.variantId) : null,
    evidencePath: typeof payload.evidencePath === "string" ? text(payload.evidencePath) : null,
    selectedFiles,
    errors,
    reasons,
    fingerprint: fingerprint ?? (fingerprints.length > 0 && new Set(fingerprints).size === 1 ? fingerprints[0] : null),
    freshness,
    trust: `unverified upload (report says ${reportedTrust})`,
    reportedPassed,
    passed: false,
    suites,
    suitePlans: suitePlans(payload.suitePlans),
    capabilities: capabilityEntries(payload, staticReport, system),
    coverage,
    requirements: requirementEntries,
    limitations,
    findings,
  };
}
