import { readAnalysisReviewReport } from "#src/features/inspection/domain/repository-review.js";

const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (!object(value)) return JSON.stringify(value);
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
}
function observedGraphStatus(before, after, section) {
  const projections = [before.graphs[section], after.graphs[section]];
  if (projections.some((graph) => !graph.provenance || graph.status === "not-run")) return "unknown";
  return projections.every((graph) => graph.status === "observed") ? "observed" : "partial";
}

function reportPathForComparison(value, root) {
  const source = String(value ?? "").replaceAll("\\", "/");
  const normalizedRoot = typeof root === "string" ? root.replaceAll("\\", "/").replace(/\/$/, "") : "";
  if (normalizedRoot && source.startsWith(`${normalizedRoot}/`)) return source.slice(normalizedRoot.length + 1);
  return source;
}

function diagnosticEntries(report) {
  return report.diagnostics.map((value) => {
    const location = object(value.location) ? value.location : {};
    const file = value.filePath ?? location.file ?? location.path ?? value.file ?? value.path ?? null;
    return { value, file: file === null ? null : reportPathForComparison(file, report.root) };
  });
}

function diagnosticIdentity(entry) {
  return stable([entry.value.ruleId, entry.file, entry.value.message ?? null, comparableEvidence(entry.value.evidence)]);
}

function comparableEvidence(evidence) {
  if (!object(evidence)) return evidence ?? null;
  const { path: evidencePath, line, column, ...details } = evidence;
  void evidencePath;
  void line;
  void column;
  return details;
}

function collectChanges(beforeEntries, afterEntries, identity, project = (value) => value, equivalent = (left, right) => stable(left) === stable(right)) {
  const beforeByKey = new Map();
  const afterByKey = new Map();
  const group = (entries, destination) => {
    for (const entry of entries) {
      const key = identity(entry);
      const values = destination.get(key) ?? [];
      values.push(entry);
      destination.set(key, values);
    }
  };
  group(beforeEntries, beforeByKey);
  group(afterEntries, afterByKey);
  const introduced = [];
  const resolved = [];
  let unchangedCount = 0;
  const changed = [];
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
        changed.push({ before, after: project(remaining.shift()) });
      } else {
        resolved.push(before);
      }
    }
    for (const entry of remaining) introduced.push(project(entry));
  }
  return { introduced, resolved, unchangedCount, changed };
}

function ownerIdentity(owner) {
  if (!object(owner)) return null;
  return stable([owner.kind, owner.applicationId ?? null, owner.unitId ?? null, owner.packageId ?? null, owner.workspaceId ?? null]);
}

function graphEdges(report) {
  const graph = report.graph;
  if (!Array.isArray(graph?.edges)) return [];
  const workspaceOwners = new Map((graph.nodes ?? []).filter((node) => node?.id && node.owner)
    .map((node) => [node.id, node.owner]));
  return graph.edges.filter((edge) => {
    const from = edge.fromOwner ?? workspaceOwners.get(edge.fromWorkspaceId);
    const to = edge.toOwner ?? workspaceOwners.get(edge.toWorkspaceId);
    return from && to && ownerIdentity(from) !== ownerIdentity(to);
  });
}

function comparableEdge(edge) {
  const { line, column, ...details } = edge;
  void line;
  void column;
  return details;
}

function contractEntries(report) {
  const facts = report.graph?.packageContractFacts;
  if (!object(facts)) return [];
  return [
    ...(facts.entries ?? []).map((entry) => ({ ...entry, surface: "runtime" })),
    ...(facts.declarationEntries ?? []).map((entry) => ({ ...entry, surface: "declaration" })),
  ];
}

function policyEntries(report) {
  return Array.isArray(report.policy?.controls) ? report.policy.controls : [];
}

function diagnosticComparable(value) {
  const { location, ...fields } = value;
  void location;
  if (Object.hasOwn(fields, "evidence")) fields.evidence = comparableEvidence(fields.evidence);
  return fields;
}

