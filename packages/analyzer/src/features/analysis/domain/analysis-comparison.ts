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
type SideCounts = { before: number; after: number };
type NullableSideCounts = { before: number | null; after: number | null };
type OwnerComparison = {
  owners: { owner: unknown; sharedCount: number; addedCount: number; lostCount: number; unknownExecution: SideCounts; unknownBindings: NullableSideCounts }[];
  unbound: { before: number; after: number };
  unboundUnknownExecution: SideCounts;
  unboundUnknownBindings: NullableSideCounts;
};
type ComparisonOptions = { beforeInputRevision?: string; afterInputRevision?: string };

type Changes = {
  status: string;
  introduced: Evidence[];
  resolved: Evidence[];
  unchangedCount: number;
  changed: { before: Evidence; after: Evidence }[];
};
type FindingQualification = { finding: Evidence; status: "removed-in-observed-scope" | "policy-or-control-changed" | "insufficient-evidence" | "still-present"; reasons: string[]; policyChanges: { before: Evidence; after: Evidence }[] };
type ReportComparison = {
  apiVersion: "monoatlas.analysis-comparison/v1";
  status: "invalid" | "changed" | "unchanged";
  validation: { status: "valid" | "invalid"; before: ValidationIssue[]; after: ValidationIssue[] };
  findings: Changes & { uncertain: { introduced: number; resolved: number }; qualifications: FindingQualification[] };
  policyChanges: Changes & Evidence;
  dependencies: Changes;
  publicContracts: Changes & { evidence: string; typeSurface: string };
  verification: Changes & { completedRulePaths?: CompletedRulePaths; completedRulePathsByOwner?: OwnerComparison };
  freshness: { before: Freshness; after: Freshness; sourceChanged?: boolean | null; toolchain?: { status: string; versionsChanged: boolean | null; locationsChanged: boolean | null } };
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
    server: object(value.server) ? value.server : null,
    toolchain: object(value.toolchain) ? value.toolchain : null,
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
  return stable([owner.kind, owner.applicationId ?? null, owner.unitId ?? null, owner.packageId ?? null, owner.feature ?? null, owner.technicalId ?? null, owner.workspaceId ?? null]);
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

// Owner attribution is taken only from explicit record owners, never inferred from paths.
function compareOwnerPaths(before: Report, after: Report, previous: Evidence[], current: Evidence[]): OwnerComparison {
  function identity(owner: unknown): string | null {
    if (owner === "repository" || object(owner) && owner.kind === "repository") return stable(["repository"]);
    // Testing records carry qualified owner references. Architecture records
    // also include a workspace, which describes placement rather than identity.
    if (typeof owner === "string") {
      const match = /^(application|package|technical):([^:\s]+)$/.exec(owner);
      return match ? stable([match[1], match[2]]) : null;
    }
    if (!object(owner)) return null;
    const valid = (value: unknown) => typeof value === "string" && value.length > 0;
    switch (owner.kind) {
      case "application": return valid(owner.applicationId) ? stable([owner.kind, owner.applicationId]) : null;
      case "technical": return valid(owner.technicalId) ? stable([owner.kind, owner.technicalId]) : null;
      case "business-unit": return valid(owner.applicationId) && valid(owner.unitId)
        ? stable([owner.kind, owner.applicationId, owner.unitId]) : null;
      case "package":
        if (!valid(owner.packageId)) return null;
        if (owner.feature === undefined) return stable([owner.kind, owner.packageId]);
        return valid(owner.feature) ? stable([owner.kind, owner.packageId, owner.feature]) : null;
      default: return null;
    }
  }
  function collect(report: Report, entries: Evidence[]) {
    const owners = new Map<string, { owner: unknown; pairs: Set<string>; unknownExecution: number; unknownBindings: number }>();
    const unbound = new Set<string>();
    let unboundUnknownExecution = 0, unboundUnknownBindings = 0;
    function entryFor(owner: unknown) {
      const key = identity(owner);
      if (!key) return null;
      const entry = owners.get(key) ?? { owner, pairs: new Set<string>(), unknownExecution: 0, unknownBindings: 0 };
      if (object(owner) && !object(entry.owner)) entry.owner = owner;
      owners.set(key, entry);
      return entry;
    }
    for (const { status, ruleId, scope, owner } of entries) {
      if (status === "unknown") {
        const entry = entryFor(owner);
        if (entry) entry.unknownExecution++; else unboundUnknownExecution++;
      }
      if (status !== "completed" || typeof ruleId !== "string" || !ruleId || !object(scope) || !array(scope.paths)) continue;
      const entry = entryFor(owner);
      for (const path of scope.paths) {
        if (typeof path !== "string" || !path) continue;
        const pair = stable([ruleId, reportPathForComparison(path, report.root)]);
        if (entry) entry.pairs.add(pair); else unbound.add(pair);
      }
    }
    const graph = object(report.server?.portsAndAdapters) ? report.server.portsAndAdapters : null;
    const bindingsAvailable = graph !== null && array(graph.bindings) && graph.status !== "not-run" && graph.status !== "error";
    if (bindingsAvailable) for (const binding of records(graph.bindings)) {
      if (binding.status !== "unknown") continue;
      const entry = entryFor(binding.repositoryOwner);
      if (entry) entry.unknownBindings++; else unboundUnknownBindings++;
    }
    return { owners, unbound, unboundUnknownExecution, unboundUnknownBindings, bindingsAvailable };
  }
  const left = collect(before, previous), right = collect(after, current);
  const owners = [...new Set([...left.owners.keys(), ...right.owners.keys()])].sort().map((key) => {
    const earlier = left.owners.get(key), later = right.owners.get(key);
    const sharedCount = [...(earlier?.pairs ?? [])].filter((pair) => later?.pairs.has(pair)).length;
    return { owner: object(later?.owner) ? later.owner : earlier?.owner ?? later?.owner, sharedCount,
      addedCount: (later?.pairs.size ?? 0) - sharedCount, lostCount: (earlier?.pairs.size ?? 0) - sharedCount,
      unknownExecution: { before: earlier?.unknownExecution ?? 0, after: later?.unknownExecution ?? 0 },
      unknownBindings: { before: left.bindingsAvailable ? earlier?.unknownBindings ?? 0 : null,
        after: right.bindingsAvailable ? later?.unknownBindings ?? 0 : null } };
  });
  return { owners, unbound: { before: left.unbound.size, after: right.unbound.size },
    unboundUnknownExecution: { before: left.unboundUnknownExecution, after: right.unboundUnknownExecution },
    unboundUnknownBindings: { before: left.bindingsAvailable ? left.unboundUnknownBindings : null,
      after: right.bindingsAvailable ? right.unboundUnknownBindings : null } };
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

function toolchainDetails(before: Report, after: Report) {
  function snapshot(report: Report) {
    if (!array(report.toolchain?.providers)) return null;
    const versions: unknown[] = [];
    const locations = new Map<string, Set<string>>();
    const addLocation = (key: unknown, value: unknown) => {
      const identity = stable(key), values = locations.get(identity) ?? new Set<string>();
      values.add(stable(value));
      locations.set(identity, values);
    };
    const providers = records(report.toolchain.providers);
    for (const provider of providers) {
      versions.push([provider.name, provider.version]);
      addLocation([provider.name], [provider.manifest, provider.resolvedFrom]);
      if (object(provider.runtimeDependencies)) for (const dependency of records(provider.runtimeDependencies.packages)) {
        versions.push([provider.name, dependency.name, dependency.version]);
        addLocation([provider.name, dependency.name], dependency.manifest);
      }
    }
    return { versions: versions.sort(compareStable), locations,
      hasVersions: providers.some((provider) => typeof provider.version === "string"),
      hasLocations: providers.some((provider) => typeof provider.manifest === "string" || typeof provider.resolvedFrom === "string") };
  }
  const left = snapshot(before), right = snapshot(after);
  let commonLocationsChanged = false;
  if (left && right) for (const [key, values] of left.locations) {
    const other = right.locations.get(key);
    if (other && (values.size !== other.size || [...values].some((value) => !other.has(value)))) commonLocationsChanged = true;
  }
  return { versionsChanged: left?.hasVersions && right?.hasVersions ? stable(left.versions) !== stable(right.versions) : null,
    locationsChanged: left?.hasLocations && right?.hasLocations ? commonLocationsChanged : null };
}

function emptyChanges() {
  return { introduced: [], resolved: [], unchangedCount: 0, changed: [] };
}

function unavailableChanges() {
  return { status: "unknown", ...emptyChanges() };
}

function qualificationFor(finding: Evidence, before: Report, after: Report,
  policyChanges: Pick<Changes, "changed" | "introduced" | "resolved">,
  beforeExecution: Evidence[], afterExecution: Evidence[], sameScope: boolean, sameCoverage: boolean,
  selectionComparable: boolean, sameCommand: boolean, currentInputs: boolean, toolchainComparable: boolean,
  analyzerChanged: boolean, reportsHaveErrors: boolean, executionCoverageChanged: boolean,
  policyObserved: boolean, configurationChanged: boolean): FindingQualification {
  const entry = diagnosticEntries(before).find((candidate) => candidate.value === finding)!;
  const evidence = object(finding.evidence) ? finding.evidence : {};
  const owner = evidence.repositoryOwner ?? finding.owner;
  const applicationId = evidence.ruleApplicationId;
  const identityAvailable = typeof finding.ruleId === "string" && !!entry.file && (ownerIdentity(owner) !== null || typeof applicationId === "string");
  const remains = identityAvailable && diagnosticEntries(after).some((candidate) => {
    const nextEvidence = object(candidate.value.evidence) ? candidate.value.evidence : {};
    return candidate.value.ruleId === finding.ruleId && candidate.file === entry.file &&
      stable([nextEvidence.repositoryOwner ?? candidate.value.owner ?? null, nextEvidence.ruleApplicationId ?? null]) ===
      stable([owner ?? null, applicationId ?? null]);
  });
  const changes = policyChanges.changed.filter(({ before: previous }) => previous.ruleId === finding.ruleId);
  const addedControls = policyChanges.introduced.filter((control) => control.ruleId === finding.ruleId);
  const removedControls = policyChanges.resolved.filter((control) => control.ruleId === finding.ruleId);
  const reasons: string[] = [];
  if (!identityAvailable) reasons.push("Finding lacks a stable rule, owner or application, and file identity.");
  if (remains) reasons.push("A finding with the same rule, subject, and file remains; its details changed.");
  if (!sameScope) reasons.push("Analysis scope changed or is unavailable.");
  if (!sameCoverage) reasons.push("Coverage changed or is unavailable.");
  if (!selectionComparable) reasons.push("Repository selection changed or is unavailable.");
  if (!sameCommand) reasons.push("Analysis command changed or is unavailable.");
  if (!currentInputs) reasons.push("Current input freshness is unavailable.");
  if (!toolchainComparable || analyzerChanged) reasons.push("Toolchain or analyzer evidence differs or is unavailable.");
  if (reportsHaveErrors) reasons.push("Analysis reported errors.");
  if (executionCoverageChanged) reasons.push("Executor status or coverage changed.");
  if (!policyObserved) reasons.push("Rule control snapshots are unavailable.");
  if (configurationChanged) reasons.push("Configuration changed; obligation and source changes require review.");
  if (changes.length) reasons.push("Rule controls changed; review the recorded scopes and values.");
  if (addedControls.length) reasons.push("Rule controls were added; review their recorded scopes.");
  if (removedControls.length) reasons.push("Rule controls were removed; review their recorded scopes.");
  const matchesExecution = (report: Report, entries: Evidence[]) => entries.some((record) => {
    const scope = object(record.scope) ? record.scope : {};
    return record.ruleId === finding.ruleId && (typeof applicationId !== "string" || record.ruleApplicationId === applicationId) && record.status === "completed" && scope.coverage === "observed" &&
      Array.isArray(scope.paths) && scope.paths.some((path: unknown) => typeof path === "string" && reportPathForComparison(path, report.root) === entry.file) &&
      Array.isArray(scope.exceptions) && scope.exceptions.length === 0 && ownerIdentity(record.owner) !== null && ownerIdentity(record.owner) === ownerIdentity(owner);
  });
  if (!matchesExecution(before, beforeExecution) || !matchesExecution(after, afterExecution)) reasons.push("Completed, unexcepted execution for the finding's owner and file is unavailable.");
  const controlMatchesOwner = (control: Evidence) => {
    if (!object(control.scope) || !object(owner)) return false;
    if (owner.kind === "repository") return control.scope.kind === "repository";
    const id = owner.kind === "application" ? owner.applicationId : owner.kind === "package" ? owner.packageId : owner.kind === "technical" ? owner.technicalId : null;
    return typeof id === "string" && control.scope.kind === owner.kind && control.scope.id === id;
  };
  const controls = policyEntries(before).filter((control) => control.ruleId === finding.ruleId && controlMatchesOwner(control));
  if (controls.length !== 1 || controls[0].enabled !== true || !Array.isArray(controls[0].exceptions) || controls[0].exceptions.length > 0 ||
    stable(controls) !== stable(policyEntries(after).filter((control) => control.ruleId === finding.ruleId && controlMatchesOwner(control)))) reasons.push("An unchanged active, unexcepted rule control cannot be established.");
  return { finding, status: remains ? "still-present" : changes.length || addedControls.length || removedControls.length ? "policy-or-control-changed" : reasons.length ? "insufficient-evidence" : "removed-in-observed-scope", reasons, policyChanges: changes };
}

function comparisonSections(beforeProjection: Review, afterProjection: Review, before: Report, after: Report) {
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
  return { policyObserved, policyChanges, dependencyStatus, dependencies, contractStatus, publicContracts,
    verificationObserved, beforeExecution, afterExecution, verification };
}

function comparisonReadiness(before: Report, after: Report, beforeProjection: Review, afterProjection: Review,
  verification: Pick<Changes, "introduced" | "resolved" | "changed">) {
  const configurationChanged = before.configuration.fingerprint !== after.configuration.fingerprint;
  const sameScope = object(before.scope) && object(after.scope) && stable(before.scope) === stable(after.scope);
  const beforeCoverage = coverageComparable(before.coverage);
  const afterCoverage = coverageComparable(after.coverage);
  const sameCoverage = beforeCoverage !== null && afterCoverage !== null && stable(beforeCoverage) === stable(afterCoverage);
  const beforeSelection = selectionIdentity(before);
  const afterSelection = selectionIdentity(after);
  const selectionComparable = beforeSelection !== null && afterSelection !== null && stable(beforeSelection) === stable(afterSelection);
  const sameCommand = typeof before.command === "string" && before.command.length > 0 && before.command === after.command;
  const currentInputs = before.freshness?.status === "current" && after.freshness?.status === "current" &&
    beforeProjection.freshness.status !== "stale" && afterProjection.freshness.status !== "stale";
  const reportsHaveErrors = before.errors.length > 0 || after.errors.length > 0;
  const executionCoverageChanged = verification.introduced.length > 0 || verification.resolved.length > 0 ||
    verification.changed.some(({ before: previous, after: next }) => {
      const previousScope = object(previous.scope) ? previous.scope : {};
      const nextScope = object(next.scope) ? next.scope : {};
      return previous.status !== next.status || previousScope.coverage !== nextScope.coverage;
    });
  const analyzerChanged = ["version", "sourceFingerprint"].some((key) =>
    typeof before.analyzer?.[key] === "string" && typeof after.analyzer?.[key] === "string" && before.analyzer[key] !== after.analyzer[key]);
  const beforeToolchain = before.freshness?.toolchainFingerprint;
  const afterToolchain = after.freshness?.toolchainFingerprint;
  const toolchainComparable = typeof beforeToolchain === "string" && beforeToolchain.length > 0 &&
    typeof afterToolchain === "string" && afterToolchain.length > 0 && beforeToolchain === afterToolchain;
  return { configurationChanged, sameScope, sameCoverage, selectionComparable, sameCommand, currentInputs,
    reportsHaveErrors, executionCoverageChanged, analyzerChanged, beforeToolchain, afterToolchain, toolchainComparable };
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
      findings: { status: "unknown", introduced: [], resolved: [], unchangedCount: 0, changed: [], uncertain: { introduced: 0, resolved: 0 }, qualifications: [] },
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
  const sections = comparisonSections(beforeProjection, afterProjection, before, after);
  const { policyObserved, policyChanges, dependencyStatus, dependencies, contractStatus, publicContracts, verificationObserved, beforeExecution, afterExecution, verification } = sections;
  const readiness = comparisonReadiness(before, after, beforeProjection, afterProjection, verification);
  const { configurationChanged, sameScope, sameCoverage, selectionComparable, sameCommand, currentInputs,
    reportsHaveErrors, executionCoverageChanged, analyzerChanged, beforeToolchain, afterToolchain, toolchainComparable } = readiness;
  const policyStatus = policyObserved ? "observed" : configurationChanged ? "configuration-changed-details-unavailable" : "unchanged";
  const findingsComparable = toolchainComparable && sameScope && sameCoverage && selectionComparable && sameCommand && currentInputs && !reportsHaveErrors && !executionCoverageChanged && !analyzerChanged;
  const qualifications = findingChanges.resolved.map((finding) => qualificationFor(
    finding, before, after, policyChanges, beforeExecution, afterExecution, sameScope, sameCoverage,
    selectionComparable, sameCommand, currentInputs, toolchainComparable, analyzerChanged,
    reportsHaveErrors, executionCoverageChanged, policyObserved, configurationChanged,
  ));
  const findings = {
    ...findingChanges,
    qualifications,
    status: findingsComparable ? "comparable" : "partial",
    uncertain: findingsComparable ? { introduced: 0, resolved: 0 } : {
      introduced: findingChanges.introduced.length,
      resolved: findingChanges.resolved.length,
    },
  };
  const sourceChanged = before.freshness?.fingerprint && after.freshness?.fingerprint
    ? before.freshness.fingerprint !== after.freshness.fingerprint : null;
  const hasChanges = [findings, policyChanges, dependencies, publicContracts, verification]
    .some((section) => section.introduced.length || section.resolved.length || section.changed.length) || configurationChanged ||
    typeof beforeToolchain === "string" && typeof afterToolchain === "string" && beforeToolchain !== afterToolchain;
  const limitations = comparisonLimitations({ before, after, policyObserved, configurationChanged, toolchainComparable,
    analyzerChanged, sameScope, sameCoverage, selectionComparable, sameCommand, currentInputs,
    executionCoverageChanged, reportsHaveErrors, dependencyStatus, contractStatus });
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
      ...(verificationObserved ? { completedRulePaths: compareCompletedRulePaths(before, after, beforeExecution, afterExecution),
        completedRulePathsByOwner: compareOwnerPaths(before, after, beforeExecution, afterExecution) } : {}) },
    freshness: { before: beforeProjection.freshness, after: afterProjection.freshness, sourceChanged,
      toolchain: { status: toolchainComparable ? "matching" : typeof beforeToolchain === "string" && typeof afterToolchain === "string" ? "changed" : "unknown",
        ...toolchainDetails(before, after) } },
    limitations,
  };
}

function comparisonLimitations({ before, after, policyObserved, configurationChanged, toolchainComparable,
  analyzerChanged, sameScope, sameCoverage, selectionComparable, sameCommand, currentInputs,
  executionCoverageChanged, reportsHaveErrors, dependencyStatus, contractStatus }: {
  before: Report; after: Report; policyObserved: boolean; configurationChanged: boolean; toolchainComparable: boolean;
  analyzerChanged: boolean; sameScope: boolean; sameCoverage: boolean; selectionComparable: boolean; sameCommand: boolean;
  currentInputs: boolean; executionCoverageChanged: boolean; reportsHaveErrors: boolean;
  dependencyStatus: string; contractStatus: string;
}): string[] {
  const limitations: string[] = [];
  if (!policyObserved && configurationChanged) limitations.push("The configuration fingerprint changed, but one or both reports lack explicit rule-control snapshots, so the specific policy changes cannot be identified.");
  if (!toolchainComparable) limitations.push("Toolchain fingerprint changed or is unavailable. Directional finding changes are uncertain; a different installation or location may change the fingerprint.");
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
  return limitations;
}
