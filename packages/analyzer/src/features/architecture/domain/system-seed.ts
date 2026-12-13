import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import { fastifySeedRoutes } from "#src/features/architecture/domain/fastify-config.js";
import { getDisabledHttpRuntimeOptions, validateHttpRuntimeOptions } from "#src/features/architecture/domain/http-runtime-options.js";
import type { ExplicitArchitecture } from "#src/features/architecture/domain/model.js";
import type { AuthoredClientArchitecture, AuthoredServerArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { authorOwnerArchitecture, ownerArchitectureSchemas, projectOwnerArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { materializeRepositoryTooling } from "#src/features/architecture/domain/repository-configuration.js";
import type { FastifyRuntimeOptions, ServerArchitectureConfig } from "#src/features/architecture/domain/repository-model.js";
import { createServerArchitecture } from "#src/features/architecture/domain/server-architecture.js";
import { createServerHttp } from "#src/features/architecture/domain/server-runtime-config.js";
import { normalizeSeedModules, validateSeedHttpEntries } from "#src/features/architecture/domain/server-seed.js";

export interface SystemSeedDesign {
  readonly applications: {
    readonly api: { readonly architecture: AuthoredServerArchitecture };
    readonly client: { readonly architecture: AuthoredClientArchitecture };
  };
  readonly exposeHeadRoutes: boolean;
  readonly apiVersion: "monoatlas.system-seed-design/v3";
}

const apiVersion = "monoatlas.system-seed-design/v3";
const historicalApiVersion = "monoatlas.system-seed-design/v2";
const applicationIds = ["api", "client"] as const;

function mapping(value: unknown, label: string, allowed: readonly string[], required: readonly string[] = []): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      ![Object.prototype, null].includes(Reflect.getPrototypeOf(value))) throw new TypeError(`${label} must be a plain object.`);
  for (const key of Reflect.ownKeys(value)) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !allowed.includes(key) || !field?.enumerable || !Object.hasOwn(field, "value")) {
      throw new TypeError(`Unknown or non-data ${label} field ${String(key)}.`);
    }
  }
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError(`${label} requires ${key}.`);
}

function defaultClientArchitecture() {
  return materializeRepositoryTooling({ architecture: {
    extensions: { "backend-integration": true, "global-styles": false, "ports-and-adapters": false },
    decisions: { "http-client": "feature" }, features: { notes: { extensions: { "ports-and-adapters": false } } },
  } }, { featureNames: ["notes"] }).architecture!;
}

function defaultOptions() {
  return { httpOptions: { ...getDisabledHttpRuntimeOptions(), openapiExport: { artifact: "openapi.json" } },
    transport: { api: "api", mode: "proxy" }, modules: { notes: { portsAndAdapters: true, storage: "memory" } },
    exposeHeadRoutes: true };
}

function logging(value: unknown) {
  if (value === undefined) return undefined;
  mapping(value, "system seed API logging", ["requests", "redact"], ["requests", "redact"]);
  if (typeof value.requests !== "boolean" || !Array.isArray(value.redact) || !value.redact.every((entry) => typeof entry === "string")) {
    throw new TypeError("system seed API logging requires a boolean requests value and a string redact array.");
  }
  return structuredClone(value) as ServerArchitectureConfig["logging"];
}

