import type { CompletedRulePaths } from "#src/features/analysis/domain/comparison-public-contract.types.js";
import { readAnalysisReviewReport } from "#src/features/inspection/index.js";

type Evidence = Record<string, unknown>;
type GraphSection = "imports" | "api";
type ValidationIssue = { code: string; field: string; message: string };
type Freshness = Evidence & { status: string };
type Review = {
  validation: { status: string; issues: ValidationIssue[] };
  report: unknown;
  graphs: Record<GraphSection, { status: unknown; provenance: string | null }> | null;
  freshness: Freshness;
};
type DiagnosticEntry = { value: Evidence; file: string | null };
type ComparisonOptions = { beforeInputRevision?: string; afterInputRevision?: string };

type Changes = {
  status: string;
  introduced: Evidence[];
  resolved: Evidence[];
  unchangedCount: number;
  changed: { before: Evidence; after: Evidence }[];
};
type ReportComparison = {
  apiVersion: "monoatlas.analysis-comparison/v1";
  status: "invalid" | "changed" | "unchanged";
  validation: { status: "valid" | "invalid"; before: ValidationIssue[]; after: ValidationIssue[] };
  findings: Changes & { uncertain: { introduced: number; resolved: number } };
  policyChanges: Changes & Evidence;
  dependencies: Changes;
  publicContracts: Changes & { evidence: string; typeSurface: string };
  verification: Changes & { completedRulePaths?: CompletedRulePaths };
  freshness: { before: Freshness; after: Freshness; sourceChanged?: boolean | null };
  limitations: string[];
};

const object = (value: unknown): value is Evidence => value !== null && typeof value === "object" && !Array.isArray(value);
const array = (value: unknown): value is unknown[] => Array.isArray(value);

function records(value: unknown): Evidence[] {
  return array(value) && value.every(object) ? value : [];
}

// The inspection reader validates the report. Narrow only the fields used for
// comparison and retain original records so extra evidence survives the diff.
function comparisonInput(value: unknown) {
  if (!object(value) || !object(value.configuration) || typeof value.configuration.fingerprint !== "string") {
    throw new TypeError("Validated analysis report lacks its configuration fingerprint.");
  }
  return {
    analyzer: object(value.toolchain) && object(value.toolchain.analyzer) ? value.toolchain.analyzer : null,
    root: value.root,
    diagnostics: records(value.diagnostics),
    errors: records(value.errors),
    configuration: { fingerprint: value.configuration.fingerprint },
    graph: object(value.graph) ? value.graph : null,
    policy: object(value.policy) ? value.policy : null,
    execution: object(value.execution) ? value.execution : null,
    freshness: object(value.freshness) ? value.freshness : null,
    coverage: value.coverage,
    workspace: object(value.workspace) ? value.workspace : null,
    command: value.command,
    scope: value.scope,
  };
}
type Report = ReturnType<typeof comparisonInput>;

function stable(value: unknown): string {
  if (array(value)) return `[${value.map(stable).join(",")}]`;
  if (!object(value)) return JSON.stringify(value);
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
}
function observedGraphStatus(before: Review, after: Review, section: GraphSection) {
  if (!before.graphs || !after.graphs) return "unknown";
  const projections = [before.graphs[section], after.graphs[section]];
  if (projections.some((graph) => !graph.provenance || graph.status === "not-run")) return "unknown";
  return projections.every((graph) => graph.status === "observed") ? "observed" : "partial";
}

function reportPathForComparison(value: unknown, root: unknown) {
  const source = String(value).replaceAll("\\", "/");
  const normalizedRoot = typeof root === "string" ? root.replaceAll("\\", "/").replace(/\/$/, "") : "";
  if (normalizedRoot && source.startsWith(`${normalizedRoot}/`)) return source.slice(normalizedRoot.length + 1);
  return source;
}

function diagnosticEntries(report: Report) {
  return report.diagnostics.map((value) => {
    const location = object(value.location) ? value.location : {};
    const file = value.filePath ?? location.file ?? location.path ?? value.file ?? value.path ?? null;
    return { value, file: file === null ? null : reportPathForComparison(file, report.root) };
  });
}

function diagnosticIdentity(entry: DiagnosticEntry) {
  return stable([entry.value.ruleId, entry.file, entry.value.message ?? null, comparableEvidence(entry.value.evidence)]);
}

