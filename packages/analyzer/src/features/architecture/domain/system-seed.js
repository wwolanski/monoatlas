import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import { fastifySeedRoutes } from "#src/features/architecture/domain/fastify-config.js";
import { getDisabledHttpRuntimeOptions, validateHttpRuntimeOptions } from "#src/features/architecture/domain/http-runtime-options.js";
import { authorOwnerArchitecture, ownerArchitectureSchemas, projectOwnerArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { materializeRepositoryTooling } from "#src/features/architecture/domain/repository-configuration.js";
import { createServerArchitecture } from "#src/features/architecture/domain/server-architecture.js";
import { createServerHttp } from "#src/features/architecture/domain/server-runtime-config.js";
import { normalizeSeedModules, validateSeedHttpEntries } from "#src/features/architecture/domain/server-seed.js";

const apiVersion = "monoatlas.system-seed-design/v3";
const historicalApiVersion = "monoatlas.system-seed-design/v2";
const applicationIds = ["api", "client"];

function mapping(value, label, allowed, required = []) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new TypeError(`${label} must be a plain object.`);
  for (const key of Reflect.ownKeys(value)) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !allowed.includes(key) || !field.enumerable || !Object.hasOwn(field, "value")) {
      throw new TypeError(`Unknown or non-data ${label} field ${String(key)}.`);
    }
  }
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError(`${label} requires ${key}.`);
}

function defaultClientArchitecture() {
  return materializeRepositoryTooling({ architecture: {
    extensions: { "backend-integration": true, "global-styles": false, "ports-and-adapters": false },
    decisions: { "http-client": "feature" }, features: { notes: { extensions: { "ports-and-adapters": false } } },
  } }, { featureNames: ["notes"] }).architecture;
}

function defaultOptions() {
  return { httpOptions: { ...getDisabledHttpRuntimeOptions(), openapiExport: { artifact: "openapi.json" } },
    transport: { api: "api", mode: "proxy" }, modules: { notes: { portsAndAdapters: true, storage: "memory" } },
    exposeHeadRoutes: true };
}

function logging(value) {
  if (value === undefined) return undefined;
  mapping(value, "system seed API logging", ["requests", "redact"], ["requests", "redact"]);
  if (typeof value.requests !== "boolean" || !Array.isArray(value.redact) || !value.redact.every((entry) => typeof entry === "string")) {
    throw new TypeError("system seed API logging requires a boolean requests value and a string redact array.");
  }
  return structuredClone(value);
}