function canonicalizeLegacy(input: unknown, complete = false): SystemSeedDesign {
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
  const httpOptions = structuredClone(Object.hasOwn(declaredHttp, "options") ? declaredHttp.options : defaults.httpOptions) as FastifyRuntimeOptions;
  const optionIssues = validateHttpRuntimeOptions(httpOptions, "applications.api.architecture.fastify.options");
  if (optionIssues.length) throw new TypeError(`${optionIssues[0].field}: ${optionIssues[0].message}`);
  const client = Object.hasOwn(applications, "client") ? applications.client : {};
  mapping(client, "historical system seed applications.client", ["transport"], complete ? ["transport"] : []);
  const transport = structuredClone(Object.hasOwn(client, "transport") ? client.transport : defaults.transport);
  mapping(transport, "system seed client transport", ["api", "mode"], ["api", "mode"]);
  if (transport.api !== "api" || (transport.mode !== "proxy" && transport.mode !== "cors")) {
    throw new TypeError("system seed client transport must target api and use proxy or cors mode.");
  }
  const modules: Record<string, { portsAndAdapters: boolean; storage?: "memory" | "postgres" }> = Object.hasOwn(input, "modules")
    ? normalizeSeedModules(input.modules, Object.keys(input.modules ?? {}), "system seed") : structuredClone(defaults.modules) as ServerArchitectureConfig["modules"];
  if (!Object.hasOwn(modules, "notes")) throw new TypeError("The Notes system requires its notes module.");
  if (complete && !Object.hasOwn((input.modules as ServerArchitectureConfig["modules"]).notes, "storage")) throw new TypeError("system seed modules.notes.storage is required.");
  if (!Object.hasOwn(modules.notes, "storage")) modules.notes.storage = "memory";
  const exposeHeadRoutes = input.exposeHeadRoutes ?? true;
  if (typeof exposeHeadRoutes !== "boolean") throw new TypeError("system seed exposeHeadRoutes must be boolean.");

  const serverArchitecture = createServerArchitecture({ units: Object.keys(modules), modules });
  const route = (method: "GET" | "POST", body: boolean, success: number) => ({ file: "src/modules/notes/presentation/http/notes-routes.ts", kind: "business" as const,
    method, url: "/api/v1/notes", body, query: false, success: [{ status: success, contentType: "application/json" }],
    errors: [{ status: 400, contentType: "application/json" }, { status: 500, contentType: "application/json" }] });
  const fastify = { ...createServerHttp(serverArchitecture, httpOptions), registration: "explicit" as const,
    modules: Object.fromEntries(Object.keys(modules).map((id) => [id, `src/modules/${id}/register-http.ts`])), autoloadEntries: [],
    routes: fastifySeedRoutes([
      { file: "src/app/plugins/health.ts", kind: "technical", method: "GET", url: "/health", body: false, query: false,
        success: [{ status: 200, contentType: "application/json" }], errors: [] },
      { file: "src/app/plugins/health.ts", kind: "technical", method: "GET", url: "/ready", body: false, query: false,
        success: [{ status: 200, contentType: "application/json" }], errors: [{ status: 503, contentType: "application/json" }] },
      route("GET", false, 200), route("POST", true, 201),
      ...(httpOptions.openapiPublication ? [{ file: "src/app/assembly/build-app.ts", kind: "technical" as const, method: "GET" as const,
        url: httpOptions.openapiPublication.route, body: false, query: false, success: [], errors: [] }] : []),
    ], exposeHeadRoutes) };
  const nodeArchitecture = { ...serverArchitecture, fastify, ...(logging(apiArchitecture.logging) ? { logging: logging(apiArchitecture.logging) } : {}) };
  const clientArchitecture = defaultClientArchitecture();
  return { apiVersion, applications: {
    api: { architecture: authorOwnerArchitecture("node-server", nodeArchitecture) },
    client: { architecture: authorOwnerArchitecture("react-client", clientArchitecture, { api: transport.api, mode: transport.mode }) },
  }, exposeHeadRoutes };
}

function validateV3(input: unknown): SystemSeedDesign {
  mapping(input, "system seed", ["apiVersion", "applications", "exposeHeadRoutes"], ["apiVersion", "applications", "exposeHeadRoutes"]);
  if (input.apiVersion !== apiVersion) throw new TypeError(`Expected ${apiVersion}.`);
  if (typeof input.exposeHeadRoutes !== "boolean") throw new TypeError("system seed exposeHeadRoutes must be boolean.");
  mapping(input.applications, "system seed applications", applicationIds, applicationIds);
  for (const id of applicationIds) {
    const application = input.applications[id];
    mapping(application, `system seed applications.${id}`, ["architecture"], ["architecture"]);
    const profile = id === "api" ? "node-server" : "react-client";
    const issues = validateDeclarations(ownerArchitectureSchemas[profile], application.architecture);
    if (issues.length) throw new TypeError(`Invalid ${id} architecture ${issues[0].field}: ${issues[0].message}`);
  }
  const design: SystemSeedDesign = { apiVersion, exposeHeadRoutes: input.exposeHeadRoutes, applications: input.applications as SystemSeedDesign["applications"] };
  const api = projectOwnerArchitecture("node-server", design.applications.api.architecture).architecture;
  const client = projectOwnerArchitecture("react-client", design.applications.client.architecture);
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
  Object.assign(expectedApi.fastify!, { modules: api.fastify.modules });
  if (api.schedule) Object.assign(expectedApi, { schedule: api.schedule });
  if (api.workers) Object.assign(expectedApi, { workers: api.workers });
  if (canonicalJson(api) !== canonicalJson(expectedApi)) {
    throw new TypeError("The Notes system renderer supports the canonical module-layered Node layout, its declared runtime options and background processes, and the stock HTTP routes.");
  }
  return structuredClone(design);
}

