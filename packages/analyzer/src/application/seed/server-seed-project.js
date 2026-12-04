import { fastifySeedRoutes } from "#src/domain/architecture/fastify-config.js";
import { seedContentFingerprint, seedDataFingerprint } from "#src/domain/architecture/seed-fingerprint.js";
import { serverModuleBoundaryPaths } from "#src/domain/architecture/server-architecture.js";
import { normalizeServerSeedDesign } from "#src/domain/architecture/server-seed.js";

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
    version: 1,
    registration: design.registration,
    entry: { file: "src/app/assembly/build-app.ts", export: "buildApp" },
    modules: Object.fromEntries(design.units.map((unit) => [unit, `src/modules/${unit}/${architecture.entries.public}`])),
    autoloadEntries: design.registration === "autoload"
      ? ["src/app/plugins/health.ts", ...(design.units.length ? [`src/modules/*/${architecture.entries.public}`] : [])]
      : [],
    routes: fastifySeedRoutes(routes, design.exposeHeadRoutes),
  };
}

function directoryEntry(path) {
  return { kind: "directory", path, technical: true, contentKind: "structural", role: "directory", reason: technicalReason(path) };
}

/** Render a validated server design into the deterministic seed-project contract. */
export function createServerSeedProject(input, operations) {
  if (!operations || typeof operations !== "object" || typeof operations.createServerArchitecture !== "function" ||
      typeof operations.createServerRuntime !== "function") {
    throw new TypeError("Server seed project operations require createServerArchitecture and createServerRuntime.");
  }
  const design = normalizeServerSeedDesign(input);
  const baseArchitecture = operations.createServerArchitecture({ units: design.units, modules: design.modules });
  if (!baseArchitecture || typeof baseArchitecture !== "object" || Array.isArray(baseArchitecture)) {
    throw new TypeError("createServerArchitecture must return a server architecture object.");
  }
  const architecture = { ...baseArchitecture, fastify: fastifyArchitecture(design, baseArchitecture) };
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