function canonicalizeLegacy(input, complete = false) {
  const defaults = defaultOptions();
  mapping(input, "historical system seed", ["apiVersion", "applications", "modules", "exposeHeadRoutes"],
    complete ? ["apiVersion", "applications", "modules"] : []);
  if (complete && input.apiVersion !== historicalApiVersion) throw new TypeError(`Expected ${historicalApiVersion}.`);
  const applications = Object.hasOwn(input, "applications") ? input.applications : {};
  mapping(applications, "historical system seed applications", applicationIds, complete ? applicationIds : []);
  const api = Object.hasOwn(applications, "api") ? applications.api : {};
  mapping(api, "historical system seed applications.api", ["architecture"], complete ? ["architecture"] : []);
  const apiArchitecture = Object.hasOwn(api, "architecture") ? api.architecture : {};
  mapping(apiArchitecture, "historical system seed API architecture", ["fastify", "logging"], complete ? ["fastify"] : []);
  const declaredHttp = Object.hasOwn(apiArchitecture, "fastify") ? apiArchitecture.fastify : {};
  mapping(declaredHttp, "historical system seed Fastify declaration", ["options"], complete ? ["options"] : []);
  const httpOptions = structuredClone(Object.hasOwn(declaredHttp, "options") ? declaredHttp.options : defaults.httpOptions);
  const optionIssues = validateHttpRuntimeOptions(httpOptions, "applications.api.architecture.fastify.options");
  if (optionIssues.length) throw new TypeError(`${optionIssues[0].field}: ${optionIssues[0].message}`);
  const client = Object.hasOwn(applications, "client") ? applications.client : {};
  mapping(client, "historical system seed applications.client", ["transport"], complete ? ["transport"] : []);
  const transport = structuredClone(Object.hasOwn(client, "transport") ? client.transport : defaults.transport);
  mapping(transport, "system seed client transport", ["api", "mode"], ["api", "mode"]);
  if (transport.api !== "api" || !["proxy", "cors"].includes(transport.mode)) {
    throw new TypeError("system seed client transport must target api and use proxy or cors mode.");
  }
  const modules = Object.hasOwn(input, "modules")
    ? normalizeSeedModules(input.modules, Object.keys(input.modules ?? {}), "system seed") : structuredClone(defaults.modules);
  if (!Object.hasOwn(modules, "notes")) throw new TypeError("The Notes system requires its notes module.");
  if (complete && !Object.hasOwn(input.modules.notes, "storage")) throw new TypeError("system seed modules.notes.storage is required.");
  if (!Object.hasOwn(modules.notes, "storage")) modules.notes.storage = "memory";
  const exposeHeadRoutes = input.exposeHeadRoutes ?? true;
  if (typeof exposeHeadRoutes !== "boolean") throw new TypeError("system seed exposeHeadRoutes must be boolean.");

  const serverArchitecture = createServerArchitecture({ units: Object.keys(modules), modules });
  const route = (method, body, success) => ({ file: "src/modules/notes/presentation/http/notes-routes.ts", kind: "business",
    method, url: "/api/v1/notes", body, query: false, success: [{ status: success, contentType: "application/json" }],
    errors: [{ status: 400, contentType: "application/json" }, { status: 500, contentType: "application/json" }] });
  const fastify = { ...createServerHttp(serverArchitecture, httpOptions), registration: "explicit",
    modules: Object.fromEntries(Object.keys(modules).map((id) => [id, `src/modules/${id}/register-http.ts`])), autoloadEntries: [],
    routes: fastifySeedRoutes([
      { file: "src/app/plugins/health.ts", kind: "technical", method: "GET", url: "/health", body: false, query: false,
        success: [{ status: 200, contentType: "application/json" }], errors: [] },
      { file: "src/app/plugins/health.ts", kind: "technical", method: "GET", url: "/ready", body: false, query: false,
        success: [{ status: 200, contentType: "application/json" }], errors: [{ status: 503, contentType: "application/json" }] },
      route("GET", false, 200), route("POST", true, 201),
      ...(httpOptions.openapiPublication ? [{ file: "src/app/assembly/build-app.ts", kind: "technical", method: "GET",
        url: httpOptions.openapiPublication.route, body: false, query: false, success: [], errors: [] }] : []),
    ], exposeHeadRoutes) };
  const nodeArchitecture = { ...serverArchitecture, fastify, ...(logging(apiArchitecture.logging) ? { logging: logging(apiArchitecture.logging) } : {}) };
  const clientArchitecture = defaultClientArchitecture();
  return { apiVersion, applications: {
    api: { architecture: authorOwnerArchitecture("node-server", nodeArchitecture) },
    client: { architecture: authorOwnerArchitecture("react-client", clientArchitecture, transport) },
  }, exposeHeadRoutes };
}

