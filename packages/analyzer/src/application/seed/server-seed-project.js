import { canonicalJson } from "#src/domain/architecture/canonical-json.js";
import { validateDeclarations } from "#src/domain/architecture/declaration-validation.js";
import { fastifySeedRoutes } from "#src/domain/architecture/fastify-config.js";
import { seedContentFingerprint, seedDataFingerprint } from "#src/domain/architecture/seed-fingerprint.js";
import { serverArchitectureSchema, serverModuleBoundaryPaths, validateServerArchitecture } from "#src/domain/architecture/server-architecture.js";
import { createServerHttp, createServerSchedule, createServerWorkers } from "#src/domain/architecture/server-runtime-config.js";
import { normalizeServerSeedDesign, validateServerSeedRuntimePaths } from "#src/domain/architecture/server-seed.js";

const lexical = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const technicalReason = (path) => ({
  code: "server-seed",
  message: `Generated Node server project entry for ${path}.`,
});

function fastifyArchitecture(design, architecture) {
  const firstUnit = design.units[0];
  const route = (file, kind, method, url, body, query, success, errors = []) => ({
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
  return {
    ...createServerHttp(architecture),
    registration: design.registration,
    modules: Object.fromEntries(design.units.map((unit) => [unit, `src/modules/${unit}/register-http.ts`])),
    autoloadEntries: design.registration === "autoload"
      ? ["src/app/plugins/health.ts", ...(design.units.length ? ["src/modules/*/register-http.ts"] : [])]
      : [],
    routes: fastifySeedRoutes(routes, design.exposeHeadRoutes),
  };
}

function scheduleArchitecture(design, architecture, declared) {
  if (declared) return declared;
  if (!design.units.length) return createServerSchedule(architecture);
  const module = design.units[0];
  return {
    ...createServerSchedule(architecture),
    jobs: [{ id: "example-maintenance", handler: { module, export: "runScheduledExample" }, schedule: { everyMs: 60_000 } }],
  };
}

function workersArchitecture(design, architecture, declared) {
  if (declared) return declared;
  if (!design.units.length) return createServerWorkers(architecture);
  const module = design.units[0];
  return {
    ...createServerWorkers(architecture),
    queues: ["example-messages"],
    consumers: [{ id: "example-message-consumer", queue: "example-messages", handler: { module, export: "handleExampleMessage" } }],
  };
}

function directoryEntry(path) {
  return { kind: "directory", path, technical: true, contentKind: "structural", role: "directory", reason: technicalReason(path) };
}

function validateAuthoredHttp(architecture, design) {
  const { fastify } = architecture;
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
export function createServerSeedProject(input, operations, declaredRuntime = {}) {
  if (!operations || typeof operations !== "object" || typeof operations.createServerArchitecture !== "function" ||
      typeof operations.createServerRuntime !== "function") {
    throw new TypeError("Server seed project operations require createServerArchitecture and createServerRuntime.");
  }
  const design = normalizeServerSeedDesign(input);
  const baseArchitecture = operations.createServerArchitecture({ units: design.units, modules: design.modules });
  if (!baseArchitecture || typeof baseArchitecture !== "object" || Array.isArray(baseArchitecture)) {
    throw new TypeError("createServerArchitecture must return a server architecture object.");
  }
  const runtime = declaredRuntime && typeof declaredRuntime === "object" ? declaredRuntime : {};
  const http = runtime.fastify ?? (design.http ? fastifyArchitecture(design, baseArchitecture) : null);
  const schedule = runtime.schedule ?? (design.schedule ? scheduleArchitecture(design, baseArchitecture) : null);
  const workers = runtime.workers ?? (design.workers ? workersArchitecture(design, baseArchitecture) : null);
  const architecture = {
    ...baseArchitecture,
    ...(http ? { fastify: http } : {}),
    ...(schedule ? { schedule } : {}),
    ...(workers ? { workers } : {}),
  };
  const structural = validateDeclarations(serverArchitectureSchema, architecture);
  const issues = structural.length ? structural : validateServerArchitecture(architecture, design.units);
  if (issues.length) throw new TypeError(`Invalid server seed architecture ${issues[0].field}: ${issues[0].message}`);
  validateServerSeedRuntimePaths(architecture);
  if (runtime.fastify) validateAuthoredHttp(architecture, design);
  const rendered = operations.createServerRuntime(design, architecture);
  if (!Array.isArray(rendered?.entries)) throw new TypeError("createServerRuntime must return an entries array.");

  const byPath = new Map();
  const technicalRootFiles = new Set(["package.json", ".repoatlas/config.yaml", ".repoatlas/knip.json", ".repoatlas/AGENTS.md"]);
  for (const entry of rendered.entries) {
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
  if (design.starters) for (const unit of design.units) {
    const modulePath = `${design.root}/${architecture.directories.units}/${unit}`;
    for (const path of Object.values(serverModuleBoundaryPaths(architecture, unit, modulePath))) {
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
    apiVersion: "repoatlas.seed-project/v1",
    design,
    architecture,
    entries,
    fingerprint: seedDataFingerprint(entries),
  };
}
