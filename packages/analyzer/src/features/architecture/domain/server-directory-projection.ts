import { portableSeedDirectories, portableServerScopes } from "#src/features/architecture/domain/portable-architecture.js";
import { resolveRepositoryModel } from "#src/features/architecture/domain/repository-model.js";
import type { RepositoryOwner, ServerArchitectureConfig } from "#src/features/architecture/domain/repository-model.types.js";
import { serverModuleBoundaryPaths } from "#src/features/architecture/domain/server-architecture.js";

/** Project declared server directories without rendering or writing starter files. */
export function projectServerDirectories(config: unknown, applicationId: string): {
  apiVersion: "monoatlas.server-directories/v1"; owner: RepositoryOwner; architecture: ServerArchitectureConfig; directories: string[];
} {
  const model = resolveRepositoryModel(config);
  const app = model.applications.find((entry) => entry.id === applicationId);
  if (!app) throw new TypeError(`Application ${applicationId} is not declared.`);
  if (app.profile.id !== "node-server") throw new TypeError(`Application ${applicationId} is not a node-server.`);
  const architecture = app.architecture;
  if (!architecture || architecture.profile !== "module-layered") throw new TypeError(`Application ${applicationId} needs a module-layered architecture.`);
  const join = (root: string, child: string) => root === "." ? child : `${root}/${child}`;
  const paths = new Set<string>();
  const add = (path: string) => {
    if (path === ".") return;
    const segments = path.split("/");
    for (let count = 1; count <= segments.length; count += 1) paths.add(segments.slice(0, count).join("/"));
  };
  const parent = (root: string, file?: string) => {
    if (!file) return;
    const separator = file.lastIndexOf("/");
    if (separator > 0) add(join(root, file.slice(0, separator)));
  };
  add(app.root);
  for (const directory of Object.values(architecture.directories)) add(join(app.root, directory));
  for (const unit of app.units) {
    add(unit.path);
    parent(unit.path, architecture.entries.public);
    const binding = architecture.modules[unit.id].storageBinding;
    if (binding) {
      parent(unit.path, binding.composition.file);
      for (const adapter of Object.values(binding.adapters)) parent(unit.path, adapter.file);
    }
    for (const layer of Object.values(architecture.layers)) add(join(unit.path, layer));
    for (const boundary of Object.values(serverModuleBoundaryPaths(architecture, unit.id, unit.path))) if (boundary) add(boundary);
  }
  for (const directory of portableSeedDirectories(portableServerScopes(architecture, app.root))) add(directory);
  const { fastify, workers, schedule, logging } = architecture;
  for (const runtime of [workers, schedule]) {
    parent(app.root, runtime?.bootstrap.file);
    parent(app.root, runtime?.entry.file);
  }
  if (workers?.adapter.kind === "custom") parent(app.root, workers.adapter.file);
  parent(app.root, logging?.bootstrap);
  if (fastify) {
    parent(app.root, fastify.entry.file);
    parent(app.root, fastify.openapi?.file);
    parent(app.root, fastify.options.openapiExport?.entry?.file);
    for (const file of Object.values(fastify.modules)) parent(app.root, file);
    for (const route of fastify.routes) parent(app.root, route.file);
  }
  return { apiVersion: "monoatlas.server-directories/v1", owner: app.owner, architecture,
    directories: [...paths].sort((a, b) => a.split("/").length - b.split("/").length || (a < b ? -1 : a > b ? 1 : 0)) };
}