/** Proposal convenience accepts current historical controls and emits the canonical v3 owner form. */
export function createSystemSeedDesign(options: { apiVersion?: string; exposeHeadRoutes?: boolean; applications?: { api?: { architecture?: object }; client?: { architecture?: object; transport?: object } }; modules?: object } = {}): SystemSeedDesign {
  if (options?.apiVersion === apiVersion) return validateV3(options);
  const apiArchitecture = options?.applications?.api?.architecture as Partial<AuthoredServerArchitecture> | undefined;
  const clientArchitecture = options?.applications?.client?.architecture as Partial<AuthoredClientArchitecture> | undefined;
  const authoredApi = apiArchitecture?.profile === "module-layered" && apiArchitecture.modules && apiArchitecture.extensions && apiArchitecture.decisions;
  const authoredClient = clientArchitecture?.profile === "feature-layered" && clientArchitecture.features && clientArchitecture.extensions && clientArchitecture.decisions;
  if (authoredApi || authoredClient) {
    return validateV3({ apiVersion, exposeHeadRoutes: options.exposeHeadRoutes ?? true,
      applications: options.applications });
  }
  return validateV3(canonicalizeLegacy(options));
}

/** Accept current canonical v3 and historical v2 records; reject the removed integration-flag format. */
export function normalizeSystemSeedDesign(input: unknown): SystemSeedDesign {
  if (!input || typeof input !== "object" || !("apiVersion" in input)) throw new TypeError(`Expected ${apiVersion} or ${historicalApiVersion}.`);
  if (input?.apiVersion === apiVersion) return validateV3(input);
  if (input?.apiVersion === historicalApiVersion) return validateV3(canonicalizeLegacy(input, true));
  if (typeof input?.apiVersion === "string" && input.apiVersion.startsWith("monoatlas.system-seed-design/")) {
    throw new TypeError(`Expected ${apiVersion} or ${historicalApiVersion}; unsupported system seed design ${input.apiVersion}.`);
  }
  throw new TypeError(`Expected ${apiVersion} or ${historicalApiVersion}.`);
}

/** Private profile projection consumed by the Notes runtime generator. */
export function projectSystemSeedDesign(input: unknown): {
  apiVersion: typeof historicalApiVersion;
  applications: {
    api: { architecture: { fastify: { options: FastifyRuntimeOptions }; logging?: ServerArchitectureConfig["logging"] } };
    client: { transport: { readonly api: string; readonly mode: "proxy" | "cors" } };
  };
  modules: ServerArchitectureConfig["modules"];
  exposeHeadRoutes: boolean;
  apiArchitecture: ServerArchitectureConfig;
  clientArchitecture: ExplicitArchitecture;
} {
  const design = normalizeSystemSeedDesign(input);
  const apiArchitecture = projectOwnerArchitecture("node-server", design.applications.api.architecture).architecture;
  validateSeedHttpEntries(apiArchitecture);
  const clientProjection = projectOwnerArchitecture("react-client", design.applications.client.architecture);
  if (!clientProjection.transport) throw new TypeError("The Notes system requires a client transport targeting api.");
  return { apiVersion: historicalApiVersion,
    applications: { api: { architecture: { fastify: { options: apiArchitecture.fastify!.options },
      ...(apiArchitecture.logging ? { logging: apiArchitecture.logging } : {}) } }, client: { transport: clientProjection.transport } },
    modules: apiArchitecture.modules, exposeHeadRoutes: design.exposeHeadRoutes,
    apiArchitecture, clientArchitecture: clientProjection.architecture };
}
