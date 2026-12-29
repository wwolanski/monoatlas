import { fastifyConfigSchema, validateFastifyConfig } from "#src/features/architecture/domain/fastify-config.js";
import { portableArchitectureIssue, portableArchitectureSchema } from "#src/features/architecture/domain/portable-architecture.js";
import type { PortableArchitecture } from "#src/features/architecture/domain/portable-architecture.types.js";
import type { ServerArchitectureConfig } from "#src/features/architecture/domain/repository-model.types.js";
import type { RepositoryModelIssue } from "#src/features/architecture/domain/repository-model.types.js";
import { scheduleConfigSchema, workersConfigSchema, validateRuntimeConfig } from "#src/features/architecture/domain/server-runtime-config.js";

/** Explicit server proposal. Readers validate it; they never supply these values. */
export function createServerArchitecture({ units = [], portsAndAdapters = true, modules = {}, entries = {} }: {
  units?: readonly string[];
  portsAndAdapters?: boolean;
  modules?: Readonly<Record<string, { portsAndAdapters?: boolean; portsAndAdaptersLayout?: "flat" | "directional"; storage?: "memory" | "postgres"; plannedStorage?: "memory" | "postgres"; storageBinding?: ServerArchitectureConfig["modules"][string]["storageBinding"]; portable?: PortableArchitecture | null }>>;
  entries?: { public?: string };
} = {}): ServerArchitectureConfig {
  return { profile: "module-layered", version: 1,
    directories: { source: "src", units: "src/modules", tests: "tests", shared: "src/shared",
      bootstrap: "src/app/bootstrap", assembly: "src/app/assembly", plugins: "src/app/plugins" },
    layers: { domain: "domain", application: "application", infrastructure: "infrastructure",
      composition: "composition", presentation: "presentation" },
    modules: Object.fromEntries(units.map((id) => {
      const module = modules[id];
      const enabled = module?.portsAndAdapters ?? portsAndAdapters;
      const layout = module?.portsAndAdaptersLayout ?? (enabled ? "flat" : undefined);
      return [id, {
        portsAndAdapters: enabled,
        ...(layout === undefined ? {} : { portsAndAdaptersLayout: layout }),
        ...(module?.storage === undefined ? {} : { storage: module.storage }),
        ...(module?.plannedStorage === undefined ? {} : { plannedStorage: module.plannedStorage }),
        ...(module?.storageBinding === undefined ? {} : { storageBinding: structuredClone(module.storageBinding) }),
        ...(module?.portable ? { portable: structuredClone(module.portable) } : {}),
      }];
    })),
    entries: { public: entries.public ?? "index.ts" } };
}

const text = { type: "string", minLength: 1 };
const object = <T extends Record<string, object>>(properties: T) => ({
  type: "object", additionalProperties: false, required: Object.keys(properties),
  properties: properties as T & Record<string, object>,
});
const paths = (keys: string[]) => object(Object.fromEntries(keys.map((key) => [key, text])));
const moduleSchema = object({ portsAndAdapters: { type: "boolean" } });
moduleSchema.properties.portsAndAdaptersLayout = { enum: ["flat", "directional"] };
moduleSchema.properties.storage = { enum: ["memory", "postgres"] };
moduleSchema.properties.plannedStorage = { enum: ["memory", "postgres"] };
const storageEntry = object({ file: text, export: text });
const storageAdapters = object({});
storageAdapters.properties.memory = storageEntry;
storageAdapters.properties.postgres = storageEntry;
moduleSchema.properties.storageBinding = object({ composition: storageEntry, adapters: { ...storageAdapters, minProperties: 1 } });
moduleSchema.properties.portable = { anyOf: [portableArchitectureSchema, { type: "null" }] };
export const serverArchitectureSchema = object({ profile: { const: "module-layered" }, version: { const: 1 },
  directories: paths(["source", "units", "tests", "shared", "bootstrap", "assembly", "plugins"]),
  layers: paths(["domain", "application", "infrastructure", "composition", "presentation"]),
  modules: { type: "object", additionalProperties: moduleSchema },
  entries: paths(["public"]),
});
serverArchitectureSchema.properties.typedSwitchExhaustiveness = { enum: [true, null] };
serverArchitectureSchema.properties.fastify = fastifyConfigSchema;
const loggingSchema = object({ requests: { type: "boolean" }, redact: { type: "array", uniqueItems: true, items: text } });
loggingSchema.properties.bootstrap = text;
serverArchitectureSchema.properties.logging = loggingSchema;
serverArchitectureSchema.properties.schedule = scheduleConfigSchema;
serverArchitectureSchema.properties.workers = workersConfigSchema;

