import { managedVitestSuiteIds, resolveVitestPolicy } from "#src/features/architecture/index.js";
import type { TestingRequirement, TestingSuiteDeclaration, TestingSystemModel, TestingVariant } from "#src/features/architecture/index.js";
import { matchesPathGlob } from "#src/features/architecture/primitives.js";
import type { CoverageFile, EvidenceError, RuntimeEvidence, RuntimeFingerprint, RuntimeTestAttempt, RuntimeTestCase, TestCoverageEvaluation, TestCoverageReport, TestCoverageSource, TestEvidenceFingerprint, TestExecutionEvaluation, TestExecutionEvidence, VitestExecutionPolicyEvaluation, VitestExecutionPolicyFinding, VitestExecutionPolicyRuleId, VitestExecutionProfileEvidence } from "#src/features/testing/domain/test-evidence.types.js";
type QuarantineRecord = {
  readonly suiteId?: string; readonly suite?: string; readonly variantId?: string; readonly variant?: string;
  readonly caseId?: string | null; readonly expiresAt?: string; readonly reason?: string; readonly maintainer?: string; readonly issue?: string;
};

function isList<T>(value: readonly T[] | undefined): value is readonly T[] {
  return Array.isArray(value);
}
const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const asRuntimeEvidence = (value: Record<string, unknown>): RuntimeEvidence => value;
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const completed = new Set(["passed", "failed", "skipped", "todo", "expected-failure", "cancelled", "timed-out", "interrupted"]);
const passing = (status: string | undefined) => status === "passed";

function missingDiscoveredCaseResults(evidence: RuntimeEvidence): string[] {
  const results = evidence.cases ?? evidence.attempts ?? [];
  const observed = new Set(results.map((entry) => `${entry.caseId ?? entry.id}\0${entry.file}`));
  const discovered = evidence.discovery?.cases;
  return (discovered ?? []).filter((entry) =>
    !observed.has(`${entry.id}\0${entry.file}`)).map((entry) => entry.id);
}

function discoveryResultIssues(evidence: RuntimeEvidence): string[] {
  const discovery = evidence.discovery;
  if (!discovery || typeof discovery.level !== "string" || !["cases", "dynamic", "files"].includes(discovery.level) || !Array.isArray(discovery.selectedFiles)) {
    return ["missing-discovery-evidence"];
  }
  if ((["cases", "dynamic"].includes(discovery.level) || discovery.cases !== undefined) && !isList(discovery.cases)) return ["missing-discovery-cases"];
  const issues: string[] = [];
  const ids = new Set<string>();
  for (const testCase of discovery.cases ?? []) {
    if (!text(testCase?.id) || !text(testCase?.file) || !discovery.selectedFiles.includes(testCase.file)) issues.push("invalid-discovered-case");
    else if (ids.has(testCase.id)) issues.push(`duplicate-discovered-case:${testCase.id}`);
    else ids.add(testCase.id);
  }
  return [...issues, ...missingDiscoveredCaseResults(evidence).map((id) => `missing-discovered-case-result:${id}`)];
}

