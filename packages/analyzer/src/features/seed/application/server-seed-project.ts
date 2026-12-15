import { fastifySeedRoutes } from "#src/features/architecture/contracts.js";
import {
  createServerHttp, normalizeServerSeedDesign, portableSeedDirectories, portableServerScopes, projectServerSeedDesign, serverArchitectureSchema,
  serverModuleBoundaryPaths, validateDeclarations, validateServerArchitecture,
  validateServerSeedRuntimePaths,
} from "#src/features/architecture/index.js";
import type { ArchitectureContentKind, ServerArchitectureConfig } from "#src/features/architecture/index.js";
import {
  CODEGRAPH_GITIGNORE_PATH, canonicalJson, seedContentFingerprint, seedDataFingerprint,
} from "#src/features/architecture/primitives.js";
import type { ServerDesign, ServerSeedOperations } from "#src/features/seed/application/ports/out/types/runtime-operations-port.js";

type Route = Parameters<typeof fastifySeedRoutes>[0][number];
type DeclaredRuntime = { [K in "fastify" | "workers" | "schedule"]?: ServerArchitectureConfig[K] | null } &
  Pick<Partial<ServerArchitectureConfig>, "logging">;
interface ProjectEntry {
  kind: "file" | "directory";
  path: string;
  technical: true;
  contentKind: ArchitectureContentKind;
  reason: { code: string; message: string };
  role?: string;
  content?: string;
  contentFingerprint?: string;
}

const lexical = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
const technicalReason = (path: string) => ({
  code: "server-seed",
  message: `Generated Node server project entry for ${path}.`,
});

function fastifyArchitecture(design: ServerDesign, architecture: ServerArchitectureConfig) {
  const firstUnit = design.units[0];
  const route = (
    file: string, kind: Route["kind"], method: Route["method"], url: string, body: boolean, query: boolean,
    success: Route["success"], errors: Route["errors"] = [],
  ): Route => ({
    file, kind, method, url, body, query, success, errors,
  });
  const health = route("src/app/plugins/health.ts", "technical", "GET", "/health", false, false,
    [{ status: 200, contentType: "application/json" }]);
  const routes = [health];
  if (design.example) routes.push(route(`src/modules/${firstUnit}/presentation/http/example-route.ts`, "business", "POST", "/examples/:exampleId", true, true,
    [{ status: 201, contentType: "application/json" }], [
      { status: 400, contentType: "application/json" },
      { status: 413, contentType: "application/json" },
      { status: 415, contentType: "application/json" },
    ]));
  if (design.httpOptions.openapiPublication) routes.push(route("src/app/assembly/build-app.ts", "technical", "GET",
    design.httpOptions.openapiPublication.route, false, false, []));
  return {
    ...createServerHttp(architecture, design.httpOptions),
    registration: design.registration,
    modules: Object.fromEntries(design.units.map((unit) => [unit, `src/modules/${unit}/register-http.ts`])),
    autoloadEntries: design.registration === "autoload"
      ? ["src/app/plugins/health.ts", ...(design.units.length ? ["src/modules/*/register-http.ts"] : [])]
      : [],
    routes: fastifySeedRoutes(routes, design.exposeHeadRoutes),
  };
}

function directoryEntry(path: string): ProjectEntry {
  return { kind: "directory", path, technical: true, contentKind: "structural", role: "directory", reason: technicalReason(path) };
}

function validateAuthoredHttp(architecture: ServerArchitectureConfig, design: ServerDesign) {
  const { fastify } = architecture;
  if (!fastify) return;
  const supported = new Set(fastifyArchitecture(design, architecture).routes.map((route) => canonicalJson(route)));
  for (const route of fastify.routes) {
    if (!supported.has(canonicalJson(route))) throw new TypeError(`The server seed has no implementation template for ${route.method} ${route.url} at ${route.file}.`);
    if (route.method === "HEAD" && !fastify.routes.some(({ method, url }) => method === "GET" && url === route.url)) {
      throw new TypeError(`Declare GET ${route.url} to generate its Fastify HEAD route.`);
    }
  }
  if (design.example && (!Object.hasOwn(fastify.modules, design.units[0]) || !fastify.routes.some(({ kind }) => kind === "business"))) {
    throw new TypeError("Declare the example route and select its module for HTTP before generating the server example.");
  }
}

