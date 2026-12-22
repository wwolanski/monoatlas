import type { Data, Identity, ProviderProtocolReply, ProviderRequest } from "#src/features/analysis/domain/provider-protocol.types.js";
export const version = "monoatlas.provider/v1";
export const providers = ["tools", "clients", "servers", "system", "testing-static", "typecheck-project"] as const;

function record(value: unknown): value is Data {
  return typeof value === "object" && value !== null && Object.prototype.toString.call(value) === "[object Object]";
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function identity({ runId, workId, attempt, inputDigest, id }: Omit<Identity, "version">): Identity {
  return { version, runId, workId, attempt, inputDigest, id };
}

export function isProviderRequest(value: unknown): value is ProviderRequest {
  return record(value) && value.type === "run" && value.version === version && Object.keys(value).length === 9 &&
    providers.some(id => value.id === id) && text(value.runId) && text(value.workId) &&
    positive(value.attempt) && text(value.inputDigest) && positive(value.workerMemoryMb) &&
    record(value.context);
}

export function isProviderReply(value: unknown, request: ProviderRequest): value is ProviderProtocolReply {
  if (!record(value) || value.type !== "result" || Object.keys(value).length !== 10 ||
      !Object.entries(identity(request)).every(([key, expected]) => value[key] === expected)) return false;
  const metrics = value.performance;
  if (!record(metrics) || Object.keys(metrics).length !== 5 || metrics.name !== request.id ||
      !["cpuUserMicros", "cpuSystemMicros", "maxRssKiB", "durationMs"].every(key => {
        const n = metrics[key];
        return typeof n === "number" && Number.isFinite(n) && n >= 0;
      })) return false;
  return value.ok === true
    ? record(value.output) && !Object.hasOwn(value, "error")
    : value.ok === false && !Object.hasOwn(value, "output") &&
      record(value.error) && Object.keys(value.error).length === 2 && text(value.error.code) && text(value.error.message);
}

function records(value: unknown): value is Data[] {
  return Array.isArray(value) && value.every(record);
}

function execution(value: unknown): value is Data {
  return record(value) && record(value.executor) && text(value.executor.provider) && text(value.status) &&
    (value.ruleApplicationId === undefined || text(value.ruleApplicationId)) &&
    record(value.scope) && text(value.scope.kind) && text(value.scope.coverage) &&
    Array.isArray(value.scope.paths) && value.scope.paths.every(text);
}

function styleEvidence(value: unknown): boolean {
  return record(value) && text(value.applicationId) && text(value.ruleId) && text(value.owner) &&
    Array.isArray(value.paths) && value.paths.every(text) && styleCoverage(value);
}

function styleCoverage(value: Data): boolean {
  return (value.coverage === "observed" || value.coverage === "unknown") &&
    Array.isArray(value.unknown) && value.unknown.every(text);
}

function styleObservation(value: unknown): boolean {
  return record(value) && text(value.kind) && ["stylesheet-importers", "contract-candidate", "repeated-declaration"].includes(value.kind) &&
    styleCoverage(value) && (value.importers === undefined || Array.isArray(value.importers) && value.importers.every(text));
}

function projectReply(context: Data, output: Data) {
  const job = context.job;
  if (!record(job) || !text(job.projectId) || output.projectId !== job.projectId ||
      !records(output.errors) || !records(output.diagnostics)) return false;
  if (output.coldFallback === true) {
    return !context.cold && !Object.hasOwn(output, "record") && !output.diagnostics.length && !output.errors.length;
  }
  const entry = output.record;
  if (!execution(entry) || !record(entry.executor) || entry.executor.provider !== "typescript" ||
      entry.executor.project !== job.projectId || !record(entry.scope) || entry.scope.kind !== "projects" ||
      !Array.isArray(entry.scope.projects) || entry.scope.projects.length !== 1 || entry.scope.projects[0] !== job.projectId) return false;
  const owner = entry.owner;
  return record(owner) && record(job.owner) &&
    Object.entries(job.owner).every(([key, value]) => owner[key] === value) &&
    output.errors.every(error => error.project === job.projectId) &&
    output.diagnostics.every(diagnostic => diagnostic.ruleId === "TYPECHECK-001");
}

function selectedOwners(context: Data) {
  const scope = context.analysisScope;
  const selected = record(scope) && !scope.full && Array.isArray(scope.selectedWorkspaceIds)
    ? new Set(scope.selectedWorkspaceIds) : undefined;
  const batch = Array.isArray(context.ownerWorkspaceIds) ? new Set(context.ownerWorkspaceIds) : undefined;
  const includes = (workspaceId: unknown) =>
    (!selected || selected.has(workspaceId)) && (!batch || batch.has(workspaceId));
  const config = record(context.config) ? context.config : {};
  const model = record(config.model) ? config.model : config;
  const workspace = (item: Data) => item.workspaceId ?? (record(item.owner) ? item.owner.workspaceId : undefined);
  const applications = records(model.applications) ? model.applications.filter(app => includes(workspace(app))) : [];
  const packages = records(model.packages) ? model.packages.filter(pkg => includes(workspace(pkg))) : [];
  function matches(entry: Data) {
    const owner = entry.owner;
    if (!record(owner)) return owner === undefined;
    if (owner.workspaceId !== undefined && !includes(owner.workspaceId)) return false;
    const sameWorkspace = (entry: Data) => owner.workspaceId === undefined || workspace(entry) === owner.workspaceId;
    if (owner.applicationId !== undefined && !applications.some(app => app.id === owner.applicationId && sameWorkspace(app))) return false;
    return owner.packageId === undefined || packages.some(pkg => pkg.id === owner.packageId && sameWorkspace(pkg));
  }
  return { matches, applications };
}

/** Check the provider's contribution shape and declared membership before merging it. */
export function isProviderOutput(id: string, context: unknown, output: unknown): boolean {
  if (!record(context) || !record(output) || !records(output.diagnostics)) return false;
  if (id === "typecheck-project") return projectReply(context, output);
  if (id === "testing-static") {
    return records(output.records) && output.records.every(execution) &&
      Array.isArray(output.unknown) && record(output.capabilities);
  }
  if (!records(output.errors) || !records(output.execution) || !output.execution.every(execution)) return false;
  if (output.styles !== undefined && (!records(output.styles) || !output.styles.every(styleObservation))) return false;
  if (output.styleEvidence !== undefined && (!records(output.styleEvidence) || !output.styleEvidence.every(styleEvidence))) return false;
  if (id === "system") {
    return output.apiVersion === "monoatlas.system-analysis/v1" && text(output.status) &&
      Array.isArray(output.unknown) && Array.isArray(output.limitations) &&
      Array.isArray(output.ruleApplications) && Array.isArray(output.observedPaths) && output.observedPaths.every(text);
  }
  const { matches, applications } = selectedOwners(context);
  if (!output.execution.every(row => row.status === "not-selected" || matches(row)) || !output.errors.every(matches) || !output.diagnostics.every(matches)) return false;
  if (id === "clients") return true;
  if (id === "tools") {
    return Array.isArray(output.limitations) && record(output.performance) && Array.isArray(output.performance.stages) &&
      (output.projects === null || (record(output.projects) && Array.isArray(output.projects.nodes) && Array.isArray(output.projects.edges)));
  }
  if (id !== "servers" || !record(output.server) || !records(output.server.applications) ||
      !record(output.server.portsAndAdapters) || !Array.isArray(output.unknown) || !Array.isArray(output.limitations)) return false;
  const expected = new Set(applications.filter(app => record(app.profile) && app.profile.id === "node-server").map(app => app.id));
  return output.server.applications.every(app => matches(app) && text(app.id) && record(app.owner) &&
    app.owner.applicationId === app.id && expected.delete(app.id) &&
    text(app.status) && Array.isArray(app.findings) && Array.isArray(app.unknown)) && expected.size === 0;
}