/** Pure evidence evaluation. Runtime adapters report facts; this module decides whether they satisfy a gate. */
export function evaluateTestExecution({ suite, variant, evidence: rawEvidence, expectedFingerprint, quarantine = [], allowFlaky = false, now = new Date().toISOString() }: {
  readonly suite?: TestingSuiteDeclaration | null;
  readonly variant?: TestingVariant | null;
  readonly evidence?: unknown;
  readonly expectedFingerprint?: RuntimeFingerprint;
  readonly quarantine?: readonly QuarantineRecord[];
  readonly allowFlaky?: boolean;
  readonly now?: string;
}): TestExecutionEvaluation {
  const limitations: string[] = [];
  const errors: EvidenceError[] = [];
  const reasons: string[] = [];
  if (!suite || !variant) return { status: "configuration-error", passed: false, reasons: ["unknown-suite-or-variant"], limitations, errors };
  if (!isObject(rawEvidence)) return { status: "insufficient", passed: false, reasons: ["missing-execution-evidence"], limitations, errors };
  const evidence = asRuntimeEvidence(rawEvidence);

  if (evidence.apiVersion !== "monoatlas.test-run/v1") reasons.push("unsupported-evidence-version");
  const runSuiteId = evidence.suiteId ?? evidence.scope?.suiteId;
  const runVariantId = evidence.variantId ?? evidence.scope?.variantId;
  const runStatus = evidence.status ?? evidence.execution?.status;
  const runHash = evidence.fingerprint?.sha256 ?? evidence.fingerprint?.value;
  if (runSuiteId !== suite.id || runVariantId !== variant.id) reasons.push("scope-mismatch");
  if (evidence.runner?.id !== suite.runner) reasons.push("runner-mismatch");
  if (suite.runnerVersion && evidence.runner?.version !== suite.runnerVersion) reasons.push("runner-version-mismatch");
  if (runStatus !== "completed") reasons.push(runStatus === "running" ? "run-incomplete" : "execution-failed");
  if (!text(evidence.runId) || !text(evidence.startedAt ?? evidence.execution?.startedAt) || !text(evidence.finishedAt ?? evidence.execution?.finishedAt)) reasons.push("missing-run-identity-or-final-result");
  if (!/^[a-f0-9]{64}$/i.test(runHash ?? "")) reasons.push("missing-fingerprint");
  else if (expectedFingerprint && runHash !== (expectedFingerprint.sha256 ?? expectedFingerprint.value)) reasons.push("stale-fingerprint");
  const observedFingerprints = evidence.observedFingerprints ?? (evidence.observedFingerprint ? [evidence.observedFingerprint] : []);
  if (!observedFingerprints.length || observedFingerprints.some((entry) => !/^[a-f0-9]{64}$/i.test(entry?.value ?? "") || !Array.isArray(entry.inputs))) reasons.push("missing-runner-observed-inputs");
  if (evidence.inputsUnchanged === false) reasons.push("inputs-changed-during-run");
  if (!new Set<unknown>(["local", "verified-ci"]).has(evidence.trust?.status)) reasons.push("untrusted-origin");
  const observedCapabilities = new Map((evidence.capabilities ?? []).map((capability) => [capability.id, capability.status]));
  for (const capability of suite.requiredCapabilities ?? []) {
    if (observedCapabilities.get(capability) !== "observed") reasons.push(`capability-unavailable:${capability}`);
  }
  if (!Array.isArray(evidence.shards)) reasons.push("missing-shard-results");

  const declaredShards: readonly (string | {id: string})[] = isList(variant.shards) && variant.shards.length ? variant.shards : ["default"];
  const shards = evidence.shards ?? [{ id: evidence.shard ?? evidence.scope?.shard ?? "default", status: runStatus }];
  const observedShards = new Map(shards.map((shard) => [String(shard.id), shard]));
  if (observedShards.size !== shards.length) reasons.push("duplicate-shard-result");
  for (const shardId of declaredShards.map((shard) => typeof shard === "string" ? shard : String(shard.id))) {
    const shard = observedShards.get(shardId);
    if (!shard) reasons.push(`missing-shard:${shardId}`);
    else if (shard.status !== "completed") reasons.push(`incomplete-shard:${shardId}`);
  }
  const declaredShardIds = new Set(declaredShards.map((shard) => typeof shard === "string" ? shard : String(shard.id)));
  for (const shardId of observedShards.keys()) if (!declaredShardIds.has(shardId)) reasons.push(`unexpected-shard:${shardId}`);
  for (const error of evidence.errors ?? []) errors.push(error);
  if (errors.length) reasons.push("runner-errors");
  if (evidence.focused === true) reasons.push("focused-tests-present");
  const cases: readonly RuntimeTestCase[] | undefined = evidence.cases ?? evidence.attempts;
  if (!Array.isArray(cases)) reasons.push("missing-case-results");
  else if (cases.length === 0 || evidence.result === "empty") reasons.push("no-active-cases");
  reasons.push(...discoveryResultIssues(evidence));
  for (const file of evidence.discovery?.expectedFiles ?? []) {
    if (!evidence.discovery?.selectedFiles?.includes(file)) reasons.push(`missing-discovered-file:${file}`);
  }
  if (variant.project) {
    const projects = (evidence.discovery?.cases ?? cases ?? []).map((testCase) => testCase.project).filter(Boolean);
    if (!projects.length) reasons.push("missing-project-identity");
    else if (projects.some((project) => project !== variant.project)) reasons.push("project-mismatch");
  }

  const quarantined = new Set();
  for (const record of quarantine) {
    const expiresAt = Date.parse(record.expiresAt ?? "");
    const exactScope = (record.suiteId ?? record.suite) === suite.id && (record.variantId ?? record.variant) === variant.id && text(record.caseId);
    if (exactScope && Number.isFinite(expiresAt) && expiresAt > Date.parse(now) && text(record.reason) && text(record.maintainer) && text(record.issue)) {
      quarantined.add(record.caseId);
    }
  }
  const seenCases = new Set();
  for (const rawCase of cases ?? []) {
    const testCase = rawCase.attempt === undefined ? rawCase : {
      id: rawCase.caseId, file: rawCase.file, status: rawCase.status,
      attempts: (cases ?? []).filter((attempt) => attempt.caseId === rawCase.caseId),
    };
    if (rawCase.attempt !== undefined && seenCases.has(testCase.id)) continue;
    if (!text(testCase.id) || !text(testCase.file) || !completed.has(testCase.status)) {
      reasons.push("invalid-case-result");
      continue;
    }
    if (seenCases.has(testCase.id)) reasons.push(`duplicate-case:${testCase.id}`);
    seenCases.add(testCase.id);
    const attempts: readonly RuntimeTestAttempt[] = Array.isArray(testCase.attempts) && testCase.attempts.length
      ? testCase.attempts
      : [{ status: testCase.status }];
    if (attempts.some((attempt) => !completed.has(attempt.status))) reasons.push(`incomplete-attempt:${testCase.id}`);
    if (attempts.some((attempt, index) => attempt.attempt !== undefined && attempt.attempt !== index + 1)) reasons.push(`invalid-attempt-sequence:${testCase.id}`);
    if (testCase.status !== attempts.at(-1)?.status) reasons.push(`case-final-status-mismatch:${testCase.id}`);
    if (attempts.some((attempt) => attempt.status === "failed") && attempts.some((attempt) => passing(attempt.status))) {
      if (quarantined.has(testCase.id)) limitations.push(`quarantined-flaky-case:${testCase.id}`);
      else if (allowFlaky) limitations.push(`flaky-case-allowed:${testCase.id}`);
      else reasons.push(`flaky-case:${testCase.id}`);
    }
    if (attempts.length > (suite.retryPolicy?.retries ?? 0) + 1) reasons.push(`retry-limit-exceeded:${testCase.id}`);
    if (!passing(testCase.status)) reasons.push(`${testCase.status}-case:${testCase.id}`);
  }
  const collectionFailure = errors.some((error) => error?.code === "TEST_COLLECTION_ERROR" && error?.phase === "collection");
  const status = reasons.length ? collectionFailure ? "execution-error" : reasons.some((reason) => /failed-case|skipped-case|todo-case|expected-failure-case|flaky-case|focused-tests|retry-limit|no-active-cases/.test(reason))
    ? "failed" : reasons.some((reason) => /execution-failed|run-incomplete|runner-errors|timed-out|cancelled|interrupted|scope-mismatch|runner-mismatch|runner-version-mismatch|missing-project-identity|project-mismatch|unexpected-shard|duplicate-shard/.test(reason)) ? "execution-error" : "insufficient" : "passed";
  return { status, passed: status === "passed", reasons: [...new Set(reasons)], limitations: [...new Set(limitations)], errors,
    observedCases: seenCases.size, fingerprint: runHash ?? null };
}