function validateV3(input) {
  mapping(input, "system seed", ["apiVersion", "applications", "exposeHeadRoutes"], ["apiVersion", "applications", "exposeHeadRoutes"]);
  if (input.apiVersion !== apiVersion) throw new TypeError(`Expected ${apiVersion}.`);
  if (typeof input.exposeHeadRoutes !== "boolean") throw new TypeError("system seed exposeHeadRoutes must be boolean.");
  mapping(input.applications, "system seed applications", applicationIds, applicationIds);
  for (const id of applicationIds) {
    mapping(input.applications[id], `system seed applications.${id}`, ["architecture"], ["architecture"]);
    const profile = id === "api" ? "node-server" : "react-client";
    const issues = validateDeclarations(ownerArchitectureSchemas[profile], input.applications[id].architecture);
    if (issues.length) throw new TypeError(`Invalid ${id} architecture ${issues[0].field}: ${issues[0].message}`);
  }
  const api = projectOwnerArchitecture("node-server", input.applications.api.architecture).architecture;
  const client = projectOwnerArchitecture("react-client", input.applications.client.architecture);
  if (!api.modules.notes || !Object.hasOwn(api.modules.notes, "storage")) throw new TypeError("The Notes system requires explicit notes storage in applications.api.architecture.modules.notes.decisions.storage.");
  if (!api.fastify) throw new TypeError("The Notes system requires applications.api.architecture.extensions.http.");
  if (!client.transport || client.transport.api !== "api" || !["proxy", "cors"].includes(client.transport.mode)) {
    throw new TypeError("system seed client architecture.decisions.transport must target api and use proxy or cors mode.");
  }
  if (client.transport.mode === "cors" && api.fastify.options.cors === null) {
    throw new TypeError("direct CORS transport requires an explicitly enabled HTTP CORS option.");
  }
  if (Object.keys(client.architecture.features ?? {}).join("\0") !== "notes") {
    throw new TypeError("The Notes system renderer supports exactly the notes client unit.");
  }
  const modules = Object.fromEntries(Object.entries(api.modules).map(([id, module]) => [id, {
    portsAndAdapters: module.portsAndAdapters,
    ...(module.portsAndAdaptersLayout === undefined ? {} : { portsAndAdaptersLayout: module.portsAndAdaptersLayout }),
    ...(module.storage === undefined ? {} : { storage: module.storage }),
  }]));
  const expectedDesign = canonicalizeLegacy({ applications: {
    api: { architecture: { fastify: { options: api.fastify.options }, ...(api.logging ? { logging: api.logging } : {}) } },
    client: { transport: client.transport },
  }, modules, exposeHeadRoutes: input.exposeHeadRoutes });
  const expectedApi = projectOwnerArchitecture("node-server", expectedDesign.applications.api.architecture).architecture;
  expectedApi.fastify.modules = api.fastify.modules;
  if (api.schedule) expectedApi.schedule = api.schedule;
  if (api.workers) expectedApi.workers = api.workers;
  if (canonicalJson(api) !== canonicalJson(expectedApi)) {
    throw new TypeError("The Notes system renderer supports the canonical module-layered Node layout, its declared runtime options and background processes, and the stock HTTP routes.");
  }
  return structuredClone(input);
}

/** Proposal convenience accepts current historical controls and emits the canonical v3 owner form. */
export function createSystemSeedDesign(options = {}) {
  if (options?.apiVersion === apiVersion) return validateV3(options);
  const apiArchitecture = options?.applications?.api?.architecture;
  const clientArchitecture = options?.applications?.client?.architecture;
  const authoredApi = apiArchitecture?.profile === "module-layered" && apiArchitecture.modules && apiArchitecture.extensions && apiArchitecture.decisions;
  const authoredClient = clientArchitecture?.profile === "feature-layered" && clientArchitecture.features && clientArchitecture.extensions && clientArchitecture.decisions;
  if (authoredApi || authoredClient) {
    return validateV3({ apiVersion, exposeHeadRoutes: options.exposeHeadRoutes ?? true,
      applications: options.applications });
  }
  return validateV3(canonicalizeLegacy(options));
}

/** Accept current canonical v3 and historical v2 records; reject the removed integration-flag format. */
export function normalizeSystemSeedDesign(input) {
  if (input?.apiVersion === apiVersion) return validateV3(input);
  if (input?.apiVersion === historicalApiVersion) return validateV3(canonicalizeLegacy(input, true));
  if (typeof input?.apiVersion === "string" && input.apiVersion.startsWith("monoatlas.system-seed-design/")) {
    throw new TypeError(`Expected ${apiVersion} or ${historicalApiVersion}; unsupported system seed design ${input.apiVersion}.`);
  }
  throw new TypeError(`Expected ${apiVersion} or ${historicalApiVersion}.`);
}

/** Private profile projection consumed by the Notes runtime generator. */
export function projectSystemSeedDesign(input) {
  const design = normalizeSystemSeedDesign(input);
  const apiArchitecture = projectOwnerArchitecture("node-server", design.applications.api.architecture).architecture;
  validateSeedHttpEntries(apiArchitecture);
  const clientProjection = projectOwnerArchitecture("react-client", design.applications.client.architecture);
  return { apiVersion: historicalApiVersion,
    applications: { api: { architecture: { fastify: { options: apiArchitecture.fastify.options },
      ...(apiArchitecture.logging ? { logging: apiArchitecture.logging } : {}) } }, client: { transport: clientProjection.transport } },
    modules: apiArchitecture.modules, exposeHeadRoutes: design.exposeHeadRoutes,
    apiArchitecture, clientArchitecture: clientProjection.architecture };
}
