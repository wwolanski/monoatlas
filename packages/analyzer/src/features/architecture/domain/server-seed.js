import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import { fastifySeedRoutes } from "#src/features/architecture/domain/fastify-config.js";
import { getDisabledHttpRuntimeOptions, validateHttpRuntimeOptions } from "#src/features/architecture/domain/http-runtime-options.js";
import { authorOwnerArchitecture, ownerArchitectureSchemas, projectOwnerArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { createServerArchitecture, validateServerArchitecture } from "#src/features/architecture/domain/server-architecture.js";
import { createServerHttp, createServerSchedule, createServerWorkers } from "#src/features/architecture/domain/server-runtime-config.js";

const DESIGN_API_VERSION = "monoatlas.server-seed-design/v2";
const HISTORICAL_DESIGN_API_VERSION = "monoatlas.server-seed-design/v1";
const OPTION_KEYS = ["applicationId", "root", "units", "starters", "example", "registration", "http", "schedule", "workers", "httpOptions"];
const DESIGN_KEYS = ["apiVersion", ...OPTION_KEYS];
const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype", "repository", "feature-template"]);
const RESERVED_PATHS = new Set([".git", "node_modules", "dist", "coverage"]);
const lexical = (left, right) => left < right ? -1 : left > right ? 1 : 0;

function closedRecord(value, label, allowed, required = []) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be a plain object.`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${label} must be a plain object.`);
  }
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !allowed.includes(key)) {
      throw new TypeError(`Unknown ${label} field "${String(key)}".`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError(`${label}.${key} must be an enumerable data field.`);
    }
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) throw new TypeError(`${label} requires "${key}".`);
  }
}

function identifier(value, label) {
  if (typeof value !== "string" || !/^[a-z][a-z0-9-]*$/.test(value) || RESERVED_IDS.has(value)) {
    throw new TypeError(`${label} must be a lowercase kebab-case identifier.`);
  }
  return value;
}

function repositoryPath(value, label) {
  if (typeof value !== "string" || value.length === 0 || value.startsWith("/") || value.endsWith("/") || value.includes("\\")) {
    throw new TypeError(`${label} must be a normalized repository-relative path.`);
  }
  const parts = value.split("/");
  if (parts.some((part) => !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(part) || RESERVED_PATHS.has(part))) {
    throw new TypeError(`${label} must not contain traversal or reserved path segments.`);
  }
  return value;
}

function units(value) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || Reflect.ownKeys(value).length !== value.length + 1 ||
      !value.every((unit) => typeof unit === "string")) {
    throw new TypeError("units must be a dense array of module identifiers.");
  }
  const result = value.map((unit) => {
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(unit) || RESERVED_IDS.has(unit)) {
      throw new TypeError("units entries must be valid module identifiers.");
    }
    return unit;
  });
  if (new Set(result).size !== result.length) throw new TypeError("units cannot contain duplicates.");
  return result.sort(lexical);
}

export function normalizeSeedModules(modules, unitIds, label) {
  const declared = units(unitIds);
  closedRecord(modules, `${label}.modules`, declared, declared);
  return Object.fromEntries(declared.map((unit) => {
    const module = modules[unit];
    closedRecord(module, `${label}.modules.${unit}`, ["portsAndAdapters", "portsAndAdaptersLayout", "storage"], ["portsAndAdapters"]);
    if (typeof module.portsAndAdapters !== "boolean") throw new TypeError(`${label}.modules.${unit}.portsAndAdapters must be boolean.`);
    if (Object.hasOwn(module, "portsAndAdaptersLayout") && !["flat", "directional"].includes(module.portsAndAdaptersLayout)) {
      throw new TypeError(`${label}.modules.${unit}.portsAndAdaptersLayout must be flat or directional.`);
    }
    if (Object.hasOwn(module, "portsAndAdaptersLayout") && !module.portsAndAdapters) {
      throw new TypeError(`${label}.modules.${unit}.portsAndAdaptersLayout requires portsAndAdapters to be enabled.`);
    }
    if (Object.hasOwn(module, "storage") && !["memory", "postgres"].includes(module.storage)) {
      throw new TypeError(`${label}.modules.${unit}.storage must be memory or postgres.`);
    }
    return [unit, { portsAndAdapters: module.portsAndAdapters,
      ...(Object.hasOwn(module, "portsAndAdaptersLayout") ? { portsAndAdaptersLayout: module.portsAndAdaptersLayout } : {}),
      ...(Object.hasOwn(module, "storage") ? { storage: module.storage } : {}) }];
  }));
}

