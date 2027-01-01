import {
  type AuthoredClientArchitecture, type AuthoredRepositoryConfig, type AuthoredServerArchitecture, type RepositoryDesign, type RepositoryModel, type RepositoryModelConfig, type RepositoryOwner,
  authorRepositoryConfiguration, hasAuthoredArchitecture, isRepositoryDesign,
  readRepositoryConfiguration, readRepositoryDesign, resolveRepositoryModel,
} from "#src/features/architecture/index.js";

const ANALYSIS_API_VERSION = "monoatlas.analysis/v2";
type Evidence = Record<string, unknown>;
type ValidationIssue = { code: string; field: string; message: string };
type GraphEvidence = Evidence & { unknown: unknown[]; errors: unknown[] };
interface ValidatedReport extends Evidence {
  apiVersion: typeof ANALYSIS_API_VERSION;
  analyzerVersion?: string;
  configuration: { fingerprint: string };
  diagnostics: (Evidence & { ruleId: string })[];
  errors: (Evidence & { message: string })[];
  unknown?: unknown[];
  limitations?: unknown[];
  freshness?: { status: "current" | "stale" | "unknown"; fingerprint: string | null };
  repository?: { packages: (Evidence & { policy?: { allowedDependencies?: string[] | null } })[] };
  graph?: GraphEvidence & {
    nodes: Evidence[]; edges: Evidence[];
    packageContractFacts?: GraphEvidence & { entries: Evidence[]; declarationEntries: Evidence[] };
  };
}
type ReviewOptions = { expectedConfigFingerprint?: string; expectedInputRevision?: string };
type ReviewProjection = {
  apiVersion: "monoatlas.analysis-review/v1"; status: unknown;
  validation: { status: "invalid" | "valid"; issues: ValidationIssue[] };
  original: unknown; report: unknown;
  source: { apiVersion: unknown; analyzerVersion: unknown; configFingerprint: unknown; inputFingerprint: unknown; freshness?: string };
  freshness: {
    status: "current" | "unknown" | "stale";
    configuration: ReturnType<typeof compareFingerprint>; input: ReturnType<typeof compareFingerprint>;
  };
  graphs: ReturnType<typeof reviewGraphs> | null;
  analysis: {
    status: unknown; errors: ValidatedReport["errors"]; diagnostics: ValidatedReport["diagnostics"];
    execution: unknown; coverage: unknown; unknown: unknown[]; limitations: unknown[]; freshness: ValidatedReport["freshness"] | null;
  } | null;
  execution: { status: "not-run" };
};
type DesignInput = RepositoryModelConfig | AuthoredRepositoryConfig | RepositoryDesign;
type ComparisonOptions = {
  beforeReport?: unknown; afterReport?: unknown; beforeInputRevision?: string; afterInputRevision?: string;
};
type OwnerEntry = {
  kind: string; id: string; workspaceId: string | null; owner: RepositoryOwner | null;
  relatedOwners?: RepositoryOwner[]; relatedWorkspaceIds?: string[]; value: unknown;
};
type AffectedOwner = {
  kind: string; id: string; owner?: RepositoryOwner; before: RepositoryOwner | null; after: RepositoryOwner | null;
};

type ManualTask = { owner: AffectedOwner | { kind: "repository" }; status: "planned"; reason: string };
type DesignChange = { id: string; before: unknown; after: unknown; workspaceIds: string[]; provenance: string };
type SystemImpact<Side extends "before" | "after"> = {
  side: Side; status: "declared" | "not-applicable";
  operations: { id: string; contractId: string; owner: RepositoryOwner | null; provenance: string }[];
  consumers: { id: string; contractId: string; owner: RepositoryOwner | null; provenance: string }[];
};
type DesignComparison = {
  apiVersion: "monoatlas.repository-design-comparison/v1"; status: "changed" | "unchanged";
  beforeFingerprint: string; afterFingerprint: string;
  changes: DesignChange[]; affectedOwners: AffectedOwner[];
  consumers: { before: ReturnType<typeof observedConsumers>; after: ReturnType<typeof observedConsumers> };
  systemImpact: { before: SystemImpact<"before">; after: SystemImpact<"after"> };
  manualTasks: ManualTask[]; execution: { status: "not-run" };
};

