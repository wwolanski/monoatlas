import type { Filters, JsonRecord } from "@explorer/features/architecture-explorer/ui/model/repository-review.types.js";

export const emptyFilters: Filters = { owner: "", runtime: false, typeOnly: false, query: "", provenance: "" };
export const isRecord = (value: unknown): value is JsonRecord => value !== null && typeof value === "object" && !Array.isArray(value);
export const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
export const text = (value: unknown): string => typeof value === "string" || typeof value === "number" ? String(value) : "";
export const pretty = (value: unknown): string => JSON.stringify(value, null, 2);

function ownerLabel(value: unknown): string {
  if (typeof value === "string") return value;
  if (!isRecord(value)) return "";
  const kind = text(value.kind);
  if (kind === "repository") return "repository";
  const applicationId = text(value.applicationId);
  const unitId = text(value.unitId);
  const packageId = text(value.packageId);
  if (kind === "business-unit" && applicationId && unitId) return `business-unit:${applicationId}/${unitId}`;
  const identifier = unitId || applicationId || packageId;
  return identifier ? `${kind}:${identifier}` : kind;
}

export function edgeOwner(edge: unknown, model?: unknown): string {
  if (!isRecord(edge)) return "";
  const direct = edge.owner ?? edge.repositoryOwner ?? edge.fromOwner ?? edge.sourceOwner;
  if (direct !== undefined) return ownerLabel(direct);
  const from = edge.from ?? edge.source;
  if (isRecord(from)) return ownerLabel(from.owner ?? from.repositoryOwner);
  const path = text(edge.path ?? edge.file ?? edge.fromPath ?? edge.sourcePath);
  if (path && isRecord(model)) {
    const applications = list(model.applications).filter(isRecord);
    const units = applications.flatMap((application) => list(application.units).filter(isRecord));
    const candidates = units.filter((unit) => {
      const unitPath = text(unit.path);
      return unitPath && (path === unitPath || path.startsWith(`${unitPath}/`));
    }).sort((left, right) => text(right.path).length - text(left.path).length);
    if (candidates[0]?.owner) return ownerLabel(candidates[0].owner);
    const packages = list(model.packages).filter(isRecord).filter((pkg) => {
      const packageRoot = text(pkg.root);
      return packageRoot && (path === packageRoot || path.startsWith(`${packageRoot}/`));
    }).sort((left, right) => text(right.root).length - text(left.root).length);
    if (packages[0]?.owner) return ownerLabel(packages[0].owner);
    for (const application of applications) {
      const root = text(application.root);
      if (root && (path === root || path.startsWith(`${root}/`)) && application.owner) return ownerLabel(application.owner);
    }
  }
  const workspaceId = text(edge.fromWorkspaceId ?? edge.workspaceId);
  if (workspaceId) return `workspace:${workspaceId}`;
  return ownerLabel(edge.packageId);
}

function edgeKind(edge: unknown): string {
  if (!isRecord(edge)) return "";
  return text(edge.kind ?? edge.sourceKind ?? edge.dependencyKind);
}

export function matchesFilters(edge: unknown, filters: Filters, owner = edgeOwner(edge)): boolean {
  if (!isRecord(edge)) return !filters.owner && !filters.runtime && !filters.typeOnly && !filters.query && !filters.provenance;
  const serialized = pretty(edge).toLowerCase();
  const kind = edgeKind(edge);
  const runtimeKind = text(edge.runtime);
  const runtime = ["value", "runtime", "runtime-import", "import"].includes(kind) || edge.runtime === true || runtimeKind === "value" || edge.typeOnly === false;
  const typeOnly = ["type", "type-only", "types"].includes(kind) || edge.typeOnly === true || runtimeKind === "erased";
  const provenance = text(edge.provenance);
  return (!filters.owner || owner === filters.owner) && (!filters.runtime || runtime) && (!filters.typeOnly || typeOnly) &&
    (!filters.query || serialized.includes(filters.query.toLowerCase())) && (!filters.provenance || provenance === filters.provenance);
}

export function matchesFinding(value: unknown, query: string): boolean {
  return !query || pretty(value).toLowerCase().includes(query.trim().toLowerCase());
}

const planStatuses = new Set(["blocked", "requires-work", "manual", "reviewable"]);

export function validateChangePlan(value: unknown): { valid: boolean; reason: string; plan: JsonRecord | null } {
  if (!isRecord(value) || value.apiVersion !== "monoatlas.change-plan/v3") return { valid: false, reason: "Expected monoatlas.change-plan/v3.", plan: null };
  const fingerprints = isRecord(value.fingerprints) ? value.fingerprints : null;
  const scope = isRecord(value.scope) ? value.scope : null;
  const change = isRecord(value.change) ? value.change : null;
  const impact = isRecord(value.impact) ? value.impact : null;
  const valid = typeof value.id === "string" && value.id.length > 0 && typeof value.root === "string" &&
    value.executable === false && typeof value.status === "string" && planStatuses.has(value.status) &&
    typeof change?.kind === "string" && typeof scope?.path === "string" && Array.isArray(value.operations) &&
    Array.isArray(value.tasks) && Array.isArray(value.blockers) && Array.isArray(value.preconditions) &&
    typeof fingerprints?.configuration === "string" && typeof fingerprints.catalog === "string" &&
    typeof fingerprints.files === "string" && isRecord(impact) && impact.analysis === "not-run";
  if (!valid) return { valid: false, reason: "The document does not match the change-plan/v3 review envelope.", plan: null };
  return { valid: true, reason: "Recognized change-plan/v3. Verify its current fingerprints with matlas validate-plan in the source repository.", plan: value };
}

export function downloadJson(filename: string, source: string): void {
  const url = URL.createObjectURL(new Blob([source], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
