import { executorKey, identity, subjectKey, workspaceFor } from "#src/features/analysis/domain/evidence-plan.js";
import type { Binding, EvidencePlan, Executor, Obligation, Owner } from "#src/features/analysis/domain/evidence-plan.types.js";
import { assessRequirement, isRuleExcepted } from "#src/features/rules/controls.js";
import type { Contribution } from "#src/features/rules/controls.js";

interface Execution {
  executor: Executor & { project?: string };
  owner?: Owner | string | null;
  ruleId?: string;
  ruleApplicationId?: string;
  status: string;
  scope: { kind: string; paths: string[]; projects?: string[]; coverage: string; description?: string };
}
interface Diagnostic {
  ruleId: string;
  provider?: { id: string; rule?: string };
  evidence?: unknown;
  location?: { file?: string; line?: number; column?: number };
  severity: string;
}
interface Report {
  execution: { records: Execution[] };
  diagnostics: Diagnostic[];
  errors: unknown[];
  freshness: { status: "current" | "stale" | "unknown" };
}
interface Provenance { attempt?: number; producerId?: string }
interface Evidence {
  evidenceId: string;
  bindingId: string;
  workId: string;
  provenance: Provenance;
  recordIndex: number;
  status: string;
  freshness: Report["freshness"]["status"];
  recognized: string[];
  covered: string[];
  coverage: string;
  severity: string;
  limitation?: string;
  findings: { diagnosticIndex: number | null; sourceIndex: number; exception: string | null;
    location?: Diagnostic["location"]; severity: string; effective: boolean }[];
}

function isExecutor(value: unknown): value is Executor {
  return value !== null && typeof value === "object" && "provider" in value && typeof value.provider === "string" &&
    "integration" in value && typeof value.integration === "string" && "rule" in value && typeof value.rule === "string";
}

function exceptionFor(obligation: Obligation, path: string): string | null {
  const { ruleId, controls } = obligation;
  return controls.exceptions.find((pattern) =>
    isRuleExcepted({ [ruleId]: { exceptions: [pattern] } }, ruleId, path)) ?? null;
}

function matchesSubject(plan: EvidencePlan, obligation: Obligation, record: Execution): boolean {
  if (record.ruleApplicationId && record.ruleApplicationId !== obligation.applicationId) return false;
  if (obligation.kind === "repository") return record.owner === "repository" ||
    typeof record.owner !== "string" && record.owner?.kind === "repository";
  if (!obligation.workspaceId || workspaceFor(plan.owners, record.owner) !== obligation.workspaceId) return false;
  if (obligation.selector?.["files.include"] && !record.scope.paths.some((path) => obligation.keys.includes(path))) return false;
  if (obligation.kind !== "project") return record.scope.kind === "paths" ||
    record.scope.kind === "file" && record.scope.paths.length === 1;
  return record.executor.project === obligation.keys[0] && record.scope.kind === "projects" &&
    record.scope.projects?.length === 1 && record.scope.projects[0] === obligation.keys[0];
}

function expectedBindings(plan: EvidencePlan, workId: string) {
  return plan.bindings.filter((entry) => entry.workId === workId && entry.selected === true &&
    entry.enabled && entry.available !== false && !entry.reason);
}

export function expectedRecordIds(plan: EvidencePlan, workId: string): string[] {
  return expectedBindings(plan, workId).map(({ bindingId }) => bindingId);
}