const array = (value: unknown): value is unknown[] => Array.isArray(value);
const object = (value: unknown): value is Evidence => value !== null && typeof value === "object" && !Array.isArray(value);
function fieldOf(value: unknown, key: string): unknown {
  if (value === null || typeof value !== "object" && typeof value !== "function") return undefined;
  return Reflect.get(value, key);
}

// The report schema does not constrain package IDs. Preserve the legacy path representation.
const packageLabel = (id: unknown) => String(id);
const nonEmpty = (value: unknown): value is string => typeof value === "string" && value.length > 0;

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (!object(value)) return JSON.stringify(value);
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
}

function graphStatus(graph: unknown, fallback = "unknown") {
  if (!object(graph)) return fallback;
  if (Array.isArray(graph.errors) && graph.errors.length) return "error";
  if (Array.isArray(graph.unknown) && graph.unknown.length) return "unknown";
  if (typeof graph.status === "string" && ["observed", "not-run", "unknown", "error", "disabled", "excepted", "stale"].includes(graph.status)) return graph.status;
  return fallback;
}

function compareFingerprint(actual: unknown, expected?: string) {
  if (!nonEmpty(expected)) return { status: "unknown", expected: expected ?? null, actual: nonEmpty(actual) ? actual : null };
  if (!nonEmpty(actual)) return { status: "unknown", expected, actual: null };
  return { status: actual === expected ? "current" : "stale", expected, actual };
}