function comparableEvidence(evidence: unknown) {
  if (!object(evidence)) return evidence ?? null;
  const { path: evidencePath, line, column, ...details } = evidence;
  void evidencePath;
  void line;
  void column;
  return details;
}

function collectChanges<Entry, Result>(
  beforeEntries: Entry[],
  afterEntries: Entry[],
  identity: (entry: Entry) => string,
  project: (entry: Entry) => Result,
  equivalent: (left: Result, right: Result) => boolean = (left, right) => stable(left) === stable(right),
) {
  const beforeByKey = new Map<string, Entry[]>();
  const afterByKey = new Map<string, Entry[]>();
  const group = (entries: Entry[], destination: Map<string, Entry[]>) => {
    for (const entry of entries) {
      const key = identity(entry);
      const values = destination.get(key) ?? [];
      values.push(entry);
      destination.set(key, values);
    }
  };
  group(beforeEntries, beforeByKey);
  group(afterEntries, afterByKey);
  const introduced: Result[] = [];
  const resolved: Result[] = [];
  let unchangedCount = 0;
  const changed: { before: Result; after: Result }[] = [];
  for (const key of new Set([...beforeByKey.keys(), ...afterByKey.keys()])) {
    const previous = beforeByKey.get(key) ?? [];
    const next = afterByKey.get(key) ?? [];
    const remaining = [...next];
    for (const previousEntry of previous) {
      const before = project(previousEntry);
      const equalIndex = remaining.findIndex((nextEntry) => equivalent(before, project(nextEntry)));
      if (equalIndex >= 0) {
        unchangedCount += 1;
        remaining.splice(equalIndex, 1);
      } else if (remaining.length) {
        changed.push({ before, after: project(remaining[0]) });
        remaining.shift();
      } else {
        resolved.push(before);
      }
    }
    for (const entry of remaining) introduced.push(project(entry));
  }
  return { introduced, resolved, unchangedCount, changed };
}

function ownerIdentity(owner: unknown) {
  if (!object(owner)) return null;
  return stable([owner.kind, owner.applicationId ?? null, owner.unitId ?? null, owner.packageId ?? null, owner.workspaceId ?? null]);
}

function graphEdges(report: Report) {
  const graph = report.graph;
  if (!graph) return [];
  const workspaceOwners = new Map(records(graph.nodes).filter((node) => node?.id && node.owner)
    .map((node) => [node.id, node.owner]));
  return records(graph.edges).filter((edge) => {
    const from = edge.fromOwner ?? workspaceOwners.get(edge.fromWorkspaceId);
    const to = edge.toOwner ?? workspaceOwners.get(edge.toWorkspaceId);
    return from && to && ownerIdentity(from) !== ownerIdentity(to);
  });
}

function comparableEdge(edge: Evidence) {
  const { line, column, ...details } = edge;
  void line;
  void column;
  return details;
}

function contractEntries(report: Report): Evidence[] {
  const facts = report.graph?.packageContractFacts;
  if (!object(facts)) return [];
  return [
    ...records(facts.entries).map((entry) => ({ ...entry, surface: "runtime" })),
    ...records(facts.declarationEntries).map((entry) => ({ ...entry, surface: "declaration" })),
  ];
}

function policyEntries(report: Report) {
  return records(report.policy?.controls);
}

function diagnosticComparable(value: Evidence) {
  const { location, ...fields } = value;
  void location;
  if (Object.hasOwn(fields, "evidence")) fields.evidence = comparableEvidence(fields.evidence);
  return fields;
}

function verificationComparable(record: Evidence) {
  const scope = object(record.scope) ? record.scope : {};
  return {
    executor: record.executor ?? null,
    ruleId: record.ruleId ?? null,
    owner: record.owner ?? null,
    status: record.status ?? null,
    scope: { kind: scope.kind ?? null, coverage: scope.coverage ?? null,
      pathCount: array(scope.paths) ? scope.paths.length : 0,
      exceptionCount: array(scope.exceptions) ? scope.exceptions.length : 0 },
  };
}