function normalizeOptions(value, label, { requireAll = false } = {}) {
  closedRecord(value, label, [...(requireAll ? DESIGN_KEYS : OPTION_KEYS), "modules", "exposeHeadRoutes"],
    requireAll ? DESIGN_KEYS : []);
  if (requireAll && value.apiVersion !== HISTORICAL_DESIGN_API_VERSION) {
    throw new TypeError(`Expected ${HISTORICAL_DESIGN_API_VERSION}.`);
  }
  const defaults = {
    applicationId: "api",
    root: "server",
    units: [],
    starters: true,
    example: false,
    registration: "explicit",
    http: true,
    schedule: false,
    workers: false,
    httpOptions: { ...getDisabledHttpRuntimeOptions(), openapiExport: { artifact: "dist/openapi.json" } },
  };
  const field = (key) => Object.hasOwn(value, key) ? value[key] : defaults[key];
  const normalized = {
    applicationId: identifier(field("applicationId"), `${label}.applicationId`),
    root: repositoryPath(field("root"), `${label}.root`),
    units: units(field("units")),
    starters: field("starters"),
    example: field("example"),
    registration: field("registration"),
    http: field("http"),
    schedule: field("schedule"),
    workers: field("workers"),
    httpOptions: structuredClone(field("httpOptions")),
  };
  for (const key of ["starters", "example", "http", "schedule", "workers"]) {
    if (typeof normalized[key] !== "boolean") throw new TypeError(`${label}.${key} must be a boolean.`);
  }
  if (normalized.example) {
    if (!normalized.http) throw new TypeError(`${label}.example requires HTTP.`);
    if (normalized.units.length === 0) throw new TypeError(`${label}.example requires at least one declared unit.`);
  }
  if (!new Set(["explicit", "autoload"]).has(normalized.registration)) {
    throw new TypeError(`${label}.registration must be "explicit" or "autoload".`);
  }
  const optionIssues = validateHttpRuntimeOptions(normalized.httpOptions, `${label}.httpOptions`);
  if (optionIssues.length) throw new TypeError(`${label}.${optionIssues[0].field}: ${optionIssues[0].message}`);
  if (Object.hasOwn(value, "exposeHeadRoutes")) {
    if (typeof value.exposeHeadRoutes !== "boolean") throw new TypeError(`${label}.exposeHeadRoutes must be boolean.`);
    normalized.exposeHeadRoutes = value.exposeHeadRoutes;
  }
  if (Object.hasOwn(value, "modules")) {
    normalized.modules = normalizeSeedModules(value.modules, normalized.units, label);
  }
  return normalized;
}

function buildArchitecture(design) {
  const architecture = createServerArchitecture({ units: design.units, modules: design.modules });
  if (design.http) {
    const firstUnit = design.units[0];
    const route = (file, kind, method, url, body, query, success, errors = []) => ({ file, kind, method, url, body, query, success, errors });
    const routes = [route("src/app/plugins/health.ts", "technical", "GET", "/health", false, false,
      [{ status: 200, contentType: "application/json" }])];
    if (design.example) routes.push(route(`src/modules/${firstUnit}/presentation/http/example-route.ts`, "business", "POST", "/examples/:exampleId", true, true,
      [{ status: 201, contentType: "application/json" }], [{ status: 400, contentType: "application/json" },
        { status: 413, contentType: "application/json" }, { status: 415, contentType: "application/json" }]));
    if (design.httpOptions.openapiPublication) routes.push(route("src/app/assembly/build-app.ts", "technical", "GET",
      design.httpOptions.openapiPublication.route, false, false, []));
    const fastify = { ...createServerHttp(architecture, design.httpOptions), registration: design.registration,
      modules: Object.fromEntries(design.units.map((unit) => [unit, `src/modules/${unit}/register-http.ts`])),
      autoloadEntries: design.registration === "autoload"
        ? ["src/app/plugins/health.ts", ...(design.units.length ? ["src/modules/*/register-http.ts"] : [])] : [],
      routes: fastifySeedRoutes(routes, design.exposeHeadRoutes ?? true) };
    architecture.fastify = fastify;
  }
  if (design.schedule) {
    const schedule = createServerSchedule(architecture);
    if (design.units.length) schedule.jobs = [{ id: "example-maintenance",
      handler: { module: design.units[0], export: "runScheduledExample" }, schedule: { everyMs: 60_000 } }];
    architecture.schedule = schedule;
  }
  if (design.workers) {
    const workers = createServerWorkers(architecture);
    if (design.units.length) {
      workers.queues = ["example-messages"];
      workers.consumers = [{ id: "example-message-consumer", queue: "example-messages",
        handler: { module: design.units[0], export: "handleExampleMessage" } }];
    }
    architecture.workers = workers;
  }
  return architecture;
}

/** Create a closed canonical declaration for a Node server seed. */
export function createServerSeedDesign(options = {}) {
  if (options?.apiVersion === DESIGN_API_VERSION) return normalizeServerSeedDesign(options);
  if (options?.architecture) {
    closedRecord(options, "server seed options", ["applicationId", "root", "starters", "example", "exposeHeadRoutes", "architecture"]);
    return normalizeServerSeedDesign({ apiVersion: DESIGN_API_VERSION, applicationId: options.applicationId ?? "api",
      root: options.root ?? "server", starters: options.starters ?? true, example: options.example ?? false,
      exposeHeadRoutes: options.exposeHeadRoutes ?? true, architecture: options.architecture });
  }
  const design = normalizeOptions(options, "server seed options");
  const architecture = buildArchitecture(design);
  const issues = validateServerArchitecture(architecture, design.units);
  if (issues.length) throw new TypeError(`Invalid server seed architecture ${issues[0].field}: ${issues[0].message}`);
  return { apiVersion: DESIGN_API_VERSION, applicationId: design.applicationId, root: design.root,
    starters: design.starters, example: design.example, exposeHeadRoutes: design.exposeHeadRoutes ?? true,
    architecture: authorOwnerArchitecture("node-server", architecture) };
}