function validateAnalysisReport(report: unknown, issues: ValidationIssue[]): report is ValidatedReport {
  const add = (code: string, field: string, message: string) => issues.push({ code, field, message });
  if (!object(report)) {
    add("invalid-report", "$", "Analysis report must be a JSON object.");
    return false;
  }
  if (report.apiVersion !== ANALYSIS_API_VERSION) add("unsupported-version", "apiVersion", `Expected ${ANALYSIS_API_VERSION}.`);
  if (report.analyzerVersion !== undefined && !nonEmpty(report.analyzerVersion)) add("invalid-analyzer-version", "analyzerVersion", "Analyzer version must be a non-empty string when supplied.");
  for (const field of ["unknown", "limitations"]) if (report[field] !== undefined && !array(report[field])) {
    add("invalid-evidence-array", field, `Expected ${field} to be an array.`);
  }
  if (!array(report.diagnostics)) add("invalid-diagnostics", "diagnostics", "Expected an array of analysis diagnostics.");
  else report.diagnostics.forEach((diagnostic, index) => {
    if (!object(diagnostic) || !nonEmpty(diagnostic.ruleId)) add("invalid-diagnostic", `diagnostics.${index}`, "Each diagnostic must be an object with a ruleId.");
  });
  if (!array(report.errors)) add("invalid-errors", "errors", "Expected an array of analysis errors.");
  else report.errors.forEach((error, index) => {
    if (!object(error) || !nonEmpty(error.message)) add("invalid-error", `errors.${index}`, "Each analysis error must be an object with a message.");
  });
  if (report.policy !== undefined) {
    if (!object(report.policy) || report.policy.apiVersion !== "monoatlas.analysis-policy/v1" || !array(report.policy.controls)) {
      add("invalid-policy-controls", "policy", "Policy evidence must use monoatlas.analysis-policy/v1 and contain a controls array.");
    }
    else report.policy.controls.forEach((control, index) => {
      const field = `policy.controls.${index}`;
      if (!object(control) || !nonEmpty(control.ruleId) || !object(control.scope) || !nonEmpty(control.scope.kind) ||
          !nonEmpty(control.scope.id) || typeof control.enabled !== "boolean" ||
          !(control.severity === null || typeof control.severity === "string" && ["info", "warning", "error"].includes(control.severity)) ||
          !array(control.exceptions) || control.exceptions.some((pattern) => !nonEmpty(pattern))) {
        add("invalid-policy-control", field, "Each policy control must identify its scope and rule and declare enabled, severity, and exception patterns.");
      }
    });
  }
  if (!object(report.configuration) || !nonEmpty(report.configuration.fingerprint)) {
    add("invalid-config-fingerprint", "configuration.fingerprint", "Expected a non-empty configuration fingerprint.");
  }
  if (object(report.repository) && nonEmpty(report.repository.fingerprint) && nonEmpty(fieldOf(report.configuration, "fingerprint")) &&
      report.repository.fingerprint !== fieldOf(report.configuration, "fingerprint")) {
    add("config-fingerprint-mismatch", "repository.fingerprint", "Repository and configuration fingerprints must match.");
  }
  if (report.repository !== undefined) {
    if (!object(report.repository)) add("invalid-repository", "repository", "Repository model must be an object.");
    else if (!array(report.repository.packages)) add("invalid-repository-packages", "repository.packages", "Repository packages must be an array.");
    else report.repository.packages.forEach((pkg, index) => {
      if (!object(pkg)) add("invalid-repository-package", `repository.packages.${index}`, "Each repository package must be an object.");
      else {
        if (pkg.policy !== undefined && !object(pkg.policy)) add("invalid-package-policy", `repository.packages.${index}.policy`, "Package policy must be an object.");
        const allowed = fieldOf(pkg.policy, "allowedDependencies");
        if (allowed !== undefined && allowed !== null && (!array(allowed) || allowed.some((name) => !nonEmpty(name)))) {
          add("invalid-allowed-dependencies", `repository.packages.${index}.policy.allowedDependencies`, "Allowed dependencies must be null or an array of non-empty package names.");
        }
      }
    });
  }
  if (report.execution !== undefined) {
    if (!object(report.execution) || !array(report.execution.records)) {
      add("invalid-execution", "execution.records", "Execution evidence must contain a records array.");
    } else report.execution.records.forEach((record, index) => {
      if (!object(record)) add("invalid-execution-record", `execution.records.${index}`, "Each execution record must be an object.");
      else {
        if (record.executor !== undefined && !object(record.executor)) add("invalid-execution-executor", `execution.records.${index}.executor`, "Execution executor evidence must be an object.");
        if (record.scope !== undefined && !object(record.scope)) add("invalid-execution-scope", `execution.records.${index}.scope`, "Execution scope evidence must be an object.");
        if (object(record.scope) && record.scope.paths !== undefined && (!array(record.scope.paths) || record.scope.paths.some((item) => !nonEmpty(item)))) {
          add("invalid-execution-paths", `execution.records.${index}.scope.paths`, "Execution scope paths must be an array of non-empty paths.");
        }
      }
    });
  }
  if (report.freshness !== undefined && (!object(report.freshness) ||
      typeof report.freshness.status !== "string" || !["current", "stale", "unknown"].includes(report.freshness.status) ||
      report.freshness.fingerprint !== null && !nonEmpty(report.freshness.fingerprint))) {
    add("invalid-freshness", "freshness", "Freshness must declare current, stale, or unknown and a string or null fingerprint.");
  }
  if (report.graph !== undefined) {
    const graph = report.graph;
    if (!object(graph)) add("invalid-graph", "graph", "Workspace graph must be an object.");
    else for (const field of ["nodes", "edges", "errors", "unknown"]) {
      if (!array(graph[field])) add("invalid-graph-field", `graph.${field}`, `Expected graph.${field} to be an array.`);
      else if (["nodes", "edges"].includes(field)) graph[field].forEach((entry, index) => {
        if (!object(entry)) add("invalid-graph-entry", `graph.${field}.${index}`, `Expected graph.${field}.${index} to be an object.`);
      });
    }
    if (object(graph) && graph.packageContractFacts !== undefined) {
      if (!object(graph.packageContractFacts)) add("invalid-package-contract-facts", "graph.packageContractFacts", "Package contract facts must be an object.");
      else for (const field of ["entries", "declarationEntries", "unknown", "errors"]) {
        if (!array(graph.packageContractFacts[field])) add("invalid-package-contract-field", `graph.packageContractFacts.${field}`, `Expected packageContractFacts.${field} to be an array.`);
        else if (["entries", "declarationEntries"].includes(field)) graph.packageContractFacts[field].forEach((entry, index) => {
          if (!object(entry)) add("invalid-package-contract-entry", `graph.packageContractFacts.${field}.${index}`, "Package contract entries must be objects.");
        });
      }
    }
  }
  return issues.length === 0;
}

