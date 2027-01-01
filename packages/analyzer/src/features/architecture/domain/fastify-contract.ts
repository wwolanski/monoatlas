import { getHttpRuntimeOptionChecks, httpRuntimeOptionRuleIds } from "#src/features/architecture/domain/http-runtime-options.js";
import type { FastifyArchitectureConfig, FastifyRuntimeOptions, RepositoryOwner, ServerArchitectureConfig } from "#src/features/architecture/domain/repository-model.types.js";
import { resolveServerLocation, serverPathInside } from "#src/features/architecture/domain/server-architecture.js";

type Contract = Partial<FastifyArchitectureConfig> & Pick<FastifyArchitectureConfig, "version" | "options" | "entry">;
type Route = FastifyArchitectureConfig["routes"][number];
interface Unit { id: string; path: string; owner: RepositoryOwner }
interface Application {
  id: string; root: string; owner: RepositoryOwner; paths?: {source?: string};
  units: readonly Unit[];
  architecture: {fastify?: Contract; logging?: ServerArchitectureConfig["logging"]; directories?: {source?: string}};
}
type LocatedApp = Application & {architecture: ServerArchitectureConfig; roles: Readonly<Record<string, string>>};
interface Site { path: string; line?: number; column?: number; method?: string; url?: string; reachable?: boolean }
interface RouteFact extends Site { synthetic?: boolean; handlerReturnsSwagger?: boolean; schema?: Record<string, unknown> }
interface Registration extends Site { target?: string; implementationTarget?: string; scope?: string }
interface Plugin extends Site {
  plugin: string; scope?: string; conditionallyReachable?: boolean;
  options?: unknown; optionsKnown?: boolean; optionsUnknownFields?: readonly string[];
}
interface Facts {
  entryObserved?: boolean;
  routes?: readonly RouteFact[];
  registrations?: readonly Registration[];
  unknown?: readonly (Site & {ruleIds?: readonly string[]; reason?: string; registrationScope?: string})[];
  lifecycle?: readonly (Site & {kind: string; signal?: string})[];
  options?: readonly Plugin[];
  logging?: readonly (Site & {scope?: string; logger?: unknown; loggerKnown?: boolean; loggerUnknownFields?: readonly string[]})[];
  corsGuards?: readonly (Site & {scope?: string; originKnown?: boolean; origin?: unknown; statusCode?: number})[];
  openapiExport?: Facts;
  loggingBootstrap?: Facts;
}
interface EvaluationOptions {
  application: Application;
  facts?: Facts;
  testPaths?: readonly string[]; knipEntries?: readonly string[] | null; files?: readonly string[]; ignored?: readonly string[];
}
type Finding = ReturnType<typeof makeFinding>;
type Unresolved = ReturnType<typeof makeUnknown>;
type RuleApplication = ReturnType<typeof ruleApplication> & {filePresence?: boolean; affects?: string[]};
type PluginCheck = [ruleId: string, expected: unknown, actual: unknown, label: string];

const fields = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? value as Record<string, unknown> : {};

export const fastifyRuleIds = Object.freeze([
  "HTTP-001", "HTTP-002", "HTTP-003", "HTTP-004", "HTTP-005", "HTTP-006", "HTTP-007", "HTTP-008", "HTTP-009", "HTTP-010", "HTTP-011", "HTTP-012",
  ...httpRuntimeOptionRuleIds,
  "HTTP-034", "HTTP-035",
  "SERVER-001", "SERVER-002", "TOOLING-010",
]);