export const serverPathInside = (parent: unknown, child: unknown): boolean => typeof child === "string" && typeof parent === "string" &&
  (child === parent || (parent === "."
    ? child.length > 0 && !child.startsWith("/") && !child.split("/").some((part) => part === "." || part === "..")
    : child.startsWith(`${parent}/`)));
const joinServerPath = (parent: string, child: string) => parent === "." ? child : `${parent}/${child}`;
const normalized = (value: unknown) => typeof value === "string" && value.length > 0 &&
  !/[\\:*?{}\u005B\u005D]/.test(value) && value.split("/").every((part) => part && part !== "." && part !== ".." && !part.startsWith(".") && !["node_modules", "dist", "coverage"].includes(part));
const overlaps = (left: string, right: string) => serverPathInside(left, right) || serverPathInside(right, left);

/** Semantic validation following structural validation; no filesystem observations. */
export function validateServerArchitecture(architecture: ServerArchitectureConfig, units: readonly string[]): RepositoryModelIssue[] {
  const issues: RepositoryModelIssue[] = [];
  const issue = (field: string, message: string) => issues.push({ field: `architecture.${field}`, code: "invalid-server-architecture", message });
  if (!architecture || architecture.profile !== "module-layered") {
    issue("profile", "Node server requires an explicit module-layered architecture."); return issues;
  }
  for (const group of ["directories", "layers", "entries"] as const) for (const [key, value] of Object.entries(architecture[group])) {
    if (!normalized(value)) issue(`${group}.${key}`, "Use a normalized relative path without traversal or glob segments.");
  }
  const dirs = architecture.directories;
  for (const key of ["units", "shared", "bootstrap", "assembly", "plugins"] as const) {
    if (!serverPathInside(dirs.source, dirs[key]) || dirs[key] === dirs.source) issue(`directories.${key}`, "This role must be strictly inside the source root.");
  }
  const disjoint = (entries: [string, string][], field: string) => {
    for (let index = 0; index < entries.length; index += 1) for (const [key, value] of entries.slice(index + 1)) {
      const [left, path] = entries[index];
      if (overlaps(path, value)) issue(`${field}.${key}`, `Role paths ${left} and ${key} must not overlap.`);
    }
  };
  disjoint(Object.entries(dirs).filter(([key]) => key !== "source"), "directories");
  disjoint(Object.entries(architecture.layers), "layers");
  if (units.some((id) => !Object.hasOwn(architecture.modules, id)) ||
      Object.keys(architecture.modules).some((id) => !units.includes(id))) issue("modules", "Declare portsAndAdapters for every owned module, and only declared modules.");
  for (const [id, module] of Object.entries(architecture.modules)) {
    if (module.portsAndAdaptersLayout !== undefined && !["flat", "directional"].includes(module.portsAndAdaptersLayout)) {
      issue(`modules.${id}.portsAndAdaptersLayout`, "Select flat or directional ports and adapters layout.");
    } else if (module.portsAndAdaptersLayout !== undefined && !module.portsAndAdapters) {
      issue(`modules.${id}.portsAndAdaptersLayout`, "Enable ports-and-adapters before selecting its layout.");
    }
    if (module.storage !== undefined && module.plannedStorage !== undefined) issue(`modules.${id}.plannedStorage`, "Choose planned storage or enforced storage, not both.");
    if (module.storageBinding && module.storage === undefined) issue(`modules.${id}.storageBinding`, "Declare enforced storage before configuring a binding.");
    if (module.storageBinding) {
      const entries = [module.storageBinding.composition, ...Object.values(module.storageBinding.adapters)];
      for (const entry of entries) if (!normalized(entry.file) || !/\.[cm]?[jt]s$/.test(entry.file) || !/^[A-Za-z_$][\w$]*$/.test(entry.export))
        issue(`modules.${id}.storageBinding`, "Use normalized module-relative source files and named exports.");
      if (!serverPathInside(architecture.layers.composition, module.storageBinding.composition.file)) issue(`modules.${id}.storageBinding.composition`, "Place the binding inside the module composition layer.");
      for (const entry of Object.values(module.storageBinding.adapters)) if (!serverPathInside(architecture.layers.infrastructure, entry.file)) issue(`modules.${id}.storageBinding.adapters`, "Place adapter sources inside the module infrastructure layer.");
    }
    if (module.portable) {
      const problem = portableArchitectureIssue(module.portable, "node-server", "layered");
      if (problem) issue(`modules.${id}.portable`, problem);
    }
  }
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

interface UnitLocation { id: string; path: string }
interface ServerLayout<Unit extends UnitLocation = UnitLocation> {
  root: string;
  units: readonly Unit[];
  architecture: ServerArchitectureConfig;
  roles: Readonly<Record<string, string>>;
}

interface ServerLocation<Unit extends UnitLocation> {
  unit: Unit | null;
  role: string | null;
  entryRole: "public" | "http-registration" | null;
  path: string;
  portsAndAdapters: boolean;
  portsAndAdaptersLayout: "flat" | "directional";
  technical: boolean;
  isPort: boolean;
  isAdapter: boolean;
  isPortIn: boolean;
  isPortOut: boolean;
  isAdapterIn: boolean;
  isAdapterOut: boolean;
}

/** Role resolution is shared by inspection, graph evaluation and port observation. */
export function resolveServerLocation<Unit extends UnitLocation>(app: ServerLayout<Unit>, path: string): ServerLocation<Unit> {
  const unit = app.units.find((entry) => serverPathInside(entry.path, path));
  if (unit) {
    const role = Object.entries(app.roles).find(([, directory]) => serverPathInside(`${unit.path}/${directory}`, path))?.[0] ?? null;
    const entryRole = path === `${unit.path}/${app.architecture.entries.public}` ? "public" :
      path === `${unit.path}/register-http.ts` ? "http-registration" : null;
    const module = app.architecture.modules[unit.id];
    const layout = module.portsAndAdaptersLayout ?? "flat";
    const { ports, adapters, portsIn, portsOut, adaptersIn, adaptersOut } = serverModuleBoundaryPaths(app.architecture, unit.id, unit.path);
    const isPortIn = Boolean(portsIn && serverPathInside(portsIn, path));
    const isPortOut = Boolean(portsOut && serverPathInside(portsOut, path));
    const isAdapterIn = Boolean(adaptersIn && serverPathInside(adaptersIn, path));
    const isAdapterOut = Boolean(adaptersOut && serverPathInside(adaptersOut, path));
    return { unit, role, entryRole, portsAndAdapters: module.portsAndAdapters, portsAndAdaptersLayout: layout,
      isPort: serverPathInside(module.portsAndAdapters ? ports : `${ports}/ports`, path),
      isAdapter: serverPathInside(module.portsAndAdapters ? adapters : `${adapters}/adapters`, path),
      isPortIn, isPortOut, isAdapterIn, isAdapterOut,
      technical: ["api", "storage"].some((part) => serverPathInside(`${unit.path}/${app.roles.infrastructure}/${part}`, path)),
      path: role ? `${unit.path}/${app.roles[role]}` : unit.path };
  }
  const directory = Object.entries(app.architecture.directories).find(([key, value]) =>
    !["source", "units", "tests"].includes(key) && serverPathInside(joinServerPath(app.root, value), path));
  return { unit: null, role: directory?.[0] === "shared" ? "shared" : directory ? `app-${directory[0]}` : null,
    entryRole: null, portsAndAdapters: false, portsAndAdaptersLayout: "flat", isPort: false, isAdapter: false,
    isPortIn: false, isPortOut: false, isAdapterIn: false, isAdapterOut: false, technical: false,
    path: directory ? joinServerPath(app.root, directory[1]) : app.root };
}

/** Educational context can be more specific than the role used by boundary checks. */
export function serverGuideRole(app: ServerLayout, path: string, location: ReturnType<typeof resolveServerLocation>): string | null {
  const { architecture, root } = app;
  if (location.entryRole) return location.entryRole;
  if (location.unit) {
    if (location.portsAndAdapters && location.isPort) return "server-port";
    if (location.portsAndAdapters && location.isAdapter) return "server-adapter";
    return location.role ?? "server-module";
  }
  for (const kind of ["fastify", "workers", "schedule"] as const) {
    const runtime = architecture[kind];
    if (runtime && path === joinServerPath(root, runtime.entry.file)) return "server-" + kind;
  }
  if (location.role) return location.role;
  const { directories } = architecture;
  if (path === joinServerPath(root, directories.units)) return "server-modules";
  if (serverPathInside(joinServerPath(root, directories.tests), path)) return "tests";
  if (path === joinServerPath(root, directories.source)) return "source";
  return null;
}

/** Directories that own repository contracts and implementations in this module. */
export function serverModuleBoundaryPaths(architecture: ServerArchitectureConfig, id: string, modulePath: string): { ports: string; adapters: string; portsIn: string | null; portsOut: string | null; adaptersIn: string | null; adaptersOut: string | null; } {
  const module = architecture.modules[id];
  const dedicated = module.portsAndAdapters;
  const directional = dedicated && module.portsAndAdaptersLayout === "directional";
  const ports = `${modulePath}/${architecture.layers.application}${dedicated ? "/ports" : ""}`;
  const adapters = `${modulePath}/${architecture.layers.infrastructure}${dedicated ? "/adapters" : ""}`;
  return {
    ports,
    adapters,
    portsIn: directional ? `${ports}/in` : null,
    portsOut: directional ? `${ports}/out` : null,
    adaptersIn: directional ? `${adapters}/in` : null,
    adaptersOut: directional ? `${adapters}/out` : null,
  };
}

interface ServerBoundaryContext {
  applicationId: string;
  workspaceId: string;
  unitId: string;
  publicEntry: string | null;
  boundaries: { nodeId: string; path: string; role: string; responsibility?: string }[];
}

export function serverPortBoundaryContexts(app: ServerLayout & { id: string; workspaceId: string }): ServerBoundaryContext[] {
  return app.units.filter((unit) => app.architecture.modules[unit.id].portsAndAdapters).map((unit) => {
    const paths = serverModuleBoundaryPaths(app.architecture, unit.id, unit.path);
    const module = app.architecture.modules[unit.id];
    const directional = module.portsAndAdaptersLayout === "directional";
    return {
      applicationId: app.id, workspaceId: app.workspaceId, unitId: unit.id,
      publicEntry: directional ? `${unit.path}/${app.architecture.entries.public}` : null,
      boundaries: [
        ...Object.entries(app.roles).map(([role, directory]) => ({ role, path: `${unit.path}/${directory}`,
          nodeId: role === "presentation" ? "module.presentation" : `feature.${role}` })),
        { nodeId: "feature.ports-dir", path: paths.ports, role: "application" },
        { nodeId: "feature.adapters-dir", path: paths.adapters, role: "infrastructure" },
        ...(directional ? [
          { nodeId: "feature.ports-in-dir", path: paths.portsIn!, role: "application", responsibility: "inbound-port" },
          { nodeId: "feature.ports-out-dir", path: paths.portsOut!, role: "application", responsibility: "outbound-port" },
          { nodeId: "feature.adapters-in-dir", path: paths.adaptersIn!, role: "infrastructure", responsibility: "inbound-adapter" },
          { nodeId: "feature.adapters-out-dir", path: paths.adaptersOut!, role: "infrastructure", responsibility: "outbound-adapter" },
        ] : []),
      ],
    };
  });
}