function reviewGraphs(report: ValidatedReport) {
  const observed = object(report.graph) ? report.graph : null;
  const observedStatus = observed?.apiVersion === "monoatlas.workspace-graph/v1" && observed.adapterVersion === 1 ? "observed" : "unknown";
  const imports = observed
    ? { apiVersion: "monoatlas.review-import-graph/v1", status: graphStatus(observed, observedStatus), edges: observed.edges ?? [], unknown: observed.unknown ?? [], errors: observed.errors ?? [], provenance: "analysis.graph.edges" }
    : { apiVersion: "monoatlas.review-import-graph/v1", status: "unknown", edges: [], unknown: [], errors: [], provenance: null };

  const repository = object(report.repository) ? report.repository : null;
  const packages = Array.isArray(repository?.packages) ? repository.packages : [];
  const allowedDependencies = packages.map((pkg) => ({
    owner: pkg.owner ?? { kind: "package", packageId: pkg.id ?? null },
    packageId: pkg.id ?? null,
    packageName: pkg.name ?? null,
    allowedDependencies: Array.isArray(pkg.policy?.allowedDependencies) ? pkg.policy.allowedDependencies : null,
    status: Array.isArray(pkg.policy?.allowedDependencies) ? "declared"
      : Object.hasOwn(pkg.policy ?? {}, "allowedDependencies") ? "unrestricted" : "unknown",
    provenance: `repository.packages.${packageLabel(pkg.id ?? "?")}.policy.allowedDependencies`,
  }));

  const contractFacts = observed?.packageContractFacts ?? null;
  const api = contractFacts
    ? { apiVersion: "monoatlas.review-api-graph/v1", status: graphStatus(contractFacts, observedStatus),
      entries: contractFacts.entries ?? [], declarationEntries: contractFacts.declarationEntries ?? [],
      unknown: contractFacts.unknown ?? [], errors: contractFacts.errors ?? [], provenance: "analysis.graph.packageContractFacts" }
    : { apiVersion: "monoatlas.review-api-graph/v1", status: "unknown", entries: [], declarationEntries: [], unknown: [], errors: [], provenance: null };

  const portsSources = ([
    ["analysis.portsAndAdapters", report.portsAndAdapters],
    ["analysis.server.portsAndAdapters", fieldOf(report.server, "portsAndAdapters")],
    ["analysis.system.portsAndAdapters", fieldOf(report.system, "portsAndAdapters")],
  ] as const).filter(([, graph]) => object(graph));
  const portStatuses = portsSources.map(([, graph]) => graphStatus(graph));
  const ports = portsSources.length
    ? { apiVersion: "monoatlas.review-ports-graph/v1", status: ["error", "stale", "disabled", "excepted", "not-run", "unknown"].find((status) =>
        portStatuses.includes(status)) ?? (portStatuses.includes("observed") ? "observed" : "unknown"),
      sources: portsSources.map(([provenance, graph]) => ({ provenance, graph })) }
    : { apiVersion: "monoatlas.review-ports-graph/v1", status: "unknown", sources: [] };

  return {
    imports,
    allowedDependencies: { apiVersion: "monoatlas.review-allowed-dependencies/v1", status: packages.length ? "declared" : "unknown", declarations: allowedDependencies },
    ports,
    api,
  };
}

/** Validate and project an imported CLI analysis/v2 report without filesystem access. */
export function readAnalysisReviewReport(report: unknown, { expectedConfigFingerprint, expectedInputRevision }: ReviewOptions = {}): ReviewProjection {
  const original = report;
  if (typeof report === "string") {
    try { report = JSON.parse(report); }
    catch { report = null; }
  }
  const issues: ValidationIssue[] = typeof original === "string" && report === null
    ? [{ code: "invalid-json", field: "$", message: "Analysis report must contain valid JSON." }]
    : [];
  if (issues.length || !validateAnalysisReport(report, issues)) return {
    apiVersion: "monoatlas.analysis-review/v1", status: "error", validation: { status: "invalid", issues },
    report: original, source: { apiVersion: fieldOf(report, "apiVersion") ?? null, analyzerVersion: fieldOf(report, "analyzerVersion") ?? null,
      configFingerprint: fieldOf(fieldOf(report, "configuration"), "fingerprint") ?? null, inputFingerprint: fieldOf(fieldOf(report, "freshness"), "fingerprint") ?? null },
    original,
    freshness: { status: "unknown", configuration: compareFingerprint(null, expectedConfigFingerprint), input: compareFingerprint(null, expectedInputRevision) },
    graphs: null, analysis: null, execution: { status: "not-run" },
  };

  const configFingerprint = report.configuration?.fingerprint ?? null;
  const inputFingerprint = report.freshness?.fingerprint ?? null;
  const configuration = compareFingerprint(configFingerprint, expectedConfigFingerprint);
  const input = compareFingerprint(inputFingerprint, expectedInputRevision);
  const inherited = report.freshness?.status;
  const freshnessStatus = configuration.status === "stale" || input.status === "stale" || inherited === "stale" ? "stale"
    : configuration.status === "unknown" || input.status === "unknown" || inherited === undefined || !["current", "stale"].includes(inherited) ? "unknown" : "current";
  const graphs = reviewGraphs(report);
  return {
    apiVersion: "monoatlas.analysis-review/v1",
    status: report.status === "error" || (Array.isArray(report.errors) && report.errors.length) ? "error" : report.status ?? "unknown",
    validation: { status: "valid", issues: [] },
    report,
    original,
    source: { apiVersion: report.apiVersion, analyzerVersion: report.analyzerVersion ?? null,
      configFingerprint, inputFingerprint, freshness: inherited ?? "unknown" },
    freshness: { status: freshnessStatus, configuration, input },
    graphs,
    analysis: { status: report.status, errors: report.errors, diagnostics: report.diagnostics,
      execution: report.execution ?? null, coverage: report.coverage ?? null,
      unknown: report.unknown ?? [], limitations: report.limitations ?? [], freshness: report.freshness ?? null },
    execution: { status: "not-run" },
  };
}