const slash = (value: unknown) => typeof value === "string" ? value.replaceAll("\\", "/").replace(/\/{2,}/g, "/").replace(/^\.\//, "").replace(/\/$/, "") : "";
const hasOwn = (value: unknown, key: string) => value !== null && typeof value === "object" && Object.hasOwn(value, key);
const unknownValue = (value: unknown) => fields(value).unknown === true;
function unknownStaticField(fields: readonly string[] = [], target: string) {
  if (fields.includes(target)) return true;
  const segments = target.split(".");
  for (let index = 0; index < segments.length; index += 1) {
    const prefix = segments.slice(0, index).join(".");
    const wildcard = prefix ? `${prefix}.*` : "*";
    if (!fields.includes(wildcard)) continue;
    const override = `${prefix ? `${prefix}.` : ""}!${segments[index]}`;
    if (fields.includes(override)) continue;
    return true;
  }
  return false;
}
const routeMethod = (route: { method?: string }) => typeof route?.method === "string" ? route.method.toUpperCase() : "";
const routeUrl = (route: { url?: string }) => typeof route?.url === "string" ? route.url : "";

export function joinFastifyUrl(prefix: string, routePath: string): string {
  const left = prefix === "/" ? "" : prefix.replace(/\/+$/, "");
  const right = routePath === "/" ? "" : routePath.startsWith("/") ? routePath : `/${routePath}`;
  const result = `${left}${right}` || "/";
  return result.startsWith("/") ? result : `/${result}`;
}

export function pathParameterKind(url: string): "unknown" | "dynamic" | "static" {
  const pathname = url.split(/[?#]/, 1)[0];
  const segments = pathname.split("/");
  if (segments.some((segment) => segment.includes("{") || segment.includes("}"))) return "unknown";
  if (segments.some((segment) => segment.includes("*"))) return "dynamic";
  const named = /:([A-Za-z_$][A-Za-z0-9_$]*)(?:\([^/]*\))?\??/;
  if (segments.some((segment) => named.test(segment))) return "dynamic";
  if (segments.some((segment) => segment.includes(":"))) return "unknown";
  return "static";
}

function joinAppPath(app: Application, relative: string) {
  const root = slash(app?.root).replace(/\/$/, "");
  const file = slash(relative).replace(/^\/+/, "");
  return slash(`${root}/${file}`);
}

function sourcePath(app: Application) {
  return slash(app?.paths?.source) || joinAppPath(app, app?.architecture?.directories?.source ?? "src");
}

function locationOwner(app: Application, file: string) {
  const unit = resolveServerLocation(app as LocatedApp, file).unit;
  return unit ?? null;
}

function ruleApplication(app: Application, ruleId: string, paths: string[], unit: Unit | null, activation: string, parameters: object = {}) {
  return {
    ruleId,
    paths,
    module: "http",
    activation,
    parameters: { activation, ...parameters },
    repositoryOwner: unit?.owner ?? app.owner,
    repositoryScope: unit
      ? { kind: "business-unit", applicationId: app.id, unitId: unit.id }
      : { kind: "application", applicationId: app.id },
  };
}

function uniqueApplications(entries: RuleApplication[]) {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    const key = JSON.stringify([entry.ruleId, entry.paths, entry.repositoryOwner, entry.repositoryScope, entry.parameters]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Application scopes for Fastify requirements; route contracts stay explicit and owner-scoped. */
export function fastifyRuleApplications(app: Application): RuleApplication[] {
  const contract = app?.architecture?.fastify;
  const entries: RuleApplication[] = [];
  const appSource = sourcePath(app);
  const factory = contract?.entry?.file ? joinAppPath(app, contract.entry.file) : appSource;
  const appScope = (ruleId: string, activation = "fastify") => entries.push(ruleApplication(app, ruleId, [appSource], null, activation));
  const unitScope = (ruleId: string, unit: Unit, activation = "fastify") => entries.push(ruleApplication(app, ruleId, [unit.path], unit, activation));
  if (!contract || contract.version !== 1) {
    appScope("HTTP-009", "fastify-inactive");
    return entries;
  }

  entries.push({ ...ruleApplication(app, "HTTP-010", [joinAppPath(app, contract.entry.file)], null, "fastify"), filePresence: true });

  appScope("HTTP-001");
  for (const unit of app.units ?? []) unitScope("HTTP-001", unit);

  for (const { ruleId, activation, parameters } of getHttpRuntimeOptionChecks(contract.options)) {
    const exportEntry = ruleId === "HTTP-032" ? contract.options.openapiExport?.entry : null;
    const path = exportEntry ? joinAppPath(app, exportEntry.file) : factory;
    entries.push({ ...ruleApplication(app, ruleId, [path], null, activation, parameters),
      affects: ["app-assembly", "app-plugins"] });
  }

  for (const route of contract.routes ?? []) {
    const file = joinAppPath(app, route.file);
    const owner = locationOwner(app, file);
    const parameters = { activation: "declared-route", routes: [route] };
    if (route.body === true) entries.push(ruleApplication(app, "HTTP-002", [file], owner, "declared-route", parameters));
    if (pathParameterKind(routeUrl(route)) !== "static") entries.push(ruleApplication(app, "HTTP-003", [file], owner, "declared-route", parameters));
    if (route.query === true) entries.push(ruleApplication(app, "HTTP-004", [file], owner, "declared-route", parameters));
    if (route.success?.length) entries.push(ruleApplication(app, "HTTP-005", [file], owner, "declared-route", parameters));
    if (route.errors?.length) entries.push(ruleApplication(app, "HTTP-006", [file], owner, "declared-route", parameters));
  }

  appScope("HTTP-007");
  appScope("HTTP-011");
  for (const unit of app.units ?? []) unitScope("HTTP-007", unit);
  for (const file of contract.routeCoverage?.paths ?? []) {
    const absolute = joinAppPath(app, file);
    entries.push(ruleApplication(app, "HTTP-012", [absolute], locationOwner(app, absolute), "route-coverage"));
  }

  for (const [unitId, entry] of Object.entries(contract.modules ?? {})) {
    const unit = app.units?.find((candidate) => candidate.id === unitId) ?? null;
    const activation = contract.registration === "autoload" ? "autoload" : "explicit-registration";
    entries.push(ruleApplication(app, "HTTP-008", [joinAppPath(app, entry)], unit, activation));
  }

  for (const ruleId of ["SERVER-001", "SERVER-002"]) {
    appScope(ruleId);
    for (const unit of app.units ?? []) unitScope(ruleId, unit);
  }

  if (contract.registration === "autoload" && (contract.autoloadEntries ?? []).length) {
    appScope("TOOLING-010", "autoload");
  }

  return uniqueApplications(entries);
}

const factPath = (fact: Site) => slash(fact?.path);
const hasRuleUnknown = (facts: Facts | undefined, ruleId: string, observation: string | Site) => {
  const fact = typeof observation === "string" ? { path: observation } : observation;
  return (facts?.unknown ?? []).some((item) =>
    Array.isArray(item?.ruleIds) && item.ruleIds.includes(ruleId) &&
    (!["HTTP-007", "HTTP-008"].includes(ruleId) || item.reachable !== false) &&
    (!item.path || slash(item.path) === slash(fact.path)) &&
    (item.line === undefined || fact.line === undefined || item.line === fact.line) &&
    (item.column === undefined || fact.column === undefined || item.column === fact.column));
};

function makeUnknown(ruleId: string, fact: Site, reason: string) {
  return {
    ruleIds: [ruleId],
    path: factPath(fact),
    ...(Number.isInteger(fact?.line) ? { line: fact.line } : {}),
    ...(Number.isInteger(fact?.column) ? { column: fact.column } : {}),
    ...(typeof fact?.method === "string" ? { method: fact.method } : {}),
    ...(typeof fact?.url === "string" ? { url: fact.url } : {}),
    reason,
  };
}

function makeFinding(ruleId: string, fact: Site, details: string) {
  return {
    ruleId,
    path: factPath(fact),
    line: fact?.line,
    column: fact?.column,
    ...(typeof fact?.method === "string" ? { method: fact.method } : {}),
    ...(typeof fact?.url === "string" ? { url: fact.url } : {}),
    details,
  };
}

function missingSchema(ruleId: string, fact: RouteFact, field: string, findings: Finding[], unknown: Unresolved[]) {
  const schema = fact?.schema;
  const value = schema?.[field];
  if (unknownValue(schema) || unknownValue(value)) {
    unknown.push(makeUnknown(ruleId, fact, `The ${field} schema binding is unresolved.`));
    return;
  }
  if (!schema || !hasOwn(schema, field) || value === undefined) {
    unknown.push(makeUnknown(ruleId, fact, `The ${field} schema observation is unavailable.`));
    return;
  }
  if (value === null) findings.push(makeFinding(ruleId, fact, `Declare the ${field} schema required by the Fastify route contract.`));
}

function responseStatusSchema(response: Record<string, unknown>, statusValue: number) {
  const status = String(statusValue);
  const statusClass = /^\d{3}$/.test(status) ? `${status[0]}xx` : null;
  if (hasOwn(response, status)) return response[status];
  if (statusClass && hasOwn(response, statusClass)) return response[statusClass];
  return hasOwn(response, "default") ? response.default : null;
}

function normalizedContentType(value: unknown) {
  return (typeof value === "string" ? value : "").split(";", 1)[0].trim().toLowerCase();
}

export function isEmptyResponseSchema(schema: unknown): boolean {
  return fields(schema).type === "null" && !hasOwn(schema, "content");
}

function responseSchemaState(response: unknown, requirement: Route["success"][number]) {
  if (!response || typeof response !== "object") return "missing";
  if (requirement.contentType === null) {
    const schema = fields(response)[requirement.status];
    if (unknownValue(schema)) return "unknown";
    return isEmptyResponseSchema(schema) ? "covered" : "missing";
  }
  const statusSchema = responseStatusSchema(fields(response), requirement.status);
  if (statusSchema === null || statusSchema === undefined) return "missing";
  if (unknownValue(statusSchema)) return "unknown";
  if (!statusSchema || typeof statusSchema !== "object") return "missing";

  const expectedType = normalizedContentType(requirement.contentType);
  if (hasOwn(statusSchema, "content")) {
    const content = fields(statusSchema).content;
    if (unknownValue(content)) return "unknown";
    if (!content || typeof content !== "object") return "missing";
    const contentType = Object.keys(content).find((key) => normalizedContentType(key) === expectedType) ??
      (hasOwn(content, "*/*") ? "*/*" : null);
    if (!contentType) return "missing";
    const contentSchema = fields(content)[contentType];
    if (unknownValue(contentSchema) || unknownValue(fields(contentSchema).schema)) return "unknown";
    if (!contentSchema || typeof contentSchema !== "object" || !hasOwn(contentSchema, "schema") ||
        fields(contentSchema).schema === null || fields(contentSchema).schema === undefined) return "missing";
    return "covered";
  }

  // Fastify's response shorthand serializes a raw status schema as JSON.
  return expectedType === "application/json" ? "covered" : "missing";
}

function applyResponseContract(ruleId: string, route: Route, fact: RouteFact, findings: Finding[], unknown: Unresolved[]) {
  const response = fact?.schema?.response;
  if (unknownValue(fact?.schema) || unknownValue(response)) {
    unknown.push(makeUnknown(ruleId, fact, "The Fastify response schema binding is unresolved."));
    return;
  }
  if (!fact?.schema || !hasOwn(fact.schema, "response") || response === undefined) {
    unknown.push(makeUnknown(ruleId, fact, "The Fastify response schema observation is unavailable."));
    return;
  }
  const requirements = ruleId === "HTTP-005" ? route.success ?? [] : route.errors ?? [];
  for (const requirement of requirements) {
    const state = response === null ? "missing" : responseSchemaState(response, requirement);
    if (state === "unknown") {
      unknown.push(makeUnknown(ruleId, fact, `The response schema binding for status ${requirement.status} is unresolved.`));
    } else if (state === "missing") {
      findings.push(makeFinding(ruleId, fact,
        requirement.contentType === null ? `Declare a no-content response schema for status ${requirement.status}.` :
          `Declare a response schema for status ${requirement.status} and content type ${requirement.contentType}.`));
    }
  }
}

function routeKey(route: RouteFact) {
  return JSON.stringify([factPath(route), routeMethod(route), routeUrl(route)]);
}

function declaredRouteKey(app: Application, route: Route) {
  return JSON.stringify([joinAppPath(app, route.file), routeMethod(route), routeUrl(route)]);
}

function declaredRouteRules(route: Route) {
  return [
    ...(route.body === true ? ["HTTP-002"] : []),
    ...(pathParameterKind(routeUrl(route)) !== "static" ? ["HTTP-003"] : []),
    ...(route.query === true ? ["HTTP-004"] : []),
    ...(route.success?.length ? ["HTTP-005"] : []),
    ...(route.errors?.length ? ["HTTP-006"] : []),
  ];
}

function evaluateRouteCoverage(app: Application, contract: Contract, facts: Facts | undefined, routeFacts: RouteFact[], declarations: Map<string, Route>, files: readonly string[] | undefined, findings: Finding[], unknown: Unresolved[]) {
  const scope = (contract.routeCoverage?.paths ?? []).map((file) => joinAppPath(app, file));
  if (!scope.length) return;
  const eligible = Array.isArray(files) ? new Set(files) : null;
  for (const fact of routeFacts) {
    if (fact.reachable !== true || fact.synthetic || !scope.some((prefix) => serverPathInside(prefix, factPath(fact)))) continue;
    if (eligible && !eligible.has(factPath(fact))) {
      unknown.push(makeUnknown("HTTP-012", fact, "The route source is outside the eligible files of this application."));
      continue;
    }
    if (!declarations.has(routeKey(fact))) {
      findings.push(makeFinding("HTTP-012", fact, `Declare a Fastify route policy for ${routeMethod(fact)} ${routeUrl(fact)} in this file.`));
    }
  }
  const unresolved = (facts?.unknown ?? []).filter((item) => item.reachable !== false);
  for (const target of scope) {
    if (facts?.entryObserved !== true) {
      unknown.push(makeUnknown("HTTP-012", { path: target }, "The Fastify factory could not be observed; route coverage is unresolved."));
    }
    for (const item of unresolved) {
      const localRoute = item.ruleIds?.includes("HTTP-012");
      if (localRoute ? !serverPathInside(target, factPath(item)) :
        !item.ruleIds?.some((ruleId) => ruleId === "HTTP-007" || ruleId === "HTTP-008")) continue;
      unknown.push(makeUnknown("HTTP-012", { path: target }, `${item.path}:${item.line ?? 1}: ${item.reason}`));
    }
  }
}

function normalizePath(value: unknown) {
  const parts = slash(value).split("/");
  const normalized: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") normalized.pop();
    else normalized.push(part);
  }
  return normalized.join("/");
}

function globRegex(pattern: string) {
  const source = slash(pattern);
  let regex = "^";
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if ("{}[]!".includes(character)) throw new TypeError("Unsupported glob syntax");
    if (character === "*" && source[index + 1] === "*") {
      regex += ".*";
      index += 1;
    } else if (character === "*") regex += "[^/]*";
    else if (character === "?") regex += "[^/]";
    else if ("\\^$+?.()|{}[]".includes(character)) regex += `\\${character}`;
    else regex += character;
  }
  return new RegExp(`${regex}$`);
}

function matchesGlob(pattern: string, candidate: string) {
  try { return globRegex(pattern).test(slash(candidate)); } catch { return null; }
}

function broadKnipPattern(app: Application, pattern: string) {
  let normalized = normalizePath(pattern);
  const prefix = normalizePath(app.root);
  if (prefix && normalized.startsWith(`${prefix}/`)) normalized = normalized.slice(prefix.length + 1);
  return normalized === "**/*" || normalized === "src/**/*" || normalized === "src/**" ||
    normalized === "src/*" || normalized === "src/**/*.*";
}

function evaluateKnipCoverage(app: Application, contract: Contract, knipEntries: readonly string[] | null | undefined, facts: Facts | undefined, findings: Finding[], unknown: Unresolved[]) {
  const autoloadEntries = contract.autoloadEntries ?? [];
  if (!autoloadEntries.length) return;
  const sourceFact = { path: sourcePath(app) };
  if (knipEntries === null || knipEntries === undefined) {
    for (const entry of autoloadEntries) unknown.push(makeUnknown("TOOLING-010", { path: joinAppPath(app, entry) },
      "Knip explicit entries are unavailable, so Fastify autoload coverage cannot be established."));
    return;
  }

  const knip = new Set(knipEntries.map((entry: string) => normalizePath(joinAppPath(app, entry))));
  const discovered = [...new Set([
    ...(facts?.registrations ?? []).map((fact) => typeof fact.target === "string" ? normalizePath(fact.target) : null),
    ...Object.values(contract.modules ?? {}).map((entry) => normalizePath(joinAppPath(app, entry))),
  ].filter((value) => value !== null))];
  for (const pattern of autoloadEntries) {
    const normalizedPattern = normalizePath(joinAppPath(app, pattern));
    const hasGlob = /[*?{}()[\]]/.test(normalizedPattern);
    if (knip.has(normalizedPattern) && !broadKnipPattern(app, normalizedPattern)) continue;
    if (knipEntries.length === 0) {
      findings.push(makeFinding("TOOLING-010", { path: normalizedPattern },
        "Add the Fastify autoload entry to Knip's explicit entries."));
      continue;
    }
    const concreteMatches = discovered.filter((entry) => matchesGlob(normalizedPattern, entry) === true);
    for (const entry of concreteMatches) {
      const coverage = [...knip].map((knipPattern) => broadKnipPattern(app, knipPattern) ? false : matchesGlob(knipPattern, entry));
      const covered = coverage.some((match) => match === true);
      const unresolved = coverage.some((match) => match === null);
      if (!covered && !unresolved) findings.push(makeFinding("TOOLING-010", { path: entry },
        `Add the discovered Fastify autoload file ${entry} to Knip's explicit entries.`));
      if (unresolved) unknown.push(makeUnknown("TOOLING-010", { path: entry },
        `Cannot establish whether Knip's unsupported glob syntax covers ${entry}.`));
    }
    if (hasGlob) unknown.push(makeUnknown("TOOLING-010", sourceFact,
      `Cannot establish full coverage for Fastify autoload glob ${pattern} from nonidentical Knip entries.`));
    else if (!concreteMatches.length && !knip.has(normalizedPattern)) {
      findings.push(makeFinding("TOOLING-010", { path: normalizedPattern },
        "Add the Fastify autoload entry to Knip's explicit entries."));
    }
  }
}

interface FastifyEvaluationContext {
  app: Application; contract: Contract; facts?: Facts; routeFacts: RouteFact[];
  expectedFactory: string; tests: Set<string>; files?: readonly string[];
  findings: Finding[]; unknown: Unresolved[];
  inApplication: (fact: Site) => boolean;
  addUnknown: (ruleId: string, fact: Site, reason: string) => void;
}

function evaluateRoutesAndRegistration(context: FastifyEvaluationContext) {
  const { app, contract, facts, routeFacts, tests, files, findings, unknown, addUnknown } = context;
  const declaredRoutes = new Map((contract.routes ?? []).map((route) => [declaredRouteKey(app, route), route]));
  evaluateRouteCoverage(app, contract, facts, routeFacts, declaredRoutes, files, findings, unknown);
  for (const fact of routeFacts) {
    const location = resolveServerLocation(app as LocatedApp, fact.path);
    if (hasRuleUnknown(facts, "HTTP-001", fact)) continue;
    const declaration = declaredRoutes.get(routeKey(fact));
    const modulePresentation = location.role === "presentation" && Boolean(location.unit);
    const appTechnicalRoute = ["app-assembly", "app-plugins"].includes(location.role ?? "") &&
      declaration?.kind === "technical";
    const allowed = modulePresentation && declaration?.kind !== "technical" || appTechnicalRoute;
    if (!allowed) findings.push(makeFinding("HTTP-001", fact,
      modulePresentation
        ? "Declare technical Fastify routes in application assembly/plugins with kind 'technical'."
        : "Declare business Fastify routes in module presentation; app assembly/plugins routes require an exact kind 'technical' contract."));
  }

  const observedByKey = new Map<string, RouteFact[]>();
  for (const fact of routeFacts) {
    const key = routeKey(fact);
    observedByKey.set(key, [...(observedByKey.get(key) ?? []), fact]);
  }
  for (const route of contract.routes ?? []) {
    const declarationPath = joinAppPath(app, route.file);
    if (tests.has(declarationPath)) continue;
    const key = JSON.stringify([declarationPath, routeMethod(route), routeUrl(route)]);
    const matching = observedByKey.get(key) ?? [];
    const requirements = declaredRouteRules(route);
    if (!matching.length) {
      for (const ruleId of requirements) addUnknown(ruleId, { path: declarationPath },
        "No matching Fastify route observation is available for the declared contract.");
      continue;
    }
    for (const fact of matching) {
      if (route.body === true) missingSchema("HTTP-002", fact, "body", findings, unknown);
      const paramsKind = pathParameterKind(routeUrl(route));
      if (paramsKind === "dynamic") missingSchema("HTTP-003", fact, "params", findings, unknown);
      else if (paramsKind === "unknown") addUnknown("HTTP-003", fact,
        "The declared route pattern is outside the recognized Fastify path parameter syntax.");
      if (route.query === true) missingSchema("HTTP-004", fact, "querystring", findings, unknown);
      if (route.success?.length) applyResponseContract("HTTP-005", route, fact, findings, unknown);
      if (route.errors?.length) applyResponseContract("HTTP-006", route, fact, findings, unknown);
    }
  }

  const reachableRoutes = new Map<string, RouteFact[]>();
  for (const fact of routeFacts) {
    if (fact.reachable === true && routeMethod(fact) && routeUrl(fact)) {
      const key = routeUrl(fact);
      reachableRoutes.set(key, [...(reachableRoutes.get(key) ?? []), fact]);
    } else if (fact.reachable !== false && !hasRuleUnknown(facts, "HTTP-007", fact)) {
      addUnknown("HTTP-007", fact, "Route reachability or its full method and URL are unresolved.");
    }
  }
  for (const routes of reachableRoutes.values()) {
    const methods = new Set<string>();
    for (const duplicate of routes) {
      const method = routeMethod(duplicate);
      const overlaps = methods.has(method) || methods.has("ALL") || method === "ALL" && methods.size > 0;
      methods.add(method);
      if (!overlaps) continue;
      findings.push(makeFinding("HTTP-007", duplicate,
        `A reachable ${routeMethod(duplicate)} ${routeUrl(duplicate)} route duplicates another route in the application.`));
    }
  }

  evaluateRegistrationAndLifecycle(context);
}

function evaluateRegistrationAndLifecycle({ app, contract, facts, findings, inApplication, addUnknown }: FastifyEvaluationContext) {
  const registrations = (facts?.registrations ?? []).filter((fact) => fact.reachable !== false && inApplication(fact));
  const reachedTargets = new Set<string>();
  const reachedImplementations = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const registration of registrations) {
      const scope = typeof registration.scope === "string" ? registration.scope : "";
      const target = typeof registration.target === "string" ? normalizePath(registration.target) : "";
      const implementation = typeof registration.implementationTarget === "string"
        ? normalizePath(registration.implementationTarget)
        : target;
      const reached = scope === "application" ||
        [...reachedImplementations].some((path) => scope.startsWith(`${path}#`));
      if (!reached) continue;
      if (target && !reachedTargets.has(target)) {
        reachedTargets.add(target);
        changed = true;
      }
      if (implementation && !reachedImplementations.has(implementation)) {
        reachedImplementations.add(implementation);
        changed = true;
      }
    }
  }
  const registrationUnknown = (facts?.unknown ?? []).filter((item) =>
    Array.isArray(item.ruleIds) && item.ruleIds.includes("HTTP-008") &&
    item.reachable !== false &&
    (!item.path || serverPathInside(app.root, slash(item.path))));
  for (const fact of facts?.registrations ?? []) {
    if (fact.reachable !== true || !inApplication(fact) || typeof fact.target !== "string") continue;
    const target = resolveServerLocation(app as LocatedApp, fact.target);
    if (target.entryRole === "http-registration" && target.unit && !Object.hasOwn(contract.modules ?? {}, target.unit.id)) {
      findings.push(makeFinding("HTTP-011", fact,
        `Declare module ${target.unit.id}'s register-http.ts entry in the Fastify module map.`));
    }
  }
  for (const [unitId, entry] of Object.entries(contract.modules ?? {})) {
    const expected = normalizePath(joinAppPath(app, entry));
    if (reachedTargets.has(expected)) continue;
    if (registrationUnknown.length) {
      addUnknown("HTTP-008", { path: expected }, `Registration of module ${unitId} is unresolved.`);
    } else if (contract.registration === "autoload" && facts?.entryObserved !== true) {
      addUnknown("HTTP-008", { path: expected }, `The factory for module ${unitId}'s autoload registration is not statically observed.`);
    } else {
      findings.push(makeFinding("HTTP-008", { path: expected },
        `Register the declared Fastify assembly entry for module ${unitId}.`));
    }
  }

  for (const fact of facts?.lifecycle ?? []) {
    if (!inApplication(fact)) continue;
    const location = resolveServerLocation(app as LocatedApp, fact.path);
    if (fact.kind === "listen" && location.role !== "app-bootstrap" && !hasRuleUnknown(facts, "SERVER-001", fact)) {
      findings.push(makeFinding("SERVER-001", fact, "Keep Fastify server listening in the application bootstrap."));
    }
    if (fact.kind === "signal") {
      if (["SIGINT", "SIGTERM"].includes(fact.signal ?? "") && location.role !== "app-bootstrap" &&
          !hasRuleUnknown(facts, "SERVER-002", fact)) {
        findings.push(makeFinding("SERVER-002", fact, "Keep SIGINT and SIGTERM shutdown handling in the application bootstrap."));
      } else if (!fact.signal && !hasRuleUnknown(facts, "SERVER-002", fact)) {
        addUnknown("SERVER-002", fact, "The handled process signal is unresolved.");
      }
    }
  }

}

function evaluateRateLimit({ contract, facts, expectedFactory, findings, inApplication, addUnknown }: FastifyEvaluationContext,
  missingPlugin: (ruleId: string, plugin: string, evidence: Facts | undefined, factory: string, details: string) => void,
  registrationAfterRoutes: (fact: Plugin, expectedFactory: string, evidence?: Facts) => boolean) {
  const rateLimit = contract.options?.rateLimit;
  if (rateLimit && typeof rateLimit === "object") {
    const optionFacts = (facts?.options ?? []).filter((fact) => fact.plugin === "@fastify/rate-limit" &&
      fact.reachable !== false && inApplication(fact));
    if (!optionFacts.length) {
      missingPlugin("HTTP-013", "@fastify/rate-limit", facts, expectedFactory,
        "The enabled request limiter is not registered from the declared Fastify application factory.");
    }
    for (const fact of optionFacts) {
      const correctScope = normalizePath(fact.path) === expectedFactory && fact.scope === "application" &&
        !registrationAfterRoutes(fact, expectedFactory);
      if (!correctScope) {
        if (normalizePath(fact.path) !== expectedFactory || fact.scope !== "application") {
          addUnknown("HTTP-013", { path: expectedFactory },
            `The limiter at ${fact.path}:${fact.line ?? 1} is registered in a nested scope, so application-wide coverage cannot be established.`);
          continue;
        }
        findings.push(makeFinding("HTTP-013", fact,
          "Register the request limiter directly in the declared application factory before its route plugins."));
        continue;
      }
      if (!fact.optionsKnown || !fact.options || typeof fact.options !== "object") {
        addUnknown("HTTP-014", fact, "The limiter's max option could not be statically resolved.");
        addUnknown("HTTP-015", fact, "The limiter's timeWindow option could not be statically resolved.");
        continue;
      }
      const { max, timeWindow } = fields(fact.options);
      if (unknownStaticField(fact.optionsUnknownFields, "max")) {
        addUnknown("HTTP-014", fact, "The limiter's max option could not be statically resolved.");
      } else if (max && typeof max === "object" && "$env" in max) {
        addUnknown("HTTP-014", fact, "The limiter's max value is provided by runtime environment configuration.");
      } else if (!Number.isSafeInteger(max) || max !== rateLimit.max) {
        findings.push(makeFinding("HTTP-014", fact,
          `Set the registered limiter max to ${rateLimit.max}, as declared in the Fastify configuration.`));
      }
      if (unknownStaticField(fact.optionsUnknownFields, "timeWindow")) {
        addUnknown("HTTP-015", fact, "The limiter's timeWindow option could not be statically resolved.");
      } else if (timeWindow && typeof timeWindow === "object" && "$env" in timeWindow) {
        addUnknown("HTTP-015", fact, "The limiter's timeWindow value is provided by runtime environment configuration.");
      } else if (!Number.isSafeInteger(timeWindow) || timeWindow !== rateLimit.timeWindowMs) {
        findings.push(makeFinding("HTTP-015", fact,
          `Set the registered limiter timeWindow to ${rateLimit.timeWindowMs} milliseconds, as declared in the Fastify configuration.`));
      }
    }
  }

}

function evaluateLogging({ app, facts, expectedFactory, findings, inApplication, addUnknown }: FastifyEvaluationContext) {
  const logging = app.architecture.logging;
  if (logging?.requests === true) {
    const loggingEvidence = logging.bootstrap ? facts?.loggingBootstrap : facts;
    const observations = (loggingEvidence?.logging ?? []).filter((fact) => fact.reachable !== false && inApplication(fact));
    if (!observations.length) {
      const location = { path: logging.bootstrap ? joinAppPath(app, logging.bootstrap) : expectedFactory };
      const reason = logging.bootstrap
        ? "The declared bootstrap's call to the configured Fastify factory and its logger could not be statically established."
        : "A direct Fastify logger configuration could not be statically established.";
      addUnknown("HTTP-034", location, reason);
      if (logging.redact?.length) addUnknown("HTTP-035", location, reason);
    }
    for (const fact of observations) {
      if (normalizePath(fact.path) !== expectedFactory || fact.scope !== "application") {
        const reason = `The logger at ${fact.path}:${fact.line ?? 1} is configured outside the direct application factory scope.`;
        addUnknown("HTTP-034", { path: expectedFactory }, reason);
        if (logging.redact?.length) addUnknown("HTTP-035", { path: expectedFactory }, reason);
        continue;
      }
      const unknownLogger = !fact.loggerKnown || unknownStaticField(fact.loggerUnknownFields, "logger") ||
        (fact.logger && typeof fact.logger === "object" && "$env" in fact.logger);
      if (unknownLogger) {
        addUnknown("HTTP-034", fact, "The Fastify logger setting is dynamic or could not be statically resolved.");
      } else if (fact.logger === false) {
        findings.push(makeFinding("HTTP-034", fact, "Enable Fastify's logger to satisfy the declared request logging policy."));
      }
      if (logging.redact?.length) {
        const unknownRedaction = ["logger.redact", "logger.redact.paths", "logger.redact.censor"]
          .some((field) => unknownStaticField(fact.loggerUnknownFields, field));
        const logger = fields(fact.logger);
        const redactionPaths: unknown = Array.isArray(logger.redact) ? logger.redact : fields(logger.redact).paths;
        const paths = Array.isArray(redactionPaths) && redactionPaths.every((path: unknown) => typeof path === "string")
          ? redactionPaths : null;
        if (unknownLogger || unknownRedaction) {
          addUnknown("HTTP-035", fact, "The configured logger redaction paths could not be statically resolved.");
        } else if (!paths || JSON.stringify([...paths].sort()) !== JSON.stringify([...logging.redact].sort()) ||
            fields(logger.redact).censor !== "[Redacted]") {
          findings.push(makeFinding("HTTP-035", fact, "Set logger.redact.paths and its censor to match the declared logging redaction policy."));
        }
      }
    }
  }
}

function evaluateFastifyOptions(context: FastifyEvaluationContext,
  registrationAfterRoutes: (fact: Plugin, expectedFactory: string, evidence?: Facts) => boolean) {
  const { app, contract, facts, routeFacts, expectedFactory, findings, inApplication, addUnknown } = context;
  const missingPlugin = (ruleId: string, plugin: string, evidence: Facts | undefined, factory: string, details: string) => {
    const unresolved = (evidence?.unknown ?? []).find((fact) => normalizePath(fact.path) === factory &&
      (fact.registrationScope === "application" || (fact.reachable !== false && fact.ruleIds?.includes(ruleId))));
    const conditional = (evidence?.options ?? []).find((fact) => fact.plugin === plugin && fact.conditionallyReachable &&
      fact.scope === "application" && normalizePath(fact.path) === factory);
    if (unresolved) {
      addUnknown(ruleId, { path: factory },
        `Plugin registration could not be established from ${unresolved.path}:${unresolved.line ?? 1}: ${unresolved.reason}`);
    } else if (conditional) {
      addUnknown(ruleId, { path: factory, line: conditional.line },
        `Registration of ${plugin} depends on unresolved control flow.`);
    } else if (evidence?.entryObserved !== true) {
      addUnknown(ruleId, { path: factory }, "The declared Fastify entry could not be observed, so plugin registration is unresolved.");
    } else {
      findings.push(makeFinding(ruleId, { path: factory }, details));
    }
  };
  evaluateRateLimit(context, missingPlugin, registrationAfterRoutes);

  const checkPlugin = <K extends keyof FastifyRuntimeOptions>(option: K, plugin: string, registrationRule: {id: string; missing: string; scope: string},
    parameters: (fact: Plugin, declaration: NonNullable<FastifyRuntimeOptions[K]>) => PluginCheck[], { evidence = facts, factory = expectedFactory } = {}) => {
    const declaration = contract.options?.[option];
    if (!declaration) return;
    const pluginFacts = (evidence?.options ?? []).filter((fact) => fact.plugin === plugin && fact.reachable !== false && inApplication(fact));
    if (!pluginFacts.length) missingPlugin(registrationRule.id, plugin, evidence, factory, registrationRule.missing);
    for (const fact of pluginFacts) {
      if (normalizePath(fact.path) !== factory || fact.scope !== "application") {
        addUnknown(registrationRule.id, { path: factory },
          `The plugin at ${fact.path}:${fact.line ?? 1} is registered in a nested scope, so entry-wide coverage cannot be established.`);
        continue;
      }
      if (registrationAfterRoutes(fact, factory, evidence)) {
        findings.push(makeFinding(registrationRule.id, fact, registrationRule.scope));
        continue;
      }
      for (const [ruleId, expected, actual, label] of parameters(fact, declaration)) {
        const unknownField = unknownStaticField(fact.optionsUnknownFields, label);
        if (!fact.optionsKnown || unknownField || actual === undefined && expected !== undefined ||
            actual && typeof actual === "object" && "$env" in actual && !(expected && typeof expected === "object" && "$env" in expected)) {
          addUnknown(ruleId, fact, `The ${label} value could not be statically resolved.`);
        } else if (JSON.stringify(actual) !== JSON.stringify(expected)) {
          findings.push(makeFinding(ruleId, fact, `Set ${label} to match its value in the Fastify configuration.`));
        }
      }
    }
  };
  const env = (key: string) => ({ $env: key });
  checkPlugin("cors", "@fastify/cors", { id: "HTTP-016",
    missing: "The enabled CORS policy is not registered from the declared Fastify application factory.",
    scope: "Register CORS directly in the declared application factory before its route plugins." }, (_fact, declaration) => [
    ["HTTP-017", "value" in declaration.origin ? declaration.origin.value : env(declaration.origin.env), fields(_fact.options).origin, "the CORS origin"],
    ["HTTP-018", declaration.credentials, fields(_fact.options).credentials, "the CORS credentials setting"],
  ]);
  checkPlugin("helmet", "@fastify/helmet", { id: "HTTP-020",
    missing: "Security headers are enabled but @fastify/helmet is not registered from the declared Fastify factory.",
    scope: "Register Helmet directly in the declared application factory before its route plugins." }, (fact) => [
    ["HTTP-029", true, fields(fact.options).xContentTypeOptions ?? true, "Helmet xContentTypeOptions"],
  ]);
  checkPlugin("multipart", "@fastify/multipart", { id: "HTTP-021",
    missing: "Multipart is enabled but @fastify/multipart is not registered from the declared Fastify factory.",
    scope: "Register multipart directly in the declared application factory before its route plugins." }, (fact, declaration) => [
    ...([["fileSize", "HTTP-022"], ["files", "HTTP-023"], ["fields", "HTTP-024"], ["parts", "HTTP-025"],
      ["fieldSize", "HTTP-026"], ["fieldNameSize", "HTTP-027"]] as const).map(([key, ruleId]): PluginCheck =>
      [ruleId, declaration[key], fields(fields(fact.options).limits)[key], `limits.${key}`]),
    ["HTTP-028", declaration.throwFileSizeLimit, fields(fact.options).throwFileSizeLimit, "throwFileSizeLimit"],
  ]);
  checkPlugin("jwt", "@fastify/jwt", { id: "HTTP-030",
    missing: "JWT is enabled but @fastify/jwt is not registered from the declared Fastify factory.",
    scope: "Register JWT directly in the declared application factory before its protected routes." }, (_fact, declaration) => [
    ["HTTP-031", env(declaration.secretEnv), fields(_fact.options).secret, "the JWT secret environment source"],
  ]);
  const exportEntry = contract.options?.openapiExport?.entry;
  checkPlugin("openapiExport", "@fastify/swagger", { id: "HTTP-032",
    missing: "OpenAPI export is enabled but @fastify/swagger is not registered from the declared entry.",
    scope: "Register Swagger directly at the declared entry before exporting the document." }, () => [],
  exportEntry ? { evidence: facts?.openapiExport ?? {}, factory: normalizePath(joinAppPath(app, exportEntry.file)) } : undefined);
  if (contract.options?.openapiPublication) {
    const publication = contract.options.openapiPublication;
    const route = routeFacts.find((fact) => fact.reachable === true && routeMethod(fact) === "GET" && routeUrl(fact) === publication.route);
    const applicationForSwagger = contract.options.openapiExport;
    if (!route && applicationForSwagger) findings.push(makeFinding("HTTP-033", { path: expectedFactory, method: "GET", url: publication.route },
      `Declare a reachable GET route at ${publication.route} that returns the generated OpenAPI document.`));
    else if (route?.handlerReturnsSwagger === false) findings.push(makeFinding("HTTP-033", route,
      `Return app.swagger() from the GET route at ${publication.route}.`));
    else if (route?.handlerReturnsSwagger !== true) addUnknown("HTTP-033", route ?? { path: expectedFactory },
      "The route is reachable, but its response could not be statically proven to return app.swagger().");
    else if (exportEntry) checkPlugin("openapiPublication", "@fastify/swagger", { id: "HTTP-033",
      missing: "OpenAPI publication is enabled but @fastify/swagger is not registered on the serving application.",
      scope: "Register Swagger in the serving application before its routes." }, () => []);
  }
  evaluateLogging(context);
  if (contract.options?.cors?.rejectInvalidOrigin) {
    const expectedOrigin = "value" in contract.options.cors.origin ? contract.options.cors.origin.value : env(contract.options.cors.origin.env);
    const guards = (facts?.corsGuards ?? []).filter((fact) => fact.reachable !== false && inApplication(fact));
    const unresolved = (facts?.unknown ?? []).some((fact) => fact.reachable !== false && inApplication(fact) && fact.ruleIds?.includes("HTTP-019"));
    if (!guards.length && !unresolved) findings.push(makeFinding("HTTP-019", { path: expectedFactory },
      "The configured CORS origin rejection guard is missing from the Fastify application factory."));
    for (const guard of guards) {
      if (normalizePath(guard.path) !== expectedFactory || guard.scope !== "application") {
        findings.push(makeFinding("HTTP-019", guard, "Keep the CORS origin rejection guard in the declared application factory."));
      } else if (!guard.originKnown) {
        addUnknown("HTTP-019", guard, "The allowed origin used by the rejection guard could not be statically resolved.");
      } else if (JSON.stringify(guard.origin) !== JSON.stringify(expectedOrigin)) {
        findings.push(makeFinding("HTTP-019", guard, "Compare request.headers.origin with the origin declared by the Fastify CORS option."));
      } else if (guard.statusCode !== 403) {
        findings.push(makeFinding("HTTP-019", guard, "Reject an unapproved request origin with HTTP 403."));
      }
    }
  }

}

function collectUnresolvedFacts({ contract, facts, inApplication, addUnknown }: FastifyEvaluationContext, logging: ServerArchitectureConfig["logging"]) {
  const exportEntry = contract.options?.openapiExport?.entry;
  const activeRules = new Set(["HTTP-001", "HTTP-007", "HTTP-010", "HTTP-011", "SERVER-001", "SERVER-002",
    ...(contract.options?.rateLimit ? ["HTTP-013", "HTTP-014", "HTTP-015"] : []),
    ...(contract.options?.cors ? ["HTTP-016", "HTTP-017", "HTTP-018", ...(contract.options.cors.rejectInvalidOrigin ? ["HTTP-019"] : [])] : []),
    ...(contract.options?.helmet ? ["HTTP-020", "HTTP-029"] : []),
    ...(contract.options?.multipart ? ["HTTP-021", "HTTP-022", "HTTP-023", "HTTP-024", "HTTP-025", "HTTP-026", "HTTP-027", "HTTP-028"] : []),
    ...(contract.options?.jwt ? ["HTTP-030", "HTTP-031"] : []),
    ...(contract.options?.openapiExport ? ["HTTP-032"] : []),
    ...(contract.options?.openapiPublication ? ["HTTP-033"] : []),
    ...(logging?.requests ? ["HTTP-034", ...(logging.redact?.length ? ["HTTP-035"] : [])] : [])]);
  for (const route of contract.routes ?? []) for (const ruleId of declaredRouteRules(route)) activeRules.add(ruleId);
  if (Object.keys(contract.modules ?? {}).length) activeRules.add("HTTP-008");
  if (contract.registration === "autoload" && (contract.autoloadEntries ?? []).length) activeRules.add("TOOLING-010");
  for (const item of facts?.unknown ?? []) {
    if (!item.ruleIds || !inApplication(item)) continue;
    for (const ruleId of item.ruleIds) {
      if (typeof ruleId !== "string") continue;
      if (exportEntry && ruleId === "HTTP-032") continue;
      if (["HTTP-007", "HTTP-008"].includes(ruleId) && item.reachable === false) continue;
      if (["HTTP-002", "HTTP-003", "HTTP-004", "HTTP-005", "HTTP-006"].includes(ruleId)) continue;
      if (activeRules.has(ruleId)) addUnknown(ruleId, item, item.reason ?? "The Fastify adapter could not establish this fact.");
    }
  }

}

/** Evaluate declared Fastify requirements against facts collected by the server adapter.
 */
export function evaluateFastifyArchitecture({ application: app, facts, testPaths = [], knipEntries, files, ignored = [] }: EvaluationOptions): { findings: Finding[]; unknown: Unresolved[] } {
  const contract = app?.architecture?.fastify;
  const findings: Finding[] = [];
  const unknown: Unresolved[] = [];
  const tests = new Set(testPaths.map(slash));
  const inApplication = (fact: Site) => serverPathInside(app.root, factPath(fact)) && !tests.has(factPath(fact));
  const addUnknown = (ruleId: string, fact: Site, reason: string) => unknown.push(makeUnknown(ruleId, fact, reason));
  const registrationAfterRoutes = (fact: Plugin, expectedFactory: string, evidence = facts) => {
    if (normalizePath(fact.path) !== expectedFactory || fact.scope !== "application") return false;
    const declaredModules = new Set(Object.values(contract?.modules ?? {}).map((file) => normalizePath(joinAppPath(app, file))));
    const moduleRegistrationBefore = (evidence?.registrations ?? []).some((registration) =>
      registration.reachable === true && normalizePath(registration.path) === expectedFactory &&
      registration.scope === "application" && registration.line! < fact.line! && declaredModules.has(normalizePath(registration.target)));
    const routeBefore = (evidence?.routes ?? []).some((route) => route.reachable === true &&
      normalizePath(route.path) === expectedFactory && route.line! < fact.line!);
    return moduleRegistrationBefore || routeBefore;
  };
  if (!contract || contract.version !== 1) {
    for (const fact of facts?.routes ?? []) {
      if (inApplication(fact)) findings.push(makeFinding("HTTP-009", fact,
        "Recognized HTTP routes require an explicit Fastify declaration in the server configuration."));
    }
    for (const fact of facts?.registrations ?? []) {
      if (inApplication(fact) && /\/register-http\.[cm]?[jt]s$/.test(slash(fact.target))) {
        findings.push(makeFinding("HTTP-009", fact,
          "A module HTTP registration is used without an explicit Fastify declaration in the server configuration."));
      }
    }
    return { findings, unknown };
  }

  const routeFacts = (facts?.routes ?? []).filter((fact) => inApplication(fact));
  const expectedEntry = slash(joinAppPath(app, contract.entry.file));
  const expectedFactory = normalizePath(joinAppPath(app, contract.entry.file));
  if (Array.isArray(files) && !files.includes(expectedEntry)) {
    if (ignored.map(slash).includes(expectedEntry)) {
      addUnknown("HTTP-010", { path: expectedEntry }, "The declared Fastify application factory is excluded from analysis by an ignore rule.");
    } else findings.push(makeFinding("HTTP-010", { path: expectedEntry },
      "Create the declared Fastify application factory file."));
  }
  const context = { app, contract, facts, routeFacts, expectedFactory, tests, files, findings, unknown, inApplication, addUnknown };
  evaluateRoutesAndRegistration(context);

  evaluateFastifyOptions(context, registrationAfterRoutes);
  const logging = app.architecture.logging;

  collectUnresolvedFacts(context, logging);

  if (contract.registration === "autoload") evaluateKnipCoverage(app, contract, knipEntries, facts, findings, unknown);

  const dedupe = <T>(items: T[], key: (item: T) => string) => [...new Map(items.map((item) => [key(item), item])).values()];
  return {
    findings: dedupe(findings, (item) => JSON.stringify([item.ruleId, item.path, item.line ?? 0, item.column ?? 0, item.details])),
    unknown: dedupe(unknown, (item) => JSON.stringify([item.ruleIds, item.path, item.line ?? 0, item.column ?? 0, item.reason])),
  };
}
