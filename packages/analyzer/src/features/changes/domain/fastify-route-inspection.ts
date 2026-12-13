import {
  type FastifyArchitectureConfig, isEmptyResponseSchema, pathParameterKind,
  type ResolvedRepositoryApplication, resolveServerLocation, type ServerArchitectureConfig,
  serverPathInside,
} from "#src/features/architecture/index.js";
import { canonicalJson } from "#src/features/architecture/primitives.js";
import type {
  FastifyRouteInspectionRow, FastifyRouteObservation, FastifyRoutePolicy, FastifySchemaBinding,
} from "#src/features/changes/domain/http-public-contract.js";

type Response = FastifyRoutePolicy["success"][number];
type RouteKey = Pick<FastifyRouteObservation, "method" | "url">;
type Route = Omit<FastifyRouteObservation, "file" | "kind" | "schema" | "synthetic"> & { schema?: Record<string, unknown>; synthetic?: boolean };
export type FastifyApp = ResolvedRepositoryApplication & { architecture: ServerArchitectureConfig & { fastify: FastifyArchitectureConfig & {
  openapiEvidence?: { limitations: (RouteKey & { reason: string })[]; fingerprint: string };
} } };

const methods = new Set(["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS", "PATCH", "TRACE", "ALL"]);
const mediaType = /^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/;
const routeId = ({ method, url }: RouteKey) => JSON.stringify([method, url]);
const uniqueResponses = (responses: Response[]) => [...new Map(responses.map((response) =>
  [`${response.status}:${response.contentType}`, response])).values()];
const orderResponses = (a: Response, b: Response) => a.status - b.status || (a.contentType ?? "").localeCompare(b.contentType ?? "");
const normalizedType = (type: string | null) => type === null ? null : type.split(";", 1)[0].trim().toLowerCase();
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const binding = (value: unknown): FastifySchemaBinding => value === null ? "missing" : record(value) && value.unknown !== true ? "bound" : "unknown";
const same = (left: unknown, right: unknown) => canonicalJson(left) === canonicalJson(right);

function inspectResponseSchema(value: unknown) {
  const state = binding(value);
  const responses: Response[] = [];
  const unsupported: string[] = [];
  if (state !== "bound" || !record(value)) return { state, responses, unsupported };
  for (const [status, response] of Object.entries(value)) {
    if (!/^[2-5]\d\d$/.test(status) || !record(response) || binding(response) !== "bound") {
      unsupported.push(`Response ${status} needs an explicit policy review.`);
      continue;
    }
    if (isEmptyResponseSchema(response)) {
      responses.push({ status: Number(status), contentType: null });
      continue;
    }
    if (status === "204" || status === "304") {
      unsupported.push(`Response ${status} declares a schema for a status without a message body.`);
      continue;
    }
    if (!Object.hasOwn(response, "content")) {
      responses.push({ status: Number(status), contentType: "application/json" });
      continue;
    }
    const entries = record(response.content) && Object.entries(response.content);
    if (!entries || entries.length === 0) {
      unsupported.push(`Response ${status} has an unresolved or empty media-type map.`);
      continue;
    }
    for (const [type, branch] of entries) {
      const contentType = normalizedType(type)!;
      if (record(branch) && (contentType === "*/*" || mediaType.test(contentType)) &&
          (typeof branch?.schema === "boolean" || binding(branch?.schema) === "bound")) {
        responses.push({ status: Number(status), contentType });
      } else {
        unsupported.push(`Response ${status} has a media type or schema outside the supported proposal format.`);
      }
    }
  }
  const unique = uniqueResponses(responses).sort(orderResponses);
  return { state, responses: unique, unsupported };
}

function equivalentRoute(actual: FastifyRoutePolicy, expected: FastifyRoutePolicy) {
  const normalize = (route: FastifyRoutePolicy) => ({
    ...route,
    success: route.success.map((response) => ({ ...response, contentType: normalizedType(response.contentType) })).sort(orderResponses),
    errors: route.errors.map((response) => ({ ...response, contentType: normalizedType(response.contentType) })).sort(orderResponses),
  });
  return same(normalize(actual), normalize(expected));
}

function observeRoute(app: FastifyApp, route: Route, eligibleFiles: ReadonlySet<string>): FastifyRouteObservation {
  const { path, line, column, method, url, owner, reachable, synthetic = false } = route;
  const file = app.root === "." ? path : path.slice(app.root.length + 1);
  const { role, unit } = resolveServerLocation(app, path);
  const kind = !eligibleFiles.has(path) ? null : role === "presentation" && unit ? "business" :
    ["app-assembly", "app-plugins"].includes(role ?? "") ? "technical" : null;
  const response = inspectResponseSchema(route.schema?.response);
  return { file, path, line, column, method, url, owner, reachable, synthetic, kind, schema: {
    body: binding(route.schema?.body), params: binding(route.schema?.params), query: binding(route.schema?.querystring), response,
  } };
}

