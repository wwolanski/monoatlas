import type { ConfigureFastifyRoutesChangeRequest } from "#src/features/architecture/index.js";
import {
  assertChangeFields, createMonorepoPlanContext, finishMonorepoPlan,
} from "#src/features/changes/application/monorepo-plan.js";
import type {
  ChangeInput, PlanningServices, ServerDraft,
} from "#src/features/changes/application/planning-services.types.js";
import type { MonorepoPlan } from "#src/features/changes/domain/change-plan.types.js";
import type { FastifyRoutePolicy } from "#src/features/changes/domain/http-public-contract.types.js";

interface RouteSummary {
  method: string; url: string; status: string; weakens: boolean; allowWeakening?: boolean;
  proposal: FastifyRoutePolicy; issues: readonly string[];
}

const applicationIdPattern = /^[a-z][a-z0-9-]*$/;
const httpMethodPattern = /^[A-Z]+$/;
const fingerprintPattern = /^sha256:[a-f0-9]{64}$/;
const ownRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

function validateRequest(input: ChangeInput<ConfigureFastifyRoutesChangeRequest>) {
  if (!ownRecord(input) || !ownRecord(input.change)) throw new TypeError("A configure-fastify-routes change request is required.");
  const change = input.change;
  assertChangeFields(change, ["kind", "scope", "routes", "expectedFingerprint"]);
  if (change.kind !== "configure-fastify-routes") throw new TypeError("configure-fastify-routes is the only supported route contract change.");
  assertChangeFields(change.scope, ["kind", "applicationId"]);
  if (change.scope.kind !== "application" || typeof change.scope.applicationId !== "string" ||
      !applicationIdPattern.test(change.scope.applicationId)) {
    throw new TypeError('scope must be { kind: "application", applicationId: "<normalized application id>" }.');
  }
  if (!Array.isArray(change.routes) || change.routes.length === 0 || change.routes.some((route) =>
    !ownRecord(route) || Object.keys(route).some((key) => !["method", "url", "allowWeakening"].includes(key)) ||
    typeof route.method !== "string" || !httpMethodPattern.test(route.method) ||
    typeof route.url !== "string" || !route.url.startsWith("/") || route.url.includes("\n") || route.url.includes("\r") ||
    Object.hasOwn(route, "allowWeakening") && route.allowWeakening !== true)) {
    throw new TypeError("routes must be a non-empty list of { method: uppercase HTTP method, url: absolute route path, allowWeakening?: true } selections.");
  }
  const keys = change.routes.map(({ method, url }) => `${method}\0${url}`);
  if (new Set(keys).size !== keys.length) throw new TypeError("routes must not select the same method and URL more than once.");
  if (!fingerprintPattern.test(change.expectedFingerprint)) throw new TypeError("expectedFingerprint must be a SHA-256 fingerprint from the current route inspection.");
  return change;
}

function routeKey(route: { method: string; url: string }) {
  return `${String(route?.method ?? "").toUpperCase()}\0${route?.url ?? ""}`;
}

function applyProposal(routes: FastifyRoutePolicy[], proposal: FastifyRoutePolicy, openApiRoutes: Set<string>) {
  const key = routeKey(proposal);
  const index = routes.findIndex((route) => routeKey(route) === key);
  if (index < 0) {
    const firstImported = routes.findIndex((route) => openApiRoutes.has(routeKey(route)));
    routes.splice(firstImported < 0 ? routes.length : firstImported, 0, structuredClone(proposal));
  }
  else routes[index] = structuredClone(proposal);
}