/** Coverage denominators come from production inventory, including files absent from the runner report. */
export function evaluateTestCoverage({ policy, sources, report, expectedFingerprint }: {
  policy?: Partial<TestingSuiteDeclaration["coverage"]>;
  sources?: readonly TestCoverageSource[];
  report?: TestCoverageReport<RuntimeFingerprint> | null;
  expectedFingerprint?: RuntimeFingerprint;
}): TestCoverageEvaluation {
  if (!policy || policy.mode === "none") return { status: "not-required", passed: true, metrics: null, missing: [], limitations: [] };
  if (!isList(sources) || !isObject(report) || !isList(report.files)) {
    return { status: "insufficient", passed: false, metrics: null, missing: ["coverage-report-or-production-inventory"], limitations: [] };
  }
  if (expectedFingerprint && (report.fingerprint?.sha256 ?? report.fingerprint?.value) !== (expectedFingerprint.sha256 ?? expectedFingerprint.value)) {
    return { status: "stale", passed: false, metrics: null, missing: ["fingerprint-mismatch"], limitations: [] };
  }
  const exclusions = policy.exclude ?? [];
  const includes = policy.include ?? [];
  const isDeclarationFile = (filename: string) => /\.d\.(?:ts|mts|cts)$/i.test(filename);
  const candidates = [...new Map(sources.filter((entry) => entry.role === "production" && !isDeclarationFile(entry.path) &&
    (!includes.length || includes.some((pattern) => matchesPathGlob(entry.path, pattern)))).map((entry) => [entry.path, entry])).values()];
  const excludedSources = new Map<string, typeof exclusions>();
  for (const source of candidates) {
    const matching = exclusions.filter((entry) => matchesPathGlob(source.path, entry.path));
    if (matching.length) excludedSources.set(source.path, matching);
  }
  const sourcePaths = new Set(candidates.filter((entry) => !excludedSources.has(entry.path)).map((entry) => entry.path));
  const reportByPath = new Map(report.files.map((entry) => [entry.path, entry]));
  const missing: string[] = [];
  for (const source of sourcePaths) {
    if (!reportByPath.has(source)) missing.push(source);
  }
  const totals = Object.fromEntries(["lines", "branches", "functions", "statements"].map((key) => [key, { covered: 0, total: 0 }]));
  const requestedMetrics = policy.metrics?.length ? policy.metrics : Object.keys(totals);
  for (const source of sourcePaths) {
    const entry = reportByPath.get(source);
    if (!entry) continue;
    const sourceRecord = sources.find((candidate) => candidate.path === source);
    if (sourceRecord?.sha256 && sourceRecord.sha256 !== entry.sourceHash) missing.push(`${source}:source-hash-mismatch`);
    for (const metric of requestedMetrics) {
      const value = entry[metric];
      if (!isObject(value) || typeof value.covered !== "number" || typeof value.total !== "number" || !Number.isFinite(value.covered) || !Number.isFinite(value.total) || value.covered < 0 || value.total < value.covered) {
        missing.push(`${source}:${metric}`);
      } else {
        totals[metric].covered += value.covered;
        totals[metric].total += value.total;
      }
    }
  }
  const metrics = Object.fromEntries(requestedMetrics.map((key) => [key, totals[key].total === 0 ? null : totals[key].covered / totals[key].total * 100]));
  const noOpportunityMetrics = requestedMetrics.filter((metric) => totals[metric].total === 0);
  const thresholds: Readonly<Record<string, number>> = policy.mode === "enforce" ? policy.thresholds ?? {} : {};
  for (const [metric, threshold] of Object.entries(thresholds)) {
    if (!Object.hasOwn(metrics, metric)) missing.push(`metric:${metric}`);
    else if (metrics[metric] === null) missing.push(`threshold:${metric}:no-opportunities`);
    else if (!Number.isFinite(metrics[metric])) missing.push(`metric:${metric}`);
    else if (metrics[metric] < threshold) missing.push(`threshold:${metric}:${threshold}`);
  }
  if (policy.mode === "enforce" && !Object.keys(thresholds).length) missing.push("enforce-thresholds-not-declared");
  const denominatorMissing = [...new Set(missing.filter((item) => !item.startsWith("threshold:") && !item.startsWith("metric:") && item !== "enforce-thresholds-not-declared"))];
  const thresholdMissing = [...new Set(missing.filter((item) => item.startsWith("threshold:") || item.startsWith("metric:") || item === "enforce-thresholds-not-declared"))];
  const thresholdsAvailable = denominatorMissing.length === 0 && Object.keys(thresholds).length > 0 &&
    Object.keys(thresholds).every((metric) => Object.hasOwn(metrics, metric) && Number.isFinite(metrics[metric]));
  return { status: missing.length ? "insufficient" : noOpportunityMetrics.length ? "observed-without-opportunities" : "observed", passed: missing.length === 0, metrics, missing: [...new Set(missing)],
    findings: [
      { ruleId: "TEST-032", status: denominatorMissing.length ? "violation" : "observed", passed: denominatorMissing.length === 0, missing: denominatorMissing },
      ...(policy.mode === "enforce" ? [{ ruleId: "TEST-033" as const,
        status: !thresholdsAvailable ? "unavailable" : thresholdMissing.length ? "violation" : "observed",
        passed: thresholdsAvailable ? thresholdMissing.length === 0 : null, missing: thresholdMissing }] : []),
    ], exclusions: exclusions.map((entry) => ({ ...entry, matched: [...excludedSources]
      .filter(([, matching]) => matching.includes(entry)).map(([source]) => source) })),
    limitations: noOpportunityMetrics.map((metric) => `metric:${metric}:no-opportunities`) };
}