/** Render a validated server design into the deterministic seed-project contract. */
export function createServerSeedProject(
  input: Parameters<typeof normalizeServerSeedDesign>[0], operations: ServerSeedOperations, declaredRuntime: DeclaredRuntime = {},
): {
  apiVersion: "monoatlas.seed-project/v1";
  design: ReturnType<typeof normalizeServerSeedDesign>;
  architecture: ServerArchitectureConfig;
  entries: ProjectEntry[];
  fingerprint: string;
} {
  if (!operations || typeof operations !== "object" || typeof operations.createServerArchitecture !== "function" ||
      typeof operations.createServerRuntime !== "function") {
    throw new TypeError("Server seed project operations require createServerArchitecture and createServerRuntime.");
  }
  const publicDesign = normalizeServerSeedDesign(input);
  const design = projectServerSeedDesign(publicDesign);
  const baseArchitecture = operations.createServerArchitecture({ units: design.units, modules: design.modules });
  if (!baseArchitecture || typeof baseArchitecture !== "object" || Array.isArray(baseArchitecture)) {
    throw new TypeError("createServerArchitecture must return a server architecture object.");
  }
  const runtime = declaredRuntime && typeof declaredRuntime === "object" ? declaredRuntime : {};
  const http = Object.hasOwn(runtime, "fastify") ? runtime.fastify : design.architecture.fastify ?? null;
  const schedule = Object.hasOwn(runtime, "schedule") ? runtime.schedule : design.architecture.schedule ?? null;
  const workers = Object.hasOwn(runtime, "workers") ? runtime.workers : design.architecture.workers ?? null;
  const designArchitecture = { ...design.architecture };
  delete designArchitecture.fastify;
  delete designArchitecture.schedule;
  delete designArchitecture.workers;
  const architecture = {
    ...baseArchitecture, ...designArchitecture,
    ...(runtime.logging === undefined ? {} : { logging: runtime.logging }),
  };
  delete architecture.fastify;
  delete architecture.schedule;
  delete architecture.workers;
  if (http) architecture.fastify = http;
  if (schedule) architecture.schedule = schedule;
  if (workers) architecture.workers = workers;
  const structural = validateDeclarations(serverArchitectureSchema, architecture);
  const issues = structural.length ? structural : validateServerArchitecture(architecture, design.units);
  if (issues.length) throw new TypeError(`Invalid server seed architecture ${issues[0].field}: ${issues[0].message}`);
  validateServerSeedRuntimePaths(architecture);
  // A v2 design can declare HTTP routes without a separate runtime override; only seeded routes have templates.
  validateAuthoredHttp(architecture, design);
  const rendered = operations.createServerRuntime(design, architecture);
  const files = rendered?.entries;
  if (!Array.isArray(rendered?.entries)) throw new TypeError("createServerRuntime must return an entries array.");

  const byPath = new Map<string, ProjectEntry>();
  const technicalRootFiles = new Set(["package.json", ".monoatlas/config.yaml", ".monoatlas/knip.json", ".monoatlas/AGENTS.md",
    ".github/workflows/verify.yml", CODEGRAPH_GITIGNORE_PATH]);
  for (const entry of files) {
    if (!entry || typeof entry !== "object" || entry.kind !== "file" || typeof entry.path !== "string" || typeof entry.content !== "string") {
      throw new TypeError("Server runtime entries must be files with normalized paths and string content.");
    }
    if (!entry.path.startsWith(`${design.root}/`) && !technicalRootFiles.has(entry.path)) {
      throw new TypeError(`Server runtime entry "${entry.path}" must be inside the declared server root.`);
    }
    if (byPath.has(entry.path)) throw new TypeError(`Server runtime contains duplicate path "${entry.path}".`);
    byPath.set(entry.path, {
      ...entry,
      technical: true,
      contentFingerprint: seedContentFingerprint(entry.content),
    });
  }
  for (const path of portableSeedDirectories(portableServerScopes(architecture, design.root))) {
    if (!byPath.has(path)) byPath.set(path, directoryEntry(path));
  }
  if (design.starters) for (const unit of design.units) {
    const modulePath = `${design.root}/${architecture.directories.units}/${unit}`;
    for (const path of Object.values(serverModuleBoundaryPaths(architecture, unit, modulePath)).filter((part): part is string => !!part)) {
      if (!byPath.has(path)) byPath.set(path, directoryEntry(path));
    }
  }
  for (const entry of [...byPath.values()]) {
    const segments = entry.path.split("/");
    for (let index = 1; index < segments.length; index += 1) {
      const parent = segments.slice(0, index).join("/");
      const current = byPath.get(parent);
      if (current && current.kind !== "directory") throw new TypeError(`Server seed path is both a file and directory: ${parent}.`);
      if (!current) byPath.set(parent, directoryEntry(parent));
    }
  }
  if (!byPath.has(design.root)) byPath.set(design.root, directoryEntry(design.root));
  const entries = [...byPath.values()].sort((left, right) =>
    left.path.split("/").length - right.path.split("/").length || lexical(left.path, right.path));
  return {
    apiVersion: "monoatlas.seed-project/v1",
    design: publicDesign,
    architecture,
    entries,
    fingerprint: seedDataFingerprint(entries),
  };
}