function executionCoverage(value: unknown) {
  const record = object(value) ? value : {};
  const scope = object(record.scope) ? record.scope : {};
  const paths = array(scope.paths) ? [...scope.paths].sort() : [];
  const exceptions = array(scope.exceptions) ? [...scope.exceptions].sort() : [];
  return { executor: record.executor ?? null, ruleId: record.ruleId ?? null, owner: record.owner ?? null,
    status: record.status ?? null, scope: { kind: scope.kind ?? null, paths,
      exceptions, coverage: scope.coverage ?? null } };
}

// Count explicit completed scopes only. This projection intentionally ignores
// executor grouping and cannot establish the comparability of findings.
function completedRulePaths(entries: Evidence[], root: unknown) {
  const paths = new Map<string, Set<string>>();
  for (const { status, ruleId, scope } of entries) {
    if (status !== "completed" || typeof ruleId !== "string" || !ruleId || !object(scope) || !array(scope.paths)) continue;
    const files = paths.get(ruleId) ?? new Set<string>();
    for (const file of scope.paths) if (typeof file === "string" && file) files.add(reportPathForComparison(file, root));
    paths.set(ruleId, files);
  }
  return paths;
}

function compareCompletedRulePaths(before: Report, after: Report, previous: Evidence[], current: Evidence[]): CompletedRulePaths {
  const earlier = completedRulePaths(previous, before.root);
  const later = completedRulePaths(current, after.root);
  let sharedCount = 0;
  const lost: { ruleId: string; path: string }[] = [];
  for (const [ruleId, files] of earlier) {
    const next = later.get(ruleId);
    for (const path of files) {
      if (next?.has(path)) sharedCount++;
      else lost.push({ ruleId, path });
    }
  }
  lost.sort((a, b) => a.ruleId.localeCompare(b.ruleId) || a.path.localeCompare(b.path));
  const addedCount = [...later.values()].reduce((count, files) => count + files.size, 0) - sharedCount;
  return { sharedCount, addedCount, lost };
}

function compareStable(left: unknown, right: unknown) {
  return stable(left).localeCompare(stable(right));
}

function coverageComparable(coverage: unknown) {
  if (!object(coverage) || !array(coverage.repositoryExecutors) || !array(coverage.owners) || !array(coverage.excluded)) return null;
  const owners = coverage.owners.map((value) => {
    if (value == null) throw new TypeError("Missing coverage owner.");
    const owner = object(value) ? value : {};
    return { owner: owner.owner ?? null, workspaceId: owner.workspaceId ?? null,
      selected: owner.selected ?? null, status: owner.status ?? null, declared: array(owner.declared) ? [...owner.declared].sort() : [],
      records: array(owner.records) ? owner.records.map(executionCoverage).sort(compareStable) : null };
  });
  const excluded = coverage.excluded.map((value) => {
    if (value == null) throw new TypeError("Missing coverage exclusion.");
    const { path, reason, workspaceId } = object(value) ? value : {};
    return { path, reason, workspaceId };
  });
  const selection = object(coverage.selection) && typeof coverage.selection.digest === "string"
    ? { digest: coverage.selection.digest, status: coverage.selection.status ?? null }
    : null;
  return { apiVersion: coverage.apiVersion ?? null, repoWide: coverage.repoWide ?? null, selection,
    repositoryExecutors: coverage.repositoryExecutors.map(executionCoverage).sort(compareStable),
    owners: owners.sort((left, right) => compareStable([left.owner, left.workspaceId], [right.owner, right.workspaceId])),
    excluded: excluded.sort(compareStable) };
}

function selectionIdentity(report: Report): { digest: string; status: unknown } | null {
  const selection = object(report.workspace?.selection) ? report.workspace.selection
    : object(report.coverage) && object(report.coverage.selection) ? report.coverage.selection : null;
  return selection && typeof selection.digest === "string"
    ? { digest: selection.digest, status: selection.status ?? null,
      ...(typeof selection.membershipDigest === "string" ? { membershipDigest: selection.membershipDigest } : {}) }
    : null;
}

function emptyChanges() {
  return { introduced: [], resolved: [], unchangedCount: 0, changed: [] };
}

function unavailableChanges() {
  return { status: "unknown", ...emptyChanges() };
}