/** Merge shard coverage only when the source maps and tool are identical and per-location hits are available. */
export function mergeTestCoverageReports<Fingerprint extends RuntimeFingerprint = TestEvidenceFingerprint>(
  reports: readonly TestCoverageReport<Fingerprint>[],
): TestCoverageReport<Fingerprint> & { readonly status?: string; readonly reason?: string } {
  if (!isList(reports) || reports.length === 0) return { status: "missing", files: [] };
  if (reports.length === 1) return reports[0];
  const first = reports[0];
  const key = (report: TestCoverageReport<Fingerprint>) => JSON.stringify([report.fingerprint?.sha256 ?? report.fingerprint?.value, report.tool, report.format]);
  if (reports.some((report) => key(report) !== key(first))) return { status: "unavailable", files: [], reason: "incompatible-shard-reports" };
  const fileSets = reports.map((report) => [...new Set((report.files ?? []).map((file) => file.path))].sort().join("\0"));
  if (fileSets.some((set) => set !== fileSets[0])) return { status: "unavailable", files: [], reason: "incomplete-shard-file-map" };
  const files = new Map<string, { -readonly [P in keyof CoverageFile]: CoverageFile[P] }>();
  for (const report of reports) for (const file of report.files ?? []) {
    const current = files.get(file.path);
    if (!current) { files.set(file.path, structuredClone(file)); continue; }
    if (!file.sourceHash || file.sourceHash !== current.sourceHash || file.sourceMapVersion !== current.sourceMapVersion || !isObject(file.hits) || !isObject(current.hits)) {
      return { status: "unavailable", files: [], reason: "location-hit-data-required-for-shard-merge" };
    }
    for (const metric of ["lines", "branches", "functions", "statements"] as const) {
      if (!isObject(file.hits[metric]) || !isObject(current.hits[metric])) return { status: "unavailable", files: [], reason: "location-hit-data-required-for-shard-merge" };
      if (Object.keys(file.hits[metric]).sort().join("\0") !== Object.keys(current.hits[metric]).sort().join("\0")) {
        return { status: "unavailable", files: [], reason: "incompatible-hit-map" };
      }
      for (const [id, count] of Object.entries(file.hits[metric])) {
        if (!Number.isFinite(count) || count < 0) return { status: "unavailable", files: [], reason: "invalid-hit-count" };
        if (current.hits[metric][id] === undefined) return { status: "unavailable", files: [], reason: "incompatible-hit-map" };
        current.hits[metric][id] = (current.hits[metric][id] ?? 0) + count;
      }
    }
  }
  const mergedFiles = [...files.values()];
  for (const file of mergedFiles) for (const metric of ["lines", "branches", "functions", "statements"] as const) {
    const hits = file.hits?.[metric];
    if (!hits) continue;
    file[metric] = { covered: Object.values(hits).filter((count) => count > 0).length, total: Object.keys(hits).length };
  }
  return { ...first, status: "observed", files: mergedFiles };
}

interface RequirementReview extends Partial<TestingRequirement["review"]> {
  requirementId?: string;
  at?: string;
}

