import { fastifyConfigSchema, validateFastifyConfig } from "#src/domain/architecture/fastify-config.js";
import { scheduleConfigSchema, workersConfigSchema, validateRuntimeConfig } from "#src/domain/architecture/server-runtime-config.js";

/** Explicit server proposal. Readers validate it; they never supply these values. */
export function createServerArchitecture({ units = [], portsAndAdapters = true, modules = {}, entries = {} } = {}) {
  return { profile: "module-layered", version: 1,
    directories: { source: "src", units: "src/modules", tests: "tests", shared: "src/shared",
      bootstrap: "src/app/bootstrap", assembly: "src/app/assembly", plugins: "src/app/plugins" },
    layers: { domain: "domain", application: "application", infrastructure: "infrastructure",
      composition: "composition", presentation: "presentation" },
    modules: Object.fromEntries(units.map((id) => [id, {
      portsAndAdapters: modules[id]?.portsAndAdapters ?? portsAndAdapters,
      ...(modules[id]?.storage === undefined ? {} : { storage: modules[id].storage }),
    }])),
    entries: { public: entries.public ?? "index.ts" } };
}

const text = { type: "string", minLength: 1 };
const object = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const paths = (keys) => object(Object.fromEntries(keys.map((key) => [key, text])));
const moduleSchema = object({ portsAndAdapters: { type: "boolean" } });
moduleSchema.properties.storage = { enum: ["memory", "postgres"] };
export const serverArchitectureSchema = object({ profile: { const: "module-layered" }, version: { const: 1 },
  directories: paths(["source", "units", "tests", "shared", "bootstrap", "assembly", "plugins"]),
  layers: paths(["domain", "application", "infrastructure", "composition", "presentation"]),
  modules: { type: "object", additionalProperties: moduleSchema },
  entries: paths(["public"]),
});
serverArchitectureSchema.properties.fastify = fastifyConfigSchema;
serverArchitectureSchema.properties.logging = object({ requests: { type: "boolean" }, redact: { type: "array", uniqueItems: true, items: text } });
serverArchitectureSchema.properties.logging.properties.bootstrap = text;
serverArchitectureSchema.properties.schedule = scheduleConfigSchema;
serverArchitectureSchema.properties.workers = workersConfigSchema;

export const serverPathInside = (parent, child) => typeof child === "string" && typeof parent === "string" &&
  (child === parent || (parent === "."
    ? child.length > 0 && !child.startsWith("/") && !child.split("/").some((part) => part === "." || part === "..")
    : child.startsWith(`${parent}/`)));
const joinServerPath = (parent, child) => parent === "." ? child : `${parent}/${child}`;
const normalized = (value) => typeof value === "string" && value.length > 0 &&
  !/[\\:*?{}\u005B\u005D]/.test(value) && value.split("/").every((part) => part && part !== "." && part !== ".." && !part.startsWith(".") && !["node_modules", "dist", "coverage"].includes(part));
const overlaps = (left, right) => serverPathInside(left, right) || serverPathInside(right, left);

