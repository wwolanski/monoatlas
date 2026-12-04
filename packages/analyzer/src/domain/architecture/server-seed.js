const DESIGN_API_VERSION = "repoatlas.server-seed-design/v1";
const OPTION_KEYS = ["applicationId", "root", "units", "starters", "example", "registration", "http", "schedule", "workers"];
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
    closedRecord(module, `${label}.modules.${unit}`, ["portsAndAdapters"], ["portsAndAdapters"]);
    if (typeof module.portsAndAdapters !== "boolean") throw new TypeError(`${label}.modules.${unit}.portsAndAdapters must be boolean.`);

    return [unit, { portsAndAdapters: module.portsAndAdapters }];
  }));
}

function normalizeOptions(value, label, { requireAll = false } = {}) {
  closedRecord(value, label, [...(requireAll ? DESIGN_KEYS : OPTION_KEYS), "modules", "exposeHeadRoutes"],
    requireAll ? DESIGN_KEYS : []);
  if (requireAll && value.apiVersion !== DESIGN_API_VERSION) {
    throw new TypeError(`Expected ${DESIGN_API_VERSION}.`);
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
  if (Object.hasOwn(value, "exposeHeadRoutes")) {
    if (typeof value.exposeHeadRoutes !== "boolean") throw new TypeError(`${label}.exposeHeadRoutes must be boolean.`);
    normalized.exposeHeadRoutes = value.exposeHeadRoutes;
  }
  if (Object.hasOwn(value, "modules")) {
    normalized.modules = normalizeSeedModules(value.modules, normalized.units, label);
  }
  return normalized;
}

/** Create a closed, portable declaration for a Node server seed. */
export function createServerSeedDesign(options = {}) {
  return { apiVersion: DESIGN_API_VERSION, ...normalizeOptions(options, "server seed options") };
}

/** Revalidate an imported design and return its canonical, sorted form. */
export function normalizeServerSeedDesign(input) {
  return { apiVersion: DESIGN_API_VERSION, ...normalizeOptions(input, "server seed design", { requireAll: true }) };
}

/** The TypeScript seed build emits the generated process, factory and adapter sources. */
export function validateServerSeedRuntimePaths({ fastify, schedule, workers, directories }) {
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