/** A requirement link establishes traceability only; review remains a separate human observation. */
export function evaluateBehaviorRequirements({ requirements, tests, runs, review = [], now = new Date().toISOString() }: {
  requirements: readonly (Pick<TestingRequirement, "id"> & Partial<Omit<TestingRequirement, "review">> & {review?: RequirementReview})[];
  tests: readonly {id?: string; path?: string; covers?: readonly string[]; status?: string; quarantined?: boolean}[];
  runs: readonly {id?: string; testId?: string; file?: string | null; status?: string; fresh?: boolean; flaky?: boolean; quarantined?: boolean; variantId?: string}[];
  review?: readonly RequirementReview[];
  now?: string;
}): {
  status: "not-declared" | "passed" | "insufficient";
  passed: boolean;
  requirements: {
    id: string; linkedTests: (string | undefined)[]; activeTests: (string | undefined)[]; freshRuns: (string | undefined)[];
    reviewed: boolean; critical: boolean; requiredVariants: readonly string[]; missingVariants: string[];
    passed: boolean; reviewRequired: boolean; reviewStatus: string;
  }[];
  review?: { status: string; required: string[]; missing: string[] };
  findings: {ruleId: string; status: string; passed: boolean | null; id?: string; reason?: string;
    linkedTests?: (string | undefined)[]; activeTests?: (string | undefined)[]; freshRuns?: (string | undefined)[]}[];
  limitations: string[];
} {
  if (!isList(requirements) || requirements.length === 0) return { status: "not-declared", passed: false, requirements: [],
    findings: [{ ruleId: "TEST-034", status: "unavailable", passed: null, reason: "empty-requirements-register" }], limitations: ["empty-requirements-register"] };
  const findings = requirements.map((requirement) => {
    const linked = tests.filter((test) => (test.covers ?? []).includes(requirement.id));
    const active = linked.filter((test) => test.status !== "skipped" && test.status !== "todo" && !test.quarantined);
    const freshRuns = active.flatMap((test) => runs.filter((run) => (run.testId === test.id || run.file === test.path) && run.status === "passed" &&
      run.fresh === true && run.flaky !== true && run.quarantined !== true));
    const requiredVariants = requirement.variants ?? [];
    const missingVariants = requiredVariants.filter((variantId) => !freshRuns.some((run) => run.variantId === variantId));
    const reviewRecord = requirement.review ?? review.find((entry) => entry.requirementId === requirement.id);
    const reviewRequired = reviewRecord?.required === true || requirement.critical === true && reviewRecord?.required !== false;
    const reviewed = !reviewRequired || Boolean(reviewRecord && text(reviewRecord.reviewer) &&
      text(reviewRecord.reviewedAt ?? reviewRecord.at) && text(reviewRecord.scope) &&
      Number.isFinite(Date.parse(reviewRecord.reviewedAt ?? reviewRecord.at ?? "")) && Date.parse(reviewRecord.reviewedAt ?? reviewRecord.at ?? "") <= Date.parse(now));
    return { id: requirement.id, linkedTests: linked.map(({ id }) => id), activeTests: active.map(({ id }) => id),
      freshRuns: freshRuns.map(({ id }) => id), reviewed: Boolean(reviewed), critical: requirement.critical === true,
      requiredVariants, missingVariants, passed: active.length > 0 && freshRuns.length > 0 && missingVariants.length === 0 && reviewed,
      reviewRequired, reviewStatus: reviewed ? reviewRequired ? "confirmed" : "not-required" : "unreviewed" };
  });
  const reviewRequired = findings.filter((entry) => entry.reviewRequired);
  const reviewPassed = reviewRequired.every((entry) => entry.reviewed);
  return { status: findings.every((entry) => entry.passed) ? "passed" : "insufficient", passed: findings.every((entry) => entry.passed), requirements: findings,
    review: { status: reviewPassed ? reviewRequired.length ? "passed" : "not-required" : "insufficient",
      required: reviewRequired.map((entry) => entry.id), missing: reviewRequired.filter((entry) => !entry.reviewed).map((entry) => entry.id) },
    findings: findings.map((entry) => ({ ruleId: "TEST-034", id: entry.id, passed: entry.activeTests.length > 0,
      status: entry.activeTests.length > 0 ? "observed" : "violation", linkedTests: entry.linkedTests,
      activeTests: entry.activeTests, freshRuns: entry.freshRuns })),
    limitations: findings.filter((entry) => entry.reviewRequired && !entry.reviewed).map((entry) => `review-required:${entry.id}`) };
}

/** Aggregate explicitly named suite/variant gates without treating selected scope as full repository evidence. */
export function evaluateTestingGate({ system, gateId, runs, expectedFingerprint, expectedFingerprints, selectedScope = "all", now }: {
  system: TestingSystemModel;
  gateId: string;
  runs: readonly RuntimeEvidence[];
  expectedFingerprint?: RuntimeFingerprint;
  expectedFingerprints?: Readonly<Record<string, RuntimeFingerprint>>;
  selectedScope?: string;
  now?: string;
}): {
  status: "configuration-error" | "execution-error" | "partial" | "passed" | "insufficient";
  passed: boolean;
  reasons?: string[];
  suites: (TestExecutionEvaluation & {suiteId: string; variantId: string})[];
  gateId?: string;
  fingerprint?: string | null;
  scopeOwners?: {owner: string; status: string}[];
  unavailableCapabilities?: string[];
  limitations?: string[];
} {
  const gate = system?.gates?.find((entry) => entry.id === gateId);
  if (!gate) return { status: "configuration-error", passed: false, reasons: ["unknown-gate"], suites: [] };
  const results: (TestExecutionEvaluation & {suiteId: string; variantId: string})[] = [];
  for (const current of gate.requiredSuites ?? []) {
    const selection: typeof current & {suiteId?: string; variantIds?: readonly string[]} = current;
    const suiteId = selection.suite ?? selection.suiteId;
    const suite = system.suites.find((entry) => entry.id === suiteId);
    const variants = selection.variants ?? selection.variantIds ?? (suite?.variants ?? []).filter((variant) => variant.required).map((variant) => variant.id);
    for (const variantId of variants) {
      const variant = suite?.variants?.find((entry) => entry.id === variantId);
      const expected = expectedFingerprints?.[`${suiteId}:${variantId}`] ?? expectedFingerprint;
      const targetHash = expected?.sha256 ?? expected?.value;
      const matchingRuns = latestTestRunGroup(runs, suiteId, variantId, { sha256: targetHash ?? undefined });
      const evidence = aggregateRuntimeRuns(matchingRuns, suiteId, variantId);
      results.push({ suiteId, variantId, ...evaluateTestExecution({ suite, variant, evidence, expectedFingerprint: expected,
        quarantine: gate.policy?.allowQuarantine ? system.quarantine : [], allowFlaky: gate.policy?.allowFlaky === true, now }) });
    }
  }
  const requiredCapabilities = new Set(gate.requiredCapabilities ?? []);
  const unavailableCapabilities = new Set<string>();
  for (const current of gate.requiredSuites ?? []) {
    const selection: typeof current & {suiteId?: string; variantIds?: readonly string[]} = current;
    const suiteId = selection.suite ?? selection.suiteId;
    const suite = system.suites.find((entry) => entry.id === suiteId);
    const variantIds = selection.variants ?? selection.variantIds ??
      (suite?.variants ?? []).filter((variant) => variant.required).map((variant) => variant.id);
    for (const variantId of variantIds) {
      const expected = expectedFingerprints?.[`${suiteId}:${variantId}`] ?? expectedFingerprint;
      const targetHash = expected?.sha256 ?? expected?.value;
      const freshRuns = (runs ?? []).filter((run) => (run.suiteId ?? run.scope?.suiteId) === suiteId &&
        (run.variantId ?? run.scope?.variantId) === variantId && (run.fingerprint?.sha256 ?? run.fingerprint?.value) === targetHash);
      const currentRuns = latestTestRunGroup(freshRuns, suiteId, variantId, expected);
      for (const capability of requiredCapabilities) {
        const observedEverywhere = currentRuns.length > 0 && currentRuns.every((run) =>
          new Set<unknown>(["local", "verified-ci"]).has(run.trust?.status) &&
          (run.capabilities ?? []).some((entry) => entry.id === capability && entry.status === "observed"));
        if (!observedEverywhere) unavailableCapabilities.add(capability);
      }
    }
  }
  const unavailableCapabilityIds = [...unavailableCapabilities];
  const scopeOwners = (gate.scopeOwners ?? []).map((ownerId) => {
    const owner = system.owners.find((entry) => entry.owner === ownerId);
    const status = !owner ? "unknown" : owner.management === "unmanaged" ? "unmanaged" : owner.management === "no-executable" ? "not-applicable" : "managed";
    return { owner: ownerId, status };
  });
  const partial = ["selected", "affected"].includes(selectedScope);
  const passed = !partial && results.length > 0 && results.every((entry) => entry.passed) && unavailableCapabilityIds.length === 0 &&
    scopeOwners.every((owner) => owner.status === "managed");
  return { status: partial ? "partial" : results.some((entry) => entry.status === "configuration-error") ? "configuration-error"
    : results.some((entry) => entry.status === "execution-error") ? "execution-error" : passed ? "passed" : "insufficient",
    passed, gateId, fingerprint: expectedFingerprint?.sha256 ?? expectedFingerprint?.value ?? null, suites: results, scopeOwners, unavailableCapabilities: unavailableCapabilityIds,
    limitations: partial ? [`${selectedScope}-scope-does-not-prove-repository-gate`] : [] };
}