/** Cached scopes must establish every declared subject. Tool-only success cannot stand in for a rule. */
export function matchesExpectedRecords(plan: EvidencePlan, workId: string, records: readonly Execution[]): boolean {
  const targets = new Map(plan.obligations.map((obligation) => [obligation.obligationId, obligation]));
  const byExecutor = new Map<string, Execution[]>();
  for (const record of records) {
    if (!record.ruleId) continue;
    const key = JSON.stringify([record.ruleId, executorKey(record.executor)]);
    const entries = byExecutor.get(key) ?? [];
    entries.push(record);
    byExecutor.set(key, entries);
  }
  return expectedBindings(plan, workId).every((binding) => {
    const target = targets.get(binding.obligationId);
    if (!target || target.applicationId !== binding.applicationId || target.selection) return false;
    const key = JSON.stringify([target.ruleId, executorKey(binding.executor)]);
    const matches = (byExecutor.get(key) ?? []).filter((entry) => matchesSubject(plan, target, entry));
    if (!matches.length) return false;
    if (target.kind === "empty") return matches.every(({ status }) => status === "not-applicable");
    if (matches.some(({ status, scope }) =>
      !["completed", "passed", "violations"].includes(status) || scope.coverage !== "observed")) return false;
    if (target.kind === "project") return matches.length === 1;
    if (target.kind === "repository") return matches.every(({ scope }) => scope.kind === "repository");
    const observed = new Set(matches.flatMap(({ scope }) => scope.paths));
    return target.keys.length > 0 && target.keys.every((path) => observed.has(path));
  });
}

interface SourceFinding { diagnostic: Diagnostic; diagnosticIndex: number | null; sourceIndex: number }

/** Mirror the public deduplicator's rule/location/evidence identity. Unkeyed facts retain insertion order. */
function indexFindings(diagnostics: Diagnostic[], raw: Diagnostic[]) {
  const factKey = (item: Diagnostic) => identity(item.ruleId, item.location ?? null, item.evidence);
  const keyed = new Map<string, number>();
  const unkeyed = new Map<Diagnostic, number[]>();
  diagnostics.forEach((item, index) => {
    if (item.evidence != null) keyed.set(factKey(item), index);
    else {
      const indexes = unkeyed.get(item) ?? [];
      indexes.push(index);
      unkeyed.set(item, indexes);
    }
  });
  const result = new Map<string, SourceFinding[]>();
  raw.forEach((diagnostic, sourceIndex) => {
    const diagnosticIndex = diagnostic.evidence == null ? unkeyed.get(diagnostic)?.shift() : keyed.get(factKey(diagnostic));
    const entries = result.get(diagnostic.ruleId) ?? [];
    entries.push({ diagnostic, sourceIndex, diagnosticIndex: diagnosticIndex ?? null });
    result.set(diagnostic.ruleId, entries);
  });
  return result;
}

function matchingFindings(diagnostics: SourceFinding[], obligation: Obligation, executor: Executor,
  covered: Set<string>, bound: Set<number>) {
  return diagnostics.flatMap(({ diagnostic, sourceIndex, diagnosticIndex }) => {
    const evidence = diagnostic.evidence;
    if (diagnostic.ruleId !== obligation.ruleId) return [];
    const logicalExecutor = evidence && typeof evidence === "object" && "logicalExecutor" in evidence
      ? evidence.logicalExecutor : undefined;
    if (isExecutor(logicalExecutor)
      ? executorKey(logicalExecutor) !== executorKey(executor)
      : diagnostic.provider?.id !== executor.provider) return [];
    if (evidence && typeof evidence === "object" && "ruleApplicationId" in evidence &&
        evidence.ruleApplicationId && evidence.ruleApplicationId !== obligation.applicationId) return [];
    const file = diagnostic.location?.file;
    if (obligation.kind === "project") {
      if (!evidence || typeof evidence !== "object" || !("project" in evidence) || evidence.project !== obligation.keys[0]) return [];
    } else {
      if (!isExecutor(logicalExecutor) && diagnostic.provider?.rule !== executor.rule) return [];
      if (obligation.kind === "paths" && (!file || !covered.has(file))) return [];
      if (obligation.kind === "empty") return [];
    }
    const exception = file ? exceptionFor(obligation, file) : null;
    bound.add(sourceIndex);
    return [{ diagnosticIndex: exception ? null : diagnosticIndex, sourceIndex, exception, location: diagnostic.location,
      severity: diagnostic.severity, effective: !exception }];
  });
}