function describeDifference(expected: FastifyRoutePolicy, observed: FastifyRouteObservation, issues: string[]) {
  if (observed.file !== expected.file) issues.push("The observed route is registered in another source file.");
  if (observed.kind !== expected.kind) issues.push("The observed source role differs from the declared route kind.");
  for (const key of ["body", "query"] as const) {
    if (expected[key] && observed.schema[key] === "missing") issues.push(`The declared ${key} schema is missing.`);
  }
  if (pathParameterKind(expected.url) === "dynamic" && observed.schema.params === "missing") {
    issues.push("The declared dynamic path has no params schema.");
  }
}

function classifyRoute(declaration: FastifyRoutePolicy | null, observed: FastifyRouteObservation[], source: FastifyRouteInspectionRow["source"], limitations: string[]): Pick<FastifyRouteInspectionRow, "status" | "proposal" | "issues"> & { weakens?: boolean } {
  const issues = [...limitations];
  if (!observed.length) {
    return { status: "unobserved", proposal: null, issues: [...issues, "No matching route observation is available."] };
  }
  const reachable = observed.filter((route) => route.reachable);
  const explicit = reachable.filter((route) => !route.synthetic);
  const matched = explicit.length ? explicit : declaration ? reachable : [];
  if (matched.length !== 1) {
    return { status: "unknown", proposal: null, issues: [...issues,
      matched.length ? "Multiple reachable registrations match this route." : "A reachable explicit registration was not established."] };
  }
  const route = matched[0];
  const { schema } = route;
  if (declaration) describeDifference(declaration, route, issues);
  if (route.synthetic && declaration && !declaration.body && !declaration.query &&
      !declaration.success.length && !declaration.errors.length && !issues.length) {
    return { status: "unchanged", proposal: null, issues };
  }
  const unsupported = !route.kind || !methods.has(route.method) || pathParameterKind(route.url) === "unknown";
  if (unsupported) issues.push("The observed route location, method or path is outside the supported proposal format.");
  const unresolvedSchema = [schema.body, schema.params, schema.query, schema.response.state].includes("unknown");
  if (unresolvedSchema) issues.push("At least one schema binding is unresolved.");
  issues.push(...schema.response.unsupported);
  if (unsupported || unresolvedSchema || schema.response.unsupported.length) {
    return { status: "unknown", proposal: null, issues };
  }
  const declaredResponses = declaration ? [...declaration.success, ...declaration.errors] : [];
  const responses = uniqueResponses(schema.response.responses.flatMap((response) => {
    if (response.contentType !== "*/*") return [response];
    const declaredTypes = declaredResponses.filter(({ status, contentType }) => status === response.status && contentType !== null);
    return declaredTypes.length ? declaredTypes.map(({ contentType }) => ({ ...response, contentType: normalizedType(contentType) })) : [response];
  })).sort(orderResponses);
  const proposal = { file: route.file, kind: route.kind, method: route.method as FastifyRoutePolicy["method"], url: route.url,
    body: schema.body === "bound", query: schema.query === "bound",
    success: responses.filter(({ status }) => status < 400), errors: responses.filter(({ status }) => status >= 400) };
  let weakens = false;
  if (declaration) {
    weakens = declaration.body && !proposal.body || declaration.query && !proposal.query;
    for (const response of declaredResponses) {
      if (!responses.some(({ status, contentType }) =>
        status === response.status && contentType === normalizedType(response.contentType))) {
        weakens = true;
        issues.push(`No observed schema for declared response ${response.status} ${response.contentType}.`);
      }
    }
  }
  if (limitations.length) return { status: "unknown", proposal: null, issues };
  if (declaration && equivalentRoute(proposal, declaration)) return { status: "unchanged", proposal: null, issues };
  if (schema.response.state === "missing" && !declaration) issues.push("No response schema was observed; the proposal declares no response-schema requirements.");
  return { status: declaration ? "changed" : "new", proposal: source === "openapi" || route.synthetic ? null : proposal, weakens, issues };
}

/** Produce reviewable candidate policies from bounded observations, never a new policy by inference alone. */
export function compareFastifyRoutes(app: FastifyApp, facts: { routes: readonly Route[] }, eligibleFiles: ReadonlySet<string>): FastifyRouteInspectionRow[] {
  const contract = app.architecture.fastify;
  const declarations = new Map((contract.routes ?? []).map((route) => [routeId(route), route]));
  const openapi = new Set((contract.openapi?.operations ?? []).map(routeId));
  const grouped = new Map<string, FastifyRouteObservation[]>();
  for (const route of facts.routes) {
    if (!serverPathInside(app.root, route.path)) continue;
    const id = routeId(route);
    if (route.synthetic && !declarations.has(id)) continue;
    if (!grouped.has(id)) grouped.set(id, []);
    grouped.get(id)!.push(observeRoute(app, route, eligibleFiles));
  }
  const limitations = contract.openapiEvidence?.limitations ?? [];
  return [...new Set([...declarations.keys(), ...grouped.keys()])].sort().map((id) => {
    const [method, url] = JSON.parse(id) as [string, string];
    const declaration = declarations.get(id) ?? null;
    const observed = grouped.get(id) ?? [];
    const source = openapi.has(id) ? "openapi" : declaration ? "manual" : null;
    const reasons = limitations.filter((entry) => routeId(entry) === id).map((entry) => entry.reason);
    return { method, url, declaration, observed, source, weakens: false, ...classifyRoute(declaration, observed, source, reasons) };
  });
}