/** Propose reviewed route-contract additions or updates from exact analyzer observations. */
export function planFastifyRoutes(input: ChangeInput<ConfigureFastifyRoutesChangeRequest>, operations: PlanningServices): MonorepoPlan<{ routes: RouteSummary[] }> {
  const change = validateRequest(input);
  const context = createMonorepoPlanContext({ root: input.root, change }, operations);
  const application = context.config.model.applications.find((entry) => entry.id === change.scope.applicationId);
  const scope = { kind: "application", application: change.scope.applicationId, module: "http", path: application?.root ?? "" };
  if (!application) {
    context.block("application-unknown", `applications.${change.scope.applicationId}`,
      "Choose an application declared in the explicit repository configuration.");
    return finishMonorepoPlan(context, {
      change, scope,
      summary: { kind: change.kind, application: change.scope.applicationId, routes: [], expectedFingerprint: change.expectedFingerprint },
    });
  }
  if (application.profile?.id !== "node-server" || (application.architecture as ServerDraft)?.fastify?.version !== 1 ||
      !Array.isArray((application.architecture as ServerDraft).fastify!.routes)) {
    context.block("fastify-contract-unavailable", application.root,
      "The selected application must have a complete Fastify route declaration before routes can be configured.");
    return finishMonorepoPlan(context, {
      change, scope,
      summary: { kind: change.kind, application: application.id, routes: [], expectedFingerprint: change.expectedFingerprint },
    });
  }

  const inspected = operations.inspectFastifyRoutes({ root: context.root, applicationId: application.id });
  if (inspected.apiVersion !== "monoatlas.fastify-route-inspection/v1" || inspected.applicationId !== application.id) {
    context.block("route-inspection-invalid", application.root, "Fastify route inspection returned an unsupported or mismatched result.");
  }
  if (inspected.fingerprint !== change.expectedFingerprint) {
    context.block("route-observation-changed", application.root,
      "Fastify route observations changed after review. Inspect routes again and recompute the plan.");
  }
  if ((inspected.errors ?? []).length) {
    context.block("route-observation-failed", application.root,
      "Fastify route inspection reported read or parse errors. Resolve them before planning configuration changes.");
  }
  for (const input of inspected.inputs ?? []) {
    if (!input || typeof input.path !== "string" || !/^sha256:[a-f0-9]{64}$/.test(input.fingerprint ?? "")) {
      context.block("route-input-invalid", application.root, "Fastify route inspection returned an invalid source precondition.");
      continue;
    }
    const state = context.observe(input.path);
    if (state.kind !== "file" || state.fingerprint !== input.fingerprint) {
      context.block("route-input-changed", input.path,
        "A Fastify source or OpenAPI input changed during planning. Inspect routes again and recompute the plan.");
    }
  }
  const routeFacts = new Map((inspected.routes ?? []).map((route) => [routeKey(route), route]));
  const openApiRoutes = new Set((inspected.routes ?? []).filter((route) => route.source === "openapi").map(routeKey));
  const selected = [];
  const targetRoutes = (context.target.applications[application.id].architecture as ServerDraft).fastify!.routes;
  for (const selection of change.routes) {
    const observed = routeFacts.get(routeKey(selection));
    if (!observed) {
      context.block("route-observation-missing", `${application.root}/${selection.url}`,
        "The selected method and URL are not present in the current Fastify route inspection.");
      continue;
    }
    if (observed.source === "openapi") {
      context.block("route-source-owned", `${application.root}/${selection.url}`,
        "The route is owned by an OpenAPI declaration. Update its owning specification through the OpenAPI workflow.");
      continue;
    }
    if (observed.weakens === true && selection.allowWeakening !== true) {
      context.block("route-weakening-requires-review", `${application.root}/${selection.url}`,
        "The observed route removes an existing response or input schema. Re-select it with allowWeakening: true after reviewing the proposal.");
      continue;
    }
    if (!["new", "changed"].includes(observed.status) || !ownRecord(observed.proposal)) {
      context.block("route-not-adoptable", `${application.root}/${selection.url}`,
        "Only a complete proposal for a newly observed or changed route can be adopted.");
      continue;
    }
    if (routeKey(observed.proposal) !== routeKey(selection) ||
        observed.proposal.method !== selection.method || observed.proposal.url !== selection.url) {
      context.block("route-proposal-mismatch", `${application.root}/${selection.url}`,
        "The route proposal does not match the selected method and URL.");
      continue;
    }
    applyProposal(targetRoutes, observed.proposal, openApiRoutes);
    selected.push({ method: selection.method, url: selection.url, status: observed.status,
      ...(selection.allowWeakening ? { allowWeakening: true } : {}), weakens: observed.weakens === true,
      proposal: structuredClone(observed.proposal), issues: structuredClone(observed.issues ?? []) });
  }

  const scopePath = application.root;
  return finishMonorepoPlan(context, {
    change,
    scope: { ...scope, path: scopePath },
    impact: { owners: [application.id] },
    summary: {
      kind: change.kind,
      application: application.id,
      routes: selected,
      expectedFingerprint: change.expectedFingerprint,
      inspectionFingerprint: inspected.fingerprint,
      inspectionInputs: structuredClone(inspected.inputs ?? []),
      inspectionUnknown: structuredClone(inspected.unknown ?? []),
      inspectionErrors: structuredClone(inspected.errors ?? []),
    },
    limitations: [...(inspected.unknown ?? []), ...(inspected.errors ?? [])],
    limitationsRequireReview: false,
    forceConfigurationFilePatch: true,
  });
}