function isDesign(value: DesignInput): value is RepositoryDesign {
  return isRepositoryDesign(value);
}

function unwrapDesign(value: DesignInput): RepositoryModelConfig | AuthoredRepositoryConfig {
  if (isDesign(value)) return readRepositoryDesign(value);
  return hasAuthoredArchitecture(value) ? readRepositoryConfiguration(value) : value;
}

function ownerIdentifier(owner: RepositoryOwner): string {
  return "applicationId" in owner ? owner.applicationId : "packageId" in owner ? owner.packageId : owner.kind;
}

function addApplicationOwners(result: Map<string, OwnerEntry>, authored: AuthoredRepositoryConfig, model: RepositoryModel) {
  for (const [id, app] of Object.entries(authored.applications)) {
    const resolved = model.applications.find((entry) => entry.id === id);
    const owner = resolved?.owner ?? null;
    result.set(`application:${id}`, { kind: "application", id, workspaceId: app.workspaceId, owner, value: app });
    const architecture: Partial<Pick<AuthoredClientArchitecture, "features"> & Pick<AuthoredServerArchitecture, "modules">> = app.architecture;
    const declarations = app.profile.id === "node-server" ? architecture.modules : architecture.features;
    if (declarations == null) throw new TypeError("Cannot convert undefined or null to object");
    for (const [unitId, detail] of Object.entries<unknown>(declarations)) {
      const unit = resolved?.units.find((entry) => entry.id === unitId);
      result.set(`business-unit:${id}:${unitId}`, { kind: "business-unit", id: `${id}/${unitId}`,
        workspaceId: app.workspaceId, owner: unit?.owner ?? null, value: { unitId, architecture: detail } });
    }
    for (const [role, directory] of Object.entries(app.architecture?.layers ?? {})) {
      result.set(`role:application:${id}:${role}`, { kind: "role", id: `${id}:${role}`, workspaceId: app.workspaceId,
        owner, value: directory });
    }
  }
 }

function addPackageOwners(result: Map<string, OwnerEntry>, authored: AuthoredRepositoryConfig, model: RepositoryModel) {
  for (const [id, pkg] of Object.entries(authored.packages)) {
    const resolved = model.packages.find((entry) => entry.id === id);
    result.set(`package:${id}`, { kind: "package", id, workspaceId: pkg.workspaceId, owner: resolved?.owner ?? null, value: pkg });
    for (const [role, directory] of Object.entries(pkg.architecture.decisions.layers)) {
      result.set(`role:package:${id}:${role}`, { kind: "role", id: `${id}:${role}`, workspaceId: pkg.workspaceId,
        owner: resolved?.owner ?? null, value: directory });
    }
  }
 }

function addUnmanagedOwners(result: Map<string, OwnerEntry>, config: RepositoryModelConfig | AuthoredRepositoryConfig) {
  for (const [id, entry] of Object.entries(config.unmanaged ?? {})) {
    result.set(`unmanaged:${id}`, { kind: "unmanaged", id, workspaceId: entry.workspaceId, owner: null, value: entry });
  }
 }