function verificationComparable(record) {
  return {
    executor: record.executor ?? null,
    ruleId: record.ruleId ?? null,
    owner: record.owner ?? null,
    status: record.status ?? null,
    scope: { kind: record.scope?.kind ?? null, coverage: record.scope?.coverage ?? null,
      pathCount: Array.isArray(record.scope?.paths) ? record.scope.paths.length : 0,
      exceptionCount: Array.isArray(record.scope?.exceptions) ? record.scope.exceptions.length : 0 },
  };
}

function executionCoverage(record) {
  const paths = Array.isArray(record?.scope?.paths) ? [...record.scope.paths].sort() : [];
  const exceptions = Array.isArray(record?.scope?.exceptions) ? [...record.scope.exceptions].sort() : [];
  return { executor: record?.executor ?? null, ruleId: record?.ruleId ?? null, owner: record?.owner ?? null,
    status: record?.status ?? null, scope: { kind: record?.scope?.kind ?? null, paths,
      exceptions, coverage: record?.scope?.coverage ?? null } };
}

function coverageComparable(coverage) {
  if (!object(coverage) || !Array.isArray(coverage.repositoryExecutors) || !Array.isArray(coverage.owners) || !Array.isArray(coverage.excluded)) return null;
  const owners = coverage.owners.map((owner) => ({ owner: owner.owner ?? null, workspaceId: owner.workspaceId ?? null,
    selected: owner.selected ?? null, status: owner.status ?? null, declared: Array.isArray(owner.declared) ? [...owner.declared].sort() : [],
    records: Array.isArray(owner.records) ? owner.records.map(executionCoverage).sort((left, right) => stable(left).localeCompare(stable(right))) : null }));
  return { apiVersion: coverage.apiVersion ?? null, repoWide: coverage.repoWide ?? null,
    repositoryExecutors: coverage.repositoryExecutors.map(executionCoverage).sort((left, right) => stable(left).localeCompare(stable(right))),
    owners: owners.sort((left, right) => stable([left.owner, left.workspaceId]).localeCompare(stable([right.owner, right.workspaceId]))),
    excluded: coverage.excluded.map(({ path, reason, workspaceId }) => ({ path, reason, workspaceId })).sort((left, right) => stable(left).localeCompare(stable(right))) };
}

function unavailableChanges(status) {
  return { status, introduced: [], resolved: [], unchangedCount: 0, changed: [] };
}