function validProducer(source?: Provenance): source is Provenance {
  if (!source) return false;
  return source.producerId === undefined
    ? Number.isSafeInteger(source.attempt) && (source.attempt ?? 0) > 0
    : source.attempt === undefined && /^(?:sha256:)?[0-9a-f]{64}$/.test(source.producerId);
}

function gap(status: string) {
  switch (status) {
    case "completed": return "PARTIAL_COVERAGE";
    case "timed-out": return "PROVIDER_TIMEOUT";
    case "cancelled": return "PROVIDER_CANCELLED";
    case "excepted": return "EXCEPTED";
    case "command-excluded": case "not-selected": return "NOT_SELECTED";
    case "disabled": return "TOOL_DISABLED";
    case "not-applicable": return "OUT_OF_SCOPE";
    case "unavailable": return "UNAVAILABLE_PROVIDER";
    case "prerequisite-missing": return "PREREQUISITE_MISSING";
    case "failed": return "PROVIDER_FAILED";
    default: return "UNKNOWN_COVERAGE";
  }
}

function workGap(disposition?: string) {
  switch (disposition) {
    case "skipped": return "WORK_SKIPPED";
    case "blocked": return "WORK_BLOCKED";
    case "unavailable": return "UNAVAILABLE_PROVIDER";
    case "cancelled": return "PROVIDER_CANCELLED";
    case "timed-out": return "PROVIDER_TIMEOUT";
    case "failed": return "PROVIDER_FAILED";
    default: return "MISSING_EVIDENCE";
  }
}

interface Reduction {
  plan: EvidencePlan;
  evidence: Evidence[];
  assessments: (ReturnType<typeof assessRequirement> & {
    obligationId: string;
    applicationId: string;
    ruleId: string;
    bindingIds: string[];
    evidenceIds: string[];
  })[];
  freshness: Report["freshness"]["status"];
  unbound: { records: Execution[]; diagnostics: Diagnostic[]; errors: unknown[] };
}