function addEnvironmentOwners(result: Map<string, OwnerEntry>, config: RepositoryModelConfig | AuthoredRepositoryConfig, model: RepositoryModel) {
  for (const [id, key] of Object.entries(config.system?.environment?.keys ?? {})) {
    const relatedApplications = [...new Set([...(key.browserExports ?? []), ...(key.browserUses ?? [])])]
      .map((applicationId) => model.applications.find((app) => app.id === applicationId)?.owner).filter((owner): owner is RepositoryOwner => Boolean(owner));
    const relatedWorkspaceIds = [...new Set(relatedApplications.map((owner) =>
      model.applications.find((app) => app.owner === owner)?.workspaceId).filter((id): id is string => Boolean(id)))];
    result.set(`system:environment:${id}`, { kind: "environment", id, workspaceId: null,
      owner: null, relatedOwners: relatedApplications, relatedWorkspaceIds, value: key });
  }
 }

function addSystemOwners(result: Map<string, OwnerEntry>, config: RepositoryModelConfig | AuthoredRepositoryConfig, model: RepositoryModel) {
  for (const [id, contract] of Object.entries(config.system?.contracts ?? {})) {
    const pkg = model.packages.find(({ id: packageId }) => packageId === contract.owner);
    result.set(`system:contract:${id}`, { kind: "contract", id, workspaceId: pkg?.workspaceId ?? null,
      owner: pkg?.owner ?? null, value: contract });
  }
  for (const [id, operation] of Object.entries(config.system?.operations ?? {})) {
    const app = model.applications.find(({ id: applicationId }) => applicationId === operation.owner);
    result.set(`system:operation:${id}`, { kind: "operation", id, workspaceId: app?.workspaceId ?? null,
      owner: app?.owner ?? null, value: operation });
  }
  for (const [id, consumer] of Object.entries(config.system?.consumers ?? {})) {
    const owner = consumer.ownerKind === "package"
      ? model.packages.find(({ id: packageId }) => packageId === consumer.owner)
      : model.applications.find(({ id: applicationId }) => applicationId === consumer.owner);
    result.set(`system:consumer:${id}`, { kind: "consumer", id, workspaceId: owner?.workspaceId ?? null,
      owner: owner?.owner ?? null, value: consumer });
  }
  for (const [id, artifact] of Object.entries(config.system?.artifacts ?? {})) {
    const resolved = artifact.owner.kind === "application"
      ? model.applications.find(({ id: appId }) => appId === artifact.owner.id)
      : model.packages.find(({ id: packageId }) => packageId === artifact.owner.id);
    result.set(`system:artifact:${id}`, { kind: "artifact", id, workspaceId: resolved?.workspaceId ?? null,
      owner: resolved?.owner ?? null, value: artifact });
  }
  addEnvironmentOwners(result, config, model);
  for (const [id, integration] of Object.entries(config.system?.authentication?.applications ?? {})) {
    const app = model.applications.find(({ id: appId }) => appId === id);
    result.set(`system:authentication-application:${id}`, { kind: "authentication", id, workspaceId: app?.workspaceId ?? null,
      owner: app?.owner ?? null, value: integration });
  }
  for (const [id, access] of Object.entries(config.system?.authentication?.routes ?? {})) {
    const operation = config.system?.operations?.[id];
    const app = model.applications.find(({ id: appId }) => appId === operation?.owner);
    result.set(`system:authentication-route:${id}`, { kind: "authentication-route", id, workspaceId: app?.workspaceId ?? null,
      owner: app?.owner ?? null, value: access });
  }
 }

function keyedOwners(config: RepositoryModelConfig | AuthoredRepositoryConfig, model: RepositoryModel) {
  const authored = authorRepositoryConfiguration(config);
  const result = new Map<string, OwnerEntry>();
  addApplicationOwners(result, authored, model);
  addPackageOwners(result, authored, model);
  addUnmanagedOwners(result, config);
  addSystemOwners(result, config, model);
  return result;
}