/** Select all shards from the newest run group matching this suite's current fingerprint. */
export function latestTestRunGroup<T extends RuntimeEvidence>(runs: readonly T[], suiteId: string, variantId: string, expectedFingerprint?: RuntimeFingerprint): T[] {
  const inScope = (runs ?? []).filter((entry) => (entry.suiteId ?? entry.scope?.suiteId) === suiteId && (entry.variantId ?? entry.scope?.variantId) === variantId);
  const targetHash = expectedFingerprint?.sha256 ?? expectedFingerprint?.value;
  const fresh = inScope.filter((entry) => (entry.fingerprint?.sha256 ?? entry.fingerprint?.value) === targetHash);
  const candidates = fresh.length ? fresh : inScope;
  const groups = new Map<unknown, { finishedAt: string; runs: T[] }>();
  for (const entry of candidates) {
    const id = entry.runGroupId ?? entry.runId;
    const group = groups.get(id);
    const finishedAt = typeof entry.execution?.finishedAt === "string" ? entry.execution.finishedAt : "";
    if (group) {
      group.runs.push(entry);
      if (finishedAt > group.finishedAt) group.finishedAt = finishedAt;
    } else groups.set(id, { finishedAt, runs: [entry] });
  }
  return [...groups.values()].sort((left, right) => left.finishedAt.localeCompare(right.finishedAt)).at(-1)?.runs ?? [];
}

/** Aggregate per-shard factual adapter reports without dropping attempts or runner errors. */
export function aggregateTestRuns(runs: readonly TestExecutionEvidence[], suiteId: string, variantId: string): TestExecutionEvidence | null;
export function aggregateTestRuns(runs: readonly TestExecutionEvidence[], suiteId: string, variantId: string): RuntimeEvidence | null {
  return aggregateRuntimeRuns(runs, suiteId, variantId);
}

/** Runner receipts can be incomplete until the gate evaluates them. */
export function aggregateRuntimeRuns(runs: readonly RuntimeEvidence[], suiteId: string, variantId: string): RuntimeEvidence | null {
  if (!isList(runs) || runs.length === 0) return null;
  const first = runs[0];
  const identity = (run: RuntimeEvidence) => run.fingerprint?.value ?? run.fingerprint?.sha256;
  const hashes = new Set(runs.map(identity));
  const shards = runs.map((run) => ({ id: typeof run.scope?.shard === "string" ? run.scope.shard : "default", status: run.execution?.status === "completed" ? "completed" : run.execution?.status }));
  const attempts = runs.flatMap((run) => run.attempts ?? []);
  const casesById = new Map<string | undefined, {id?: string; file?: string | null; project?: string | null; status: string; attempts: RuntimeTestAttempt[]}>();
  for (const attempt of attempts) {
    const existing = casesById.get(attempt.caseId);
    if (existing) {
      existing.attempts.push(attempt);
      if (attempt.status !== "passed") existing.status = attempt.status;
      else if (existing.status === "failed") existing.status = "passed";
    } else casesById.set(attempt.caseId, { id: attempt.caseId, file: attempt.file, project: attempt.project, status: attempt.status, attempts: [attempt] });
  }
  const trustStatuses = new Set(runs.map((run) => run.trust?.status ?? "unknown"));
  const trustStatus = trustStatuses.size !== 1 ? "untrusted" : [...trustStatuses][0];
  const runners = new Set(runs.map((run) => JSON.stringify(run.runner)));
  const executionProfiles = runs.flatMap((run) => run.executionProfiles ?? (run.executionProfile ? [run.executionProfile] : []));
  return { apiVersion: "monoatlas.test-run/v1", suiteId, variantId, runId: runs.map((run) => run.runId).join(","), runner: runners.size === 1 ? first.runner : null,
    status: runs.every((run) => run.execution?.status === "completed") ? "completed" : "incomplete",
    fingerprint: { sha256: hashes.size === 1 ? identity(first) : "mismatch" },
    observedFingerprint: runs[0].observedFingerprint ?? null,
    observedFingerprints: runs.flatMap((run) => run.observedFingerprints ?? (run.observedFingerprint ? [run.observedFingerprint] : [])),
    inputsUnchanged: runs.every((run) => run.inputsUnchanged === true),
    startedAt: runs.map((run) => run.execution?.startedAt).filter(Boolean).sort()[0],
    finishedAt: runs.map((run) => run.execution?.finishedAt).filter(Boolean).sort().at(-1), trust: { status: trustStatus },
    shards, focused: runs.some((run) => run.focused === true), result: runs.some((run) => run.execution?.result === "empty") ? "empty" : "completed",
    discovery: { level: "dynamic", expectedFiles: [...new Set(runs.flatMap((run) => run.discovery?.expectedFiles ?? []))],
      selectedFiles: [...new Set(runs.flatMap((run) => run.discovery?.selectedFiles ?? []))],
      cases: runs.flatMap((run) => run.discovery?.cases ?? []) },
    ...(executionProfiles.length ? { executionProfiles, ...(executionProfiles.length === 1 ? { executionProfile: executionProfiles[0] } : {}) } : {}),
    capabilities: runs.flatMap((run) => run.capabilities ?? []), cases: [...casesById.values()],
    errors: runs.flatMap((run) => [...(run.errors ?? []), ...discoveryResultIssues(run).map((issue) => ({
      code: issue.startsWith("missing-discovered-case-result:") ? "TEST_CASE_RESULT_MISSING" : "TEST_DISCOVERY_INVALID", phase: "protocol", message: `Run ${text(run.runId) ? run.runId : "unknown"}: ${issue}.`,
    }))]) };
}

