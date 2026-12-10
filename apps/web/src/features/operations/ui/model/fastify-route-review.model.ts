import type { BrowserFastifyRouteInspection } from "@repoatlas/cli/operations";

type RouteRow = BrowserFastifyRouteInspection["routes"][number];
type RoutePolicy = NonNullable<RouteRow["proposal"]>;

export function responseSummary(responses: RoutePolicy["success"]): string {
  return responses.length ? responses.map(({ status, contentType }) => `${status} ${contentType ?? "(no content)"}`).join(", ") : "none";
}

export function ownerSummary(owner: RouteRow["observed"][number]["owner"] | null | undefined): string {
  if (!owner) return "owner unresolved";
  if (owner.kind === "business-unit") return `unit ${owner.unitId}`;
  if (owner.kind === "application") return `application ${owner.applicationId}`;
  if (owner.kind === "package") return `package ${owner.packageId}`;
  if (owner.kind === "technical") return `technical ${owner.technicalId}`;
  return "repository";
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isResponse(value: unknown): value is RoutePolicy["success"][number] {
  return record(value) && typeof value.status === "number" && (typeof value.contentType === "string" || value.contentType === null);
}

function isPolicy(value: unknown): value is RoutePolicy | null {
  if (value === null) return true;
  return record(value) && typeof value.file === "string" && ["business", "technical"].includes(String(value.kind))
    && typeof value.method === "string" && typeof value.url === "string" && typeof value.body === "boolean" && typeof value.query === "boolean"
    && Array.isArray(value.success) && value.success.every(isResponse) && Array.isArray(value.errors) && value.errors.every(isResponse);
}

function isObservation(value: unknown): boolean {
  if (!record(value) || typeof value.file !== "string" || typeof value.path !== "string" || typeof value.line !== "number"
      || typeof value.column !== "number" || typeof value.method !== "string" || typeof value.url !== "string"
      || typeof value.reachable !== "boolean" || typeof value.synthetic !== "boolean" || !record(value.owner) || !record(value.schema)) return false;
  const { schema } = value;
  return ["body", "params", "query"].every((key) => ["bound", "missing", "unknown"].includes(String(schema[key])))
    && record(schema.response) && ["bound", "missing", "unknown"].includes(String(schema.response.state))
    && Array.isArray(schema.response.responses) && schema.response.responses.every(isResponse)
    && Array.isArray(schema.response.unsupported) && schema.response.unsupported.every((item) => typeof item === "string");
}

function isRoute(value: unknown): value is RouteRow {
  return record(value) && typeof value.method === "string" && typeof value.url === "string"
    && ["unchanged", "new", "changed", "unobserved", "unknown"].includes(String(value.status))
    && [null, "manual", "openapi"].includes(value.source as string | null)
    && isPolicy(value.declaration) && isPolicy(value.proposal) && typeof value.weakens === "boolean"
    && Array.isArray(value.observed) && value.observed.every(isObservation)
    && Array.isArray(value.issues) && value.issues.every((item) => typeof item === "string");
}

function isRouteInspection(value: unknown): value is BrowserFastifyRouteInspection {
  return record(value) && value.apiVersion === "repoatlas.fastify-route-inspection/v1" && typeof value.applicationId === "string"
    && typeof value.fingerprint === "string" && /^sha256:[a-f0-9]{64}$/.test(value.fingerprint)
    && Array.isArray(value.routes) && value.routes.every(isRoute)
    && Array.isArray(value.coveragePaths) && value.coveragePaths.every((item) => typeof item === "string")
    && Array.isArray(value.inputs) && value.inputs.every((item) => record(item) && typeof item.path === "string" && typeof item.fingerprint === "string")
    && Array.isArray(value.unknown) && value.unknown.every((item) => record(item) && typeof item.reason === "string")
    && Array.isArray(value.errors) && value.errors.every((item) => record(item) && typeof item.message === "string");
}

export function readFastifyRouteReview(source: string): BrowserFastifyRouteInspection | null {
  try {
    const value: unknown = JSON.parse(source);
    return isRouteInspection(value) ? value : null;
  } catch {
    return null;
  }
}