function observedConsumers(report: unknown, model: RepositoryModel, changedWorkspaceIds: Set<string>, expectedInputRevision?: string) {
  const imported = fieldOf(report, "apiVersion") === "monoatlas.analysis-review/v1" ? fieldOf(report, "report") : report;
  const projection = readAnalysisReviewReport(imported, {
    expectedConfigFingerprint: model.fingerprint,
    expectedInputRevision,
  });
  if (projection.validation.status !== "valid" || projection.freshness.configuration.status !== "current") {
    return { status: "unknown", edges: [] };
  }
  const graph = fieldOf(projection.report, "graph");
  if (!object(graph) || graph.status === "not-run" || !array(graph.edges)) return { status: "unknown", edges: [] };
  const edges = graph.edges.filter((edge): edge is Evidence => object(edge) && typeof edge.toWorkspaceId === "string" && changedWorkspaceIds.has(edge.toWorkspaceId))
    .map((edge: Evidence): Evidence => ({ ...edge, provenance: "analysis.graph.edges" }));
  const unresolved = edges.some((edge) => edge.status === "unknown" || edge.runtime === "unknown");
  const freshnessStatus = projection.freshness.status;
  const observedStatus = graph.apiVersion === "monoatlas.workspace-graph/v1" && graph.adapterVersion === 1 ? "observed" : "unknown";
  const status = freshnessStatus === "stale" ? "stale" : freshnessStatus === "unknown" || unresolved ? "unknown" : graphStatus(graph, observedStatus);
  return { status, edges };
}

function collectOwnerChanges(beforeOwners: Map<string, OwnerEntry>, afterOwners: Map<string, OwnerEntry>) {
  const changes: DesignChange[] = [];
  const affectedOwners = new Map<string, AffectedOwner>();
  for (const key of new Set([...beforeOwners.keys(), ...afterOwners.keys()])) {
    const previous = beforeOwners.get(key);
    const next = afterOwners.get(key);
    if (stable(previous?.value ?? null) === stable(next?.value ?? null)) continue;
    const entry = { id: key, before: previous?.value ?? null, after: next?.value ?? null,
      workspaceIds: [...new Set([previous?.workspaceId, next?.workspaceId,
        ...(previous?.relatedWorkspaceIds ?? []), ...(next?.relatedWorkspaceIds ?? [])].filter((id): id is string => Boolean(id)))], provenance: "repository-design.config" };
    changes.push(entry);
    for (const owner of [previous?.owner, next?.owner, ...(previous?.relatedOwners ?? []), ...(next?.relatedOwners ?? [])].filter((owner): owner is RepositoryOwner => Boolean(owner))) {
      const ownerId = owner.kind === "business-unit" ? `${owner.applicationId}/${owner.unitId}` : ownerIdentifier(owner);
      affectedOwners.set(stable(owner), { kind: owner.kind, id: ownerId,
        owner, before: previous?.owner ?? null, after: next?.owner ?? null });
    }
  }
  return { changes, affectedOwners };
}

function collectRepositoryChanges(before: RepositoryModelConfig | AuthoredRepositoryConfig,
  after: RepositoryModelConfig | AuthoredRepositoryConfig, beforeOwners: Map<string, OwnerEntry>, afterOwners: Map<string, OwnerEntry>,
  changes: DesignChange[], affectedOwners: Map<string, AffectedOwner>) {
  const workspacesChanged = stable(before.workspaces) !== stable(after.workspaces);
  const toolingChanged = stable(before.tooling) !== stable(after.tooling);
  const repositoryChanged = workspacesChanged || toolingChanged;
  if (repositoryChanged) {
    const workspaceIds = new Set<string>();
    if (workspacesChanged) for (const id of new Set([...Object.keys(before.workspaces), ...Object.keys(after.workspaces)])) {
      if (stable(before.workspaces[id] ?? null) !== stable(after.workspaces[id] ?? null)) workspaceIds.add(id);
    }
    if (toolingChanged) for (const id of new Set([...Object.keys(before.workspaces), ...Object.keys(after.workspaces)])) workspaceIds.add(id);
    changes.push({ id: "repository", before: { workspaces: before.workspaces, tooling: before.tooling },
      after: { workspaces: after.workspaces, tooling: after.tooling }, workspaceIds: [...workspaceIds], provenance: "repository-design.config" });
    affectedOwners.set("repository", { kind: "repository", id: "repository", before: null, after: null });
    for (const owner of afterOwners.values()) if (owner.owner) affectedOwners.set(stable(owner.owner), {
      kind: owner.owner.kind, id: ownerIdentifier(owner.owner),
      owner: owner.owner, before: beforeOwners.get(`${owner.kind}:${owner.id}`)?.owner ?? null, after: owner.owner,
    });
  }
}