const VITEST_POLICY_CHECKS = Object.freeze([
  { ruleId: "TEST-046", field: "isolate" },
  { ruleId: "TEST-047", field: "fileParallelism" },
  { ruleId: "TEST-048", field: "pool" },
  { ruleId: "TEST-049", field: "sequenceConcurrent" },
] as const);

type EnabledVitestPolicyRules = readonly VitestExecutionPolicyRuleId[] | Readonly<Record<string, readonly VitestExecutionPolicyRuleId[]>>;
function isVitestPolicyRuleArray(value: EnabledVitestPolicyRules): value is readonly VitestExecutionPolicyRuleId[] {
  return Array.isArray(value) && value.every((entry: unknown) => VITEST_POLICY_CHECKS.some(({ ruleId }) => ruleId === entry));
}

function runProfiles(run: RuntimeEvidence): unknown[] {
  if (Array.isArray(run.executionProfiles)) return Array.from(run.executionProfiles);
  return run.executionProfile == null ? [] : [run.executionProfile];
}

function profileIdentity(value: unknown): Record<string, unknown> | null {
  if (!isObject(value) || !isObject(value.identity)) return null;
  return value.identity;
}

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
  if (!policy) return { status: "not-applicable", passed: true, policy: null, findings: [], limitations: [] };
  const selectedSuites = suiteIds ? new Set(suiteIds) : null;
  const managedIds = new Set(managedVitestSuiteIds(system));
  const managedSuites = system.suites.filter(({ id }) => managedIds.has(id) && (!selectedSuites || selectedSuites.has(id)));
  const selectedTargets = targets ? new Set(targets.map(({ suiteId, variantId }) => `${suiteId}:${variantId}`)) : null;
  const activeRuleIds = (suiteId: string): readonly VitestExecutionPolicyRuleId[] => {
    if (enabledRuleIds === undefined) return VITEST_POLICY_CHECKS.map(({ ruleId }) => ruleId);
    const enabled = isVitestPolicyRuleArray(enabledRuleIds) ? enabledRuleIds : enabledRuleIds[suiteId] ?? [];
    return VITEST_POLICY_CHECKS.map(({ ruleId }) => ruleId).filter((ruleId) => enabled.includes(ruleId));
  };
  const anyActive = managedSuites.some((suite) => suite.variants.some((variant) =>
    (!selectedTargets || selectedTargets.has(`${suite.id}:${variant.id}`)) && activeRuleIds(suite.id).length > 0));
  if (!managedSuites.length || !anyActive) return { status: "not-applicable", passed: true, policy, findings: [], limitations: [] };

  const findings: VitestExecutionPolicyFinding[] = [];
  for (const suite of managedSuites) for (const variant of suite.variants) {
    if (selectedTargets && !selectedTargets.has(`${suite.id}:${variant.id}`)) continue;
    const enabledForSuite = activeRuleIds(suite.id);
    if (!enabledForSuite.length) continue;
    const expectedFingerprint = expectedFingerprints[`${suite.id}:${variant.id}`];
    const currentGroup = latestTestRunGroup(runs, suite.id, variant.id, expectedFingerprint);
    const scopedRuns = currentGroup.filter((run) => (run.scope?.suiteId ?? run.suiteId) === suite.id &&
      (run.scope?.variantId ?? run.variantId) === variant.id);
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
        }
        return ids.size ? [...ids] : [null];
      })();
      const profiles = scopedRuns.filter((run) => (run.scope?.shard ?? run.shard ?? "default") === shard)
        .flatMap((run) => runProfiles(run).map((value) => ({ run, value, identity: profileIdentity(value) })));
      for (const projectId of expectedProjectIds) {
        const base = { suiteId: suite.id, variantId: variant.id, shard, projectId, owner: suite.owner };
        const profileCandidates = profiles.filter(({ identity }) => identity && identity.suiteId === suite.id &&
          identity.variantId === variant.id && identity.shard === shard && identity.projectId === projectId);
        const failAll = (status: "unavailable" | "stale" | "execution-error", reason: string, runId?: string) => {
          for (const check of VITEST_POLICY_CHECKS) if (enabledForSuite.includes(check.ruleId)) {
            findings.push({ ...base, ruleId: check.ruleId, status, passed: null, expected: policy.execution[check.field],
              reason, ...(runId ? { runId } : {}), message: profileDiagnosticMessage({ ...base, field: check.field,
                expected: policy.execution[check.field], observed: undefined, reason }) });
          }
        };
        if (profileCandidates.length > 1) { failAll("execution-error", "duplicate-execution-profile"); continue; }
        if (!profileCandidates.length) {
          const anyProfile = profiles.length > 0;
          failAll(anyProfile ? "execution-error" : "unavailable", anyProfile ? "profile-identity-mismatch" : "missing-execution-profile");
          continue;
        }
        const candidate = profileCandidates[0];
        if (!candidate?.identity) { failAll("execution-error", "profile-identity-mismatch"); continue; }
        const identity = candidate.identity;
        const profileEvidence = candidate.value as Partial<VitestExecutionProfileEvidence>;
        const runId = identity.runId;
        if (typeof runId !== "string" || !runId || candidate.run.runId !== runId) {
          failAll("execution-error", "run-identity-mismatch", typeof runId === "string" ? runId : undefined);
          continue;
        }
        if (profileEvidence.schemaVersion !== 1) { failAll("execution-error", "unsupported-profile-version", runId); continue; }
        if (identity.projectId !== projectId) { failAll("execution-error", "project-identity-mismatch", runId); continue; }
        if (profileEvidence.runnerVersion !== suite.runnerVersion) { failAll("execution-error", "runner-version-mismatch", runId); continue; }
        const runHash = candidate.run.fingerprint?.value ?? candidate.run.fingerprint?.sha256;
        const actualFingerprint = profileEvidence.inputFingerprint;
        const expectedHash = expectedFingerprint?.value ?? expectedFingerprint?.sha256;
        if (expectedHash && (actualFingerprint !== expectedHash || runHash !== expectedHash)) {
          failAll("stale", "stale-execution-profile", runId);
          continue;
        }
        if (typeof actualFingerprint !== "string" || !/^[a-f0-9]{64}$/i.test(actualFingerprint) || actualFingerprint !== runHash) {
          failAll("stale", "profile-fingerprint-mismatch", runId);
          continue;
        }
        const trusted = new Set(["local", "verified-ci"]).has(String(candidate.run.trust?.status));
        if (!trusted || profileEvidence.complete !== true || !text(profileEvidence.adapterVersion)) {
          const reason = !trusted ? "untrusted-execution-profile" : !text(profileEvidence.adapterVersion)
            ? "missing-adapter-version" : "incomplete-execution-profile";
          failAll("unavailable", reason, runId);
          continue;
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
      }
    }
  }
  const statuses = new Set(findings.map(({ status }) => status));
  const hasErrorViolation = findings.some(({ ruleId, status }) => status === "violation" && ruleId !== "TEST-047");
  const status = statuses.has("execution-error") ? "execution-error" : hasErrorViolation ? "failed" : statuses.has("stale") ? "stale"
    : statuses.has("unavailable") ? "insufficient" : statuses.has("violation") ? "warning" : "passed";
  return { status, passed: status === "passed" || status === "warning", policy, findings,
    limitations: status === "warning" ? ["vitest-file-parallelism-disabled"] : [] };
}