/** Match a producer by declared executor, rule, owner and scope. Tool-only replies stay unbound. */
export function reduceAnalysisEvidence(plan: EvidencePlan, report: Report, provenance: ReadonlyMap<string, Provenance>,
  rawDiagnostics: Diagnostic[] = report.diagnostics, workDispositions: ReadonlyMap<string, string> = new Map()): Reduction {
  const findingsByRule = indexFindings(report.diagnostics, rawDiagnostics);
  const freshness = report.freshness.status;
  const evidence: Evidence[] = [];
  const boundRecords = new Set<number>();
  const boundDiagnostics = new Set<number>();
  const records = new Map<string, number[]>();
  report.execution.records.forEach((record, index) => {
    if (!record.ruleId) return;
    const key = JSON.stringify([record.ruleId, executorKey(record.executor)]);
    const indexes = records.get(key) ?? [];
    indexes.push(index);
    records.set(key, indexes);
  });
  const applications = new Map(plan.applications.map((policy) => [policy.id, policy]));
  const bindings = new Map<string, Binding[]>();
  for (const binding of plan.bindings) {
    const group = bindings.get(binding.obligationId) ?? [];
    group.push(binding);
    bindings.set(binding.obligationId, group);
  }
  const subjects = new Map<readonly string[], Set<string>>();
  const assessments = plan.obligations.map((obligation) => {
    const { obligationId, applicationId, ruleId, keys, controls } = obligation;
    const application = applications.get(applicationId);
    if (!application) throw new TypeError("Unknown application");
    const expected = subjects.get(keys) ?? new Set(keys);
    subjects.set(keys, expected);
    const contributions: Contribution[] = [];
    const evidenceIds: string[] = [];
    const bindingIds: string[] = [];
    for (const binding of bindings.get(obligationId) ?? []) {
      const { bindingId, executor, workId } = binding;
      bindingIds.push(bindingId);
      if (binding.selected === false) continue;
      const contribution: Contribution = { group: binding.group, recognized: new Set(), violation: false,
        reason: binding.reason ?? "MISSING_EVIDENCE" };
      contributions.push(contribution);
      if (!workId || binding.reason) continue;
      const source = provenance.get(workId);
      const recognized = new Set<string>();
      contribution.recognized = recognized;
      const key = JSON.stringify([ruleId, executorKey(executor)]);
      const candidates = (records.get(key) ?? []).filter((index) =>
        matchesSubject(plan, obligation, report.execution.records[index]));
      if (!candidates.length) {
        contribution.reason = workGap(workDispositions.get(workId));
        continue;
      }
      // A project is one invocation. Reject competing project outcomes before a
      // complete record can mask an error from another copy of the same job.
      if (obligation.kind === "project" && candidates.length > 1) {
        const signatures = new Set(candidates.map((index) => identity(report.execution.records[index])));
        if (signatures.size > 1) {
          contribution.reason = "INVALID_REPLY";
          continue;
        }
        for (const duplicate of candidates.splice(1)) boundRecords.add(duplicate);
      }
      for (const index of candidates) {
        const record = report.execution.records[index];
        const completed = record.status === "completed" || record.status === "passed" || record.status === "violations";
        if (completed && !validProducer(source)) {
          contribution.reason = "INVALID_REPLY";
          continue;
        }
        boundRecords.add(index);
        const { status, scope } = record;
        const paths = new Set(scope.paths.map(subjectKey));
        const covered = obligation.kind === "project" || obligation.kind === "repository" && scope.kind === "repository"
          ? expected : new Set([...paths].filter((path) => expected.has(path)).sort());
        const findings = completed ? matchingFindings(findingsByRule.get(ruleId) ?? [], obligation,
          executor, covered, boundDiagnostics) : [];
        // A path exception in one project does not suppress observations in a
        // sibling project. Retain the gap when the provider supplied no members.
        const filtered = controls.exceptions.length > 0 && (obligation.kind !== "project" || !paths.size ||
          [...paths, ...covered].some((path) => exceptionFor(obligation, path)) ||
          findings.some(({ exception }) => exception !== null));
        const current = freshness === "current";
        const observed = current && completed && scope.coverage === "observed" &&
          (status !== "violations" || findings.length > 0);
        const confirmed = observed ? [...covered].filter((path) => !filtered ||
          obligation.kind === "paths" && !exceptionFor(obligation, path)) : [];
        for (const subject of confirmed) recognized.add(subject);
        contribution.violation ||= current && findings.some(({ effective }) => effective);
        contribution.reason = !current ? "NOT_CURRENT" : filtered && confirmed.length < covered.size
          ? "EXCEPTED" : gap(status);

        const evidenceId = identity("evidence", bindingId, source ?? null, index, status, freshness, confirmed, findings);
        evidenceIds.push(evidenceId);
        evidence.push({ evidenceId, bindingId, workId, provenance: source ?? {}, recordIndex: index, status,
          freshness, recognized: confirmed, covered: [...covered], coverage: scope.coverage, severity: controls.severity, findings, ...(filtered ? {
            limitation: "The adapter may filter exceptions before reporting. Suppressed findings cannot be inferred.",
          } : {}) });
      }
    }
    const assessment = assessRequirement({ applicability: application.applicability, selection: obligation.selection,
      unresolved: Boolean(application.unresolvedInputs.length), subjects: keys, contributions });
    return { obligationId, applicationId, ruleId, bindingIds, evidenceIds, ...assessment };
  });
  return { plan, evidence, assessments, freshness, unbound: {
    records: report.execution.records.filter((_, index) => !boundRecords.has(index)),
    diagnostics: rawDiagnostics.filter((_, index) => !boundDiagnostics.has(index)),
    errors: report.errors,
  } };
}