/** Compare two validated analysis/v2 reports and retain the evidence boundary for each section. */
export function compareAnalysisReports(beforeInput, afterInput, { beforeInputRevision, afterInputRevision } = {}) {
  const beforeProjection = readAnalysisReviewReport(beforeInput, { expectedInputRevision: beforeInputRevision });
  const afterProjection = readAnalysisReviewReport(afterInput, { expectedInputRevision: afterInputRevision });
  if (beforeProjection.validation.status !== "valid" || afterProjection.validation.status !== "valid") {
    return {
      apiVersion: "monoatlas.analysis-comparison/v1",
      status: "invalid",
      validation: { status: "invalid", before: beforeProjection.validation.issues, after: afterProjection.validation.issues },
      findings: { status: "unknown", introduced: [], resolved: [], unchangedCount: 0, changed: [], uncertain: { introduced: 0, resolved: 0 } },
      policyChanges: unavailableChanges("unknown"),
      dependencies: unavailableChanges("unknown"),
      publicContracts: { ...unavailableChanges("unknown"), evidence: "declared-package-entries-and-declarations", typeSurface: "not-provided" },
      verification: unavailableChanges("unknown"),
      freshness: { before: beforeProjection.freshness, after: afterProjection.freshness },
      limitations: ["At least one report failed analysis/v2 validation, so no comparison was calculated."],
    };
  }
  const before = beforeProjection.report;
  const after = afterProjection.report;
  const findings = collectChanges(diagnosticEntries(before), diagnosticEntries(after), diagnosticIdentity, (entry) => entry.value, (left, right) =>
    stable(diagnosticComparable(left)) === stable(diagnosticComparable(right)));
  const policyObserved = Array.isArray(before.policy?.controls) && Array.isArray(after.policy?.controls);
  const policyChanges = policyObserved
    ? collectChanges(policyEntries(before), policyEntries(after), (entry) => stable([entry.scope, entry.ruleId]))
    : unavailableChanges("unavailable");
  const dependencyStatus = observedGraphStatus(beforeProjection, afterProjection, "imports");
  const dependencies = dependencyStatus !== "unknown" ? collectChanges(graphEdges(before), graphEdges(after), (edge) => stable([
    edge.path, edge.specifier, edge.kind, edge.fromWorkspaceId, edge.toWorkspaceId,
  ]), comparableEdge) : unavailableChanges("unknown");
  const contractStatus = observedGraphStatus(beforeProjection, afterProjection, "api");
  const publicContracts = contractStatus !== "unknown" ? collectChanges(contractEntries(before), contractEntries(after), (entry) => stable([
    entry.workspaceId, entry.key, entry.host, entry.surface,
  ])) : unavailableChanges("unknown");
  const verificationObserved = Boolean(before.execution && after.execution);
  const beforeExecution = before.execution?.records ?? [];
  const afterExecution = after.execution?.records ?? [];
  const verification = verificationObserved ? collectChanges(beforeExecution, afterExecution, (record) => stable(executionCoverage(record)),
    verificationComparable)
    : unavailableChanges("unknown");
  const configurationChanged = before.configuration.fingerprint !== after.configuration.fingerprint;
  const policyStatus = policyObserved ? "observed" : configurationChanged ? "configuration-changed-details-unavailable" : "unchanged";
  const sameScope = object(before.scope) && object(after.scope) && stable(before.scope) === stable(after.scope);
  const beforeCoverage = coverageComparable(before.coverage);
  const afterCoverage = coverageComparable(after.coverage);
  const sameCoverage = beforeCoverage !== null && afterCoverage !== null && stable(beforeCoverage) === stable(afterCoverage);
  const sameCommand = typeof before.command === "string" && before.command.length > 0 && before.command === after.command;
  const currentInputs = before.freshness?.status === "current" && after.freshness?.status === "current";
  const reportsHaveErrors = before.errors.length > 0 || after.errors.length > 0;
  const executionCoverageChanged = verification.introduced.length > 0 || verification.resolved.length > 0 ||
    verification.changed.some(({ before: previous, after: next }) => previous.status !== next.status ||
      previous.scope?.coverage !== next.scope?.coverage);
  const findingsComparable = sameScope && sameCoverage && sameCommand && currentInputs && !reportsHaveErrors && !executionCoverageChanged;
  findings.status = findingsComparable ? "comparable" : "partial";
  findings.uncertain = findingsComparable ? { introduced: 0, resolved: 0 } : {
    introduced: findings.introduced.length,
    resolved: findings.resolved.length,
  };
  const sourceChanged = before.freshness?.fingerprint && after.freshness?.fingerprint
    ? before.freshness.fingerprint !== after.freshness.fingerprint : null;
  const hasChanges = [findings, policyChanges, dependencies, publicContracts, verification]
    .some((section) => section.introduced.length || section.resolved.length || section.changed.length) || configurationChanged;
  const limitations = [];
  if (!policyObserved && configurationChanged) limitations.push("The configuration fingerprint changed, but one or both reports lack explicit rule-control snapshots, so the specific policy changes cannot be identified.");
  if (!sameScope) limitations.push("The reports lack matching analysis scopes. Directional finding changes may reflect selected workspace or path coverage changes, so they are marked uncertain.");
  if (!sameCoverage) limitations.push("The reports lack matching coverage evidence. Directional finding changes may reflect checks that ran or paths observed, so they are marked uncertain.");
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
    verification: { status: verificationObserved ? "observed" : "unknown", ...verification },
    freshness: { before: beforeProjection.freshness, after: afterProjection.freshness, sourceChanged },
    limitations,
  };
}