/** Revalidate an imported seed design and return its canonical, sorted form. */
export function normalizeServerSeedDesign(input) {
  if (input?.apiVersion === HISTORICAL_DESIGN_API_VERSION) {
    const legacy = normalizeOptions(input, "historical server seed design", { requireAll: true });
    const options = Object.fromEntries(Object.entries(legacy).filter(([key]) => key !== "apiVersion"));
    return createServerSeedDesign(options);
  }
  closedRecord(input, "server seed design", ["apiVersion", "applicationId", "root", "starters", "example", "exposeHeadRoutes", "architecture"],
    ["apiVersion", "applicationId", "root", "starters", "example", "exposeHeadRoutes", "architecture"]);
  if (input.apiVersion !== DESIGN_API_VERSION) throw new TypeError(`Expected ${DESIGN_API_VERSION}.`);
  const architectureIssues = validateDeclarations(ownerArchitectureSchemas["node-server"], input.architecture);
  if (architectureIssues.length) throw new TypeError(`Invalid server seed architecture ${architectureIssues[0].field}: ${architectureIssues[0].message}`);
  for (const [field, value] of [["applicationId", input.applicationId], ["root", input.root]]) {
    if (field === "applicationId") identifier(value, `server seed design.${field}`);
    else repositoryPath(value, `server seed design.${field}`);
  }
  for (const field of ["starters", "example", "exposeHeadRoutes"]) if (typeof input[field] !== "boolean") {
    throw new TypeError(`server seed design.${field} must be a boolean.`);
  }
  const architecture = projectOwnerArchitecture("node-server", input.architecture).architecture;
  const modules = architecture.modules;
  const unitIds = Object.keys(modules).sort(lexical);
  const issues = validateServerArchitecture(architecture, unitIds);
  if (issues.length) throw new TypeError(`Invalid server seed architecture ${issues[0].field}: ${issues[0].message}`);
  if (input.example && (!architecture.fastify || !unitIds.length || !architecture.fastify.routes.some(({ kind }) => kind === "business"))) {
    throw new TypeError("server seed design.example requires a declared business HTTP route and module.");
  }
  return { apiVersion: DESIGN_API_VERSION, applicationId: input.applicationId, root: input.root, starters: input.starters,
    example: input.example, exposeHeadRoutes: input.exposeHeadRoutes, architecture: authorOwnerArchitecture("node-server", architecture) };
}

/** Private profile projection consumed by the TypeScript Node renderer. */
export function projectServerSeedDesign(input) {
  const design = normalizeServerSeedDesign(input);
  const architecture = projectOwnerArchitecture("node-server", design.architecture).architecture;
  const fastify = architecture.fastify;
  return { apiVersion: HISTORICAL_DESIGN_API_VERSION, applicationId: design.applicationId, root: design.root,
    units: Object.keys(architecture.modules).sort(lexical), modules: architecture.modules, starters: design.starters, example: design.example,
    registration: fastify?.registration ?? "explicit", http: Boolean(fastify), schedule: Boolean(architecture.schedule),
    workers: Boolean(architecture.workers), httpOptions: fastify?.options ?? { ...getDisabledHttpRuntimeOptions() },
    exposeHeadRoutes: design.exposeHeadRoutes, architecture };
}

/** The TypeScript seed build emits the generated process, factory and adapter sources. */
export function validateServerSeedRuntimePaths({ fastify, logging, schedule, workers, directories }) {
  validateSeedHttpEntries({ fastify, logging });
  const adapter = workers?.adapter.kind === "custom" ? workers.adapter : null;
  const files = [fastify?.entry.file, schedule?.bootstrap.file, workers?.bootstrap.file, adapter?.file].filter(Boolean);
  for (const file of files) repositoryPath(file, "Server seed runtime file");
  if (files.some((file) => !file.endsWith(".ts") || file.endsWith(".d.ts"))) {
    throw new TypeError("Server seed source uses .ts for factory, process and custom adapter files.");
  }
  if (fastify && !fastify.entry.file.startsWith(`${directories.assembly}/`)) {
    throw new TypeError("The server seed places the HTTP factory in the declared assembly directory.");
  }
}

export function validateSeedHttpEntries({ fastify, logging }) {
  const exporter = fastify?.options?.openapiExport?.entry;
  if (exporter && (exporter.file !== fastify.entry.file || exporter.export !== fastify.entry.export)) {
    throw new TypeError("The generated OpenAPI script uses the application factory. Declare a separate entry after authoring its exporter.");
  }
  if (logging?.bootstrap) {
    throw new TypeError("The seed configures request logging directly in the generated factory. Declare a bootstrap after authoring its invocation.");
  }
}