/** Compare two validated analysis/v2 reports and retain the evidence boundary for each section. */
export function compareAnalysisReports(beforeInput: unknown, afterInput: unknown,
  { beforeInputRevision, afterInputRevision }: ComparisonOptions = {}): ReportComparison {
  const beforeProjection: Review = readAnalysisReviewReport(beforeInput, { expectedInputRevision: beforeInputRevision });
  const afterProjection: Review = readAnalysisReviewReport(afterInput, { expectedInputRevision: afterInputRevision });
  if (beforeProjection.validation.status !== "valid" || afterProjection.validation.status !== "valid") {
    return {
      apiVersion: "monoatlas.analysis-comparison/v1",
      status: "invalid",
      validation: { status: "invalid", before: beforeProjection.validation.issues, after: afterProjection.validation.issues },
      findings: { status: "unknown", introduced: [], resolved: [], unchangedCount: 0, changed: [], uncertain: { introduced: 0, resolved: 0 } },
      policyChanges: unavailableChanges(),
      dependencies: unavailableChanges(),
      publicContracts: { ...unavailableChanges(), evidence: "declared-package-entries-and-declarations", typeSurface: "not-provided" },
      verification: unavailableChanges(),
      freshness: { before: beforeProjection.freshness, after: afterProjection.freshness },
      limitations: ["At least one report failed analysis/v2 validation, so no comparison was calculated."],
    };
  }
  const before = comparisonInput(beforeProjection.report);
  const after = comparisonInput(afterProjection.report);
  const findingChanges = collectChanges(diagnosticEntries(before), diagnosticEntries(after), diagnosticIdentity, (entry) => entry.value, (left, right) =>
    stable(diagnosticComparable(left)) === stable(diagnosticComparable(right)));
  const policyObserved = Array.isArray(before.policy?.controls) && Array.isArray(after.policy?.controls);
  const policyChanges = policyObserved
    ? collectChanges(policyEntries(before), policyEntries(after), (entry) => stable([entry.scope, entry.ruleId]), (entry) => entry)
    : { status: "unavailable", ...emptyChanges() };
  const dependencyStatus = observedGraphStatus(beforeProjection, afterProjection, "imports");
  const dependencies = dependencyStatus !== "unknown" ? collectChanges(graphEdges(before), graphEdges(after), (edge) => stable([
    edge.path, edge.specifier, edge.kind, edge.fromWorkspaceId, edge.toWorkspaceId,
  ]), comparableEdge) : emptyChanges();
  const contractStatus = observedGraphStatus(beforeProjection, afterProjection, "api");
  const publicContracts = contractStatus !== "unknown" ? collectChanges(contractEntries(before), contractEntries(after), (entry) => stable([
    entry.workspaceId, entry.key, entry.host, entry.surface,
  ]), (entry) => entry) : emptyChanges();
  const verificationObserved = Boolean(before.execution && after.execution);
  const beforeExecution = records(before.execution?.records);
  const afterExecution = records(after.execution?.records);
  const verification = verificationObserved ? collectChanges(beforeExecution, afterExecution, (record) => stable(executionCoverage(record)),
    verificationComparable)
    : emptyChanges();
  const configurationChanged = before.configuration.fingerprint !== after.configuration.fingerprint;
  const policyStatus = policyObserved ? "observed" : configurationChanged ? "configuration-changed-details-unavailable" : "unchanged";
  const sameScope = object(before.scope) && object(after.scope) && stable(before.scope) === stable(after.scope);
  const beforeCoverage = coverageComparable(before.coverage);
  const afterCoverage = coverageComparable(after.coverage);
  const sameCoverage = beforeCoverage !== null && afterCoverage !== null && stable(beforeCoverage) === stable(afterCoverage);
  const beforeSelection = selectionIdentity(before);
  const afterSelection = selectionIdentity(after);
  const selectionComparable = beforeSelection !== null && afterSelection !== null && stable(beforeSelection) === stable(afterSelection);
  const sameCommand = typeof before.command === "string" && before.command.length > 0 && before.command === after.command;
  const currentInputs = before.freshness?.status === "current" && after.freshness?.status === "current";
  const reportsHaveErrors = before.errors.length > 0 || after.errors.length > 0;
  const executionCoverageChanged = verification.introduced.length > 0 || verification.resolved.length > 0 ||
    verification.changed.some(({ before: previous, after: next }) => previous.status !== next.status ||
      previous.scope?.coverage !== next.scope?.coverage);
  const analyzerChanged = ["version", "sourceFingerprint"].some((key) =>
    typeof before.analyzer?.[key] === "string" && typeof after.analyzer?.[key] === "string" && before.analyzer[key] !== after.analyzer[key]);
  const findingsComparable = sameScope && sameCoverage && selectionComparable && sameCommand && currentInputs && !reportsHaveErrors && !executionCoverageChanged && !analyzerChanged;
  const findings = {
    ...findingChanges,
    status: findingsComparable ? "comparable" : "partial",
    uncertain: findingsComparable ? { introduced: 0, resolved: 0 } : {
      introduced: findingChanges.introduced.length,
      resolved: findingChanges.resolved.length,
    },
  };
  const sourceChanged = before.freshness?.fingerprint && after.freshness?.fingerprint
    ? before.freshness.fingerprint !== after.freshness.fingerprint : null;
  const hasChanges = [findings, policyChanges, dependencies, publicContracts, verification]
    .some((section) => section.introduced.length || section.resolved.length || section.changed.length) || configurationChanged;
  const limitations: string[] = [];
  if (!policyObserved && configurationChanged) limitations.push("The configuration fingerprint changed, but one or both reports lack explicit rule-control snapshots, so the specific policy changes cannot be identified.");
  if (analyzerChanged) limitations.push("Analyzer version or source fingerprint changed. The same rule and path may have been assessed differently.");
  if (!sameScope) limitations.push("The reports lack matching analysis scopes. Directional finding changes may reflect selected workspace or path coverage changes, so they are marked uncertain.");
  if (!sameCoverage) limitations.push("The reports lack matching coverage evidence. Directional finding changes may reflect checks that ran or paths observed, so they are marked uncertain.");
  if (!selectionComparable) limitations.push("The reports lack matching repository selection evidence. A changed or unavailable ignore policy may have removed findings from observation, so directional changes are uncertain.");
  if (!sameCommand) limitations.push("The reports lack matching analysis commands. Directional finding changes may reflect different selected checks, so they are marked uncertain.");
  if (!currentInputs) limitations.push("One or both reports lack current input freshness evidence, so finding changes are marked uncertain.");
  if (executionCoverageChanged) limitations.push("Executor status or coverage changed. Directional finding changes may reflect different verification coverage, so they are marked uncertain.");
  if (reportsHaveErrors) limitations.push("At least one analysis report contains errors. Directional finding changes may reflect incomplete provider execution, so they are marked uncertain.");
  if (dependencyStatus === "partial" || contractStatus === "partial") limitations.push("Partial graph sections compare the recorded facts. Unresolved inputs can hide other dependencies or entries.");
  if (!before.graph || !after.graph) limitations.push("Dependency comparison requires workspace graphs in both reports.");
  if (!before.graph?.packageContractFacts || !after.graph?.packageContractFacts) limitations.push("Public package contract comparison requires package contract facts in both reports.");
  limitations.push("Public contract evidence covers declared package entry and declaration resolution facts. It does not describe individual TypeScript exports or signatures.");
  if (!before.execution || !after.execution) limitations.push("Verification comparison requires execution records in both reports.");
  return {
    apiVersion: "monoatlas.analysis-comparison/v1",
    status: hasChanges ? "changed" : "unchanged",
    validation: { status: "valid", before: [], after: [] },
    findings,
    policyChanges: { ...policyChanges, status: policyObserved ? "observed" : "unavailable", policyDetailStatus: policyStatus,
      configurationChanged, beforeFingerprint: before.configuration.fingerprint, afterFingerprint: after.configuration.fingerprint },
    dependencies: { status: dependencyStatus, ...dependencies },
    publicContracts: { status: contractStatus,
      evidence: "declared-package-entries-and-declarations", typeSurface: "not-provided", ...publicContracts },
    verification: { status: verificationObserved ? "observed" : "unknown", ...verification,
      ...(verificationObserved ? { completedRulePaths: compareCompletedRulePaths(before, after, beforeExecution, afterExecution) } : {}) },
    freshness: { before: beforeProjection.freshness, after: afterProjection.freshness, sourceChanged },
    limitations,
  };
}