/** Semantic validation following structural validation; no filesystem observations. */
export function validateServerArchitecture(architecture, units) {
  const issues = [];
  const issue = (field, message) => issues.push({ field: `architecture.${field}`, code: "invalid-server-architecture", message });
  if (!architecture || architecture.profile !== "module-layered") {
    issue("profile", "Node server requires an explicit module-layered architecture."); return issues;
  }
  for (const group of ["directories", "layers", "entries"]) for (const [key, value] of Object.entries(architecture[group])) {
    if (!normalized(value)) issue(`${group}.${key}`, "Use a normalized relative path without traversal or glob segments.");
  }
  const dirs = architecture.directories;
  for (const key of ["units", "shared", "bootstrap", "assembly", "plugins"]) {
    if (!serverPathInside(dirs.source, dirs[key]) || dirs[key] === dirs.source) issue(`directories.${key}`, "This role must be strictly inside the source root.");
  }
  const disjoint = (entries, field) => {
    for (let index = 0; index < entries.length; index += 1) for (const [key, value] of entries.slice(index + 1)) {
      const [left, path] = entries[index];
      if (overlaps(path, value)) issue(`${field}.${key}`, `Role paths ${left} and ${key} must not overlap.`);
    }
  };
  disjoint(Object.entries(dirs).filter(([key]) => key !== "source"), "directories");
  disjoint(Object.entries(architecture.layers), "layers");
  if (units.some((id) => !Object.hasOwn(architecture.modules, id)) ||
      Object.keys(architecture.modules).some((id) => !units.includes(id))) issue("modules", "Declare portsAndAdapters for every owned module, and only declared modules.");
  if (architecture.logging?.requests && !architecture.fastify) issue("logging.requests", "Enable HTTP before configuring request logging.");
  const loggingBootstrap = architecture.logging?.bootstrap;
  if (loggingBootstrap !== undefined && (!normalized(loggingBootstrap) || !/\.[cm]?[jt]s$/.test(loggingBootstrap) ||
      /\.d\.[cm]?ts$/i.test(loggingBootstrap) ||
      !serverPathInside(dirs.bootstrap, loggingBootstrap) || loggingBootstrap === dirs.bootstrap)) {
    issue("logging.bootstrap", "Declare a concrete source file inside the application bootstrap directory.");
  }
  if (Object.values(architecture.layers).some((layer) => overlaps(layer, architecture.entries.public))) {
    issue("entries.public", "The public entry must be a root-level file outside private layer directories.");
  }
  if (architecture.entries.public.includes("/")) issue("entries.public", "The public entry must be a root-level file name.");
  if (!/\.[cm]?[jt]s$/.test(architecture.entries.public)) issue("entries.public", "The public entry must be a concrete JavaScript or TypeScript file.");
  if (architecture.entries.public === "register-http.ts") issue("entries.public", "register-http.ts is reserved for application HTTP registration.");
  for (const [layer, path] of Object.entries(architecture.layers)) {
    if (serverPathInside("register-http.ts", path)) issue(`layers.${layer}`, "Keep layer directories separate from the reserved register-http.ts entry.");
  }
  return [...issues, ...validateFastifyConfig(architecture, units), ...validateRuntimeConfig(architecture, units)];
}

/** Role resolution is shared by inspection, graph evaluation and port observation. */
export function resolveServerLocation(app, path) {
  const unit = app.units.find((entry) => serverPathInside(entry.path, path));
  if (unit) {
    const role = Object.entries(app.roles).find(([, directory]) => serverPathInside(`${unit.path}/${directory}`, path))?.[0] ?? null;
    const entryRole = path === `${unit.path}/${app.architecture.entries.public}` ? "public" :
      path === `${unit.path}/register-http.ts` ? "http-registration" : null;
    return { unit, role, entryRole, portsAndAdapters: app.architecture.modules[unit.id].portsAndAdapters,
      isPort: serverPathInside(`${unit.path}/${app.roles.application}/ports`, path),
      isAdapter: serverPathInside(`${unit.path}/${app.roles.infrastructure}/adapters`, path),
      technical: ["api", "storage"].some((part) => serverPathInside(`${unit.path}/${app.roles.infrastructure}/${part}`, path)),
      path: role ? `${unit.path}/${app.roles[role]}` : unit.path };
  }
  const directory = Object.entries(app.architecture.directories).find(([key, value]) =>
    !["source", "units", "tests"].includes(key) && serverPathInside(joinServerPath(app.root, value), path));
  return { unit: null, role: directory?.[0] === "shared" ? "shared" : directory ? `app-${directory[0]}` : null,
    entryRole: null, portsAndAdapters: false, isPort: false, isAdapter: false, technical: false,
    path: directory ? joinServerPath(app.root, directory[1]) : app.root };
}

/** Directories that own repository contracts and implementations in this module. */
export function serverModuleBoundaryPaths(architecture, id, modulePath) {
  const dedicated = architecture.modules[id].portsAndAdapters;
  return {
    ports: `${modulePath}/${architecture.layers.application}${dedicated ? "/ports" : ""}`,
    adapters: `${modulePath}/${architecture.layers.infrastructure}${dedicated ? "/adapters" : ""}`,
  };
}

export function serverPortBoundaryContexts(app) {
  return app.units.filter((unit) => app.architecture.modules[unit.id].portsAndAdapters).map((unit) => {
    const { ports, adapters } = serverModuleBoundaryPaths(app.architecture, unit.id, unit.path);
    return {
      applicationId: app.id, workspaceId: app.workspaceId, unitId: unit.id,
      boundaries: [
        ...Object.entries(app.roles).map(([role, directory]) => ({ role, path: `${unit.path}/${directory}`,
          nodeId: role === "presentation" ? "module.presentation" : `feature.${role}` })),
        { nodeId: "feature.ports-dir", path: ports, role: "application" },
        { nodeId: "feature.adapters-dir", path: adapters, role: "infrastructure" },
      ],
    };
  });
}