/** Compare two validated repository designs using declared ownership and optional observed import graphs. */
export function compareRepositoryDesigns(beforeInput: DesignInput, afterInput: DesignInput, {
  beforeReport = null, afterReport = null, beforeInputRevision, afterInputRevision,
}: ComparisonOptions = {}): DesignComparison {
  const before = unwrapDesign(beforeInput);
  const after = unwrapDesign(afterInput);
  const beforeModel = resolveRepositoryModel(before);
  const afterModel = resolveRepositoryModel(after);
  const beforeOwners = keyedOwners(before, beforeModel);
  const afterOwners = keyedOwners(after, afterModel);
  const { changes, affectedOwners } = collectOwnerChanges(beforeOwners, afterOwners);
  collectRepositoryChanges(before, after, beforeOwners, afterOwners, changes, affectedOwners);
  const changedContracts = new Set(changes.filter(({ id }) => id.startsWith("system:contract:")).map(({ id }) => id.slice("system:contract:".length)));
  for (const change of changes.filter(({ id }) => id.startsWith("system:operation:"))) {
    for (const operation of [change.before, change.after]) {
      const id = fieldOf(fieldOf(operation, "contract"), "id");
      if (nonEmpty(id)) changedContracts.add(id);
    }
  }
  const declaredSystemImpact = <Side extends "before" | "after">(config: RepositoryModelConfig | AuthoredRepositoryConfig, side: Side, model: RepositoryModel): SystemImpact<Side> => {
    const system = config.system;
    if (!system || !changedContracts.size) return { side, status: system ? "declared" : "not-applicable", operations: [], consumers: [] };
    const operations = Object.entries(system.operations).filter(([, entry]) => changedContracts.has(entry.contract.id)).map(([id, entry]) => ({
      id, contractId: entry.contract.id, owner: model.applications.find(({ id: appId }) => appId === entry.owner)?.owner ?? null,
      provenance: `config.system.operations.${id}.contract.id`,
    }));
    const consumers = Object.entries(system.consumers).filter(([, entry]) => changedContracts.has(entry.contract)).map(([id, entry]) => ({
      id, contractId: entry.contract, owner: model.applications.find(({ id: appId }) => appId === entry.owner)?.owner ?? null,
      provenance: `config.system.consumers.${id}.contract`,
    }));
    return { side, status: "declared", operations, consumers };
  };
  const systemImpact = {
    before: declaredSystemImpact(before, "before", beforeModel),
    after: declaredSystemImpact(after, "after", afterModel),
  };
  for (const impacted of [...systemImpact.before.operations, ...systemImpact.before.consumers,
    ...systemImpact.after.operations, ...systemImpact.after.consumers]) if (impacted.owner) {
    affectedOwners.set(stable(impacted.owner), { kind: impacted.owner.kind,
      id: ownerIdentifier(impacted.owner),
      owner: impacted.owner, before: impacted.owner, after: impacted.owner });
  }
  const changedWorkspaceIds = new Set(changes.flatMap(({ workspaceIds }) => workspaceIds));
  const consumers = {
    before: observedConsumers(beforeReport, beforeModel, changedWorkspaceIds, beforeInputRevision),
    after: observedConsumers(afterReport, afterModel, changedWorkspaceIds, afterInputRevision),
  };
  const manualTasks: ManualTask[] = changes.length ? [...affectedOwners.values()].map((owner) => ({ owner, status: "planned" as const,
    reason: "Review implementation, tests, runtime behavior, and public consumers for this design change; design comparison does not inspect source files." })) : [];
  if (changes.length && (consumers.before.status === "unknown" || consumers.after.status === "unknown")) {
    manualTasks.push({ owner: { kind: "repository" }, status: "planned",
      reason: "Import graphs were not supplied for both revisions; identify affected source consumers before applying this design." });
  }
  return { apiVersion: "monoatlas.repository-design-comparison/v1", status: changes.length ? "changed" : "unchanged",
    beforeFingerprint: beforeModel.fingerprint, afterFingerprint: afterModel.fingerprint,
    changes, affectedOwners: [...affectedOwners.values()], consumers, systemImpact, manualTasks,
    execution: { status: "not-run" } };
}