/** Discovery and execution are separate observations and retain separate public rule IDs. */
export function evaluateTestDiscovery({ suite, discovery, modeledFiles = [] }: {
  suite?: Partial<TestingSuiteDeclaration>;
  discovery?: RuntimeEvidence["discovery"];
  modeledFiles?: readonly string[];
}): {
  status: "insufficient" | "observed" | "unknown";
  findings: {
    ruleId: string; status: string; suiteId?: string; caseId?: string; file?: string | null;
    passed: boolean | null; observed?: string | number | boolean | null; capability?: string;
  }[];
} {
  const selected = new Set(discovery?.selectedFiles ?? []);
  const expected = new Set(discovery?.expectedFiles ?? []);
  const modeled = new Set<string | null>(modeledFiles);
  const findings = [];
  for (const file of expected) findings.push({ ruleId: "TEST-028", file, passed: selected.has(file), status: selected.has(file) ? "observed" : "violation", observed: selected.has(file), capability: discovery?.level ?? "unknown" });
  for (const file of selected) findings.push({ ruleId: "TEST-029", file, passed: modeled.has(file), status: modeled.has(file) ? "observed" : "violation", observed: modeled.has(file), capability: discovery?.level ?? "unknown" });
  if (["cases", "dynamic"].includes(discovery?.level ?? "") && isList(discovery?.cases)) {
    const active = discovery.cases.filter((testCase) => !["skipped", "todo"].includes(testCase.expectedStatus ?? ""));
    findings.push({ ruleId: "TEST-030", suiteId: suite?.id, passed: active.length > 0, status: active.length ? "observed" : "violation", observed: active.length, capability: discovery?.level });
  } else findings.push({ ruleId: "TEST-030", suiteId: suite?.id, passed: null, status: "unavailable", observed: null, capability: discovery?.level ?? "unknown" });
  for (const testCase of discovery?.cases ?? []) if (["skipped", "todo", "expected-failure"].includes(testCase.expectedStatus ?? "")) {
    findings.push({ ruleId: "TEST-031", caseId: testCase.id, file: testCase.file, suiteId: suite?.id,
      passed: false, status: "violation", observed: testCase.expectedStatus, capability: discovery?.level });
  }
  return { status: findings.some((finding) => finding.status === "violation") ? "insufficient" : findings.every((finding) => finding.status === "observed") ? "observed" : "unknown", findings };
}
