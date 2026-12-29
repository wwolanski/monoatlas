import { readRepositoryConfiguration } from "#src/features/architecture/index.js";
import { assertChangeFields, assertRepositoryPath, createMonorepoPlanContext, finishMonorepoPlan, inside } from "#src/features/changes/application/monorepo-plan.js";
import type { PlanContext } from "#src/features/changes/application/monorepo-plan.types.js";
import { planPackageCreation } from "#src/features/changes/application/plan-package-creation.js";
import type { PackageRequest } from "#src/features/changes/application/plan-package-creation.types.js";
import type {
  ChangeInput, Move, PlanningServices, RepositoryDraft, ServerDraft,
} from "#src/features/changes/application/planning-services.types.js";
import { planOwnerDocumentChanges } from "#src/features/changes/application/rename-owner-documents.js";
import type { ChangePlan } from "#src/features/changes/domain/change-plan.types.js";

interface Owner { kind: string; id: string; application: string }
interface Rename { kind: string; owner: Owner; root?: string; name?: string; id?: string }
interface Extract { kind: string; source: Owner; package: PackageRequest; files: Move[]; entry: string }

const idPattern = /^[a-z][a-z0-9-]*$/;
const reserved = new Set(["repository", "constructor", "prototype", "__proto__"]);

function ownerFor(context: PlanContext, owner: Owner) {
  assertChangeFields(owner, ["kind", "id", "application"], ["kind", "id"]);
  if (!["application", "package", "unit"].includes(owner.kind)) throw new TypeError("owner.kind must be application, package or unit.");
  const group: "packages" | "applications" = owner.kind === "package" ? "packages" : "applications";
  const id = owner.kind === "unit" ? owner.application : owner.id;
  const declaration = context.parsed[group][id] as { workspaceId: string; name?: string };
  if (!declaration) throw new TypeError(`Unknown ${group} owner ${id}.`);
  const workspace = context.parsed.workspaces[declaration.workspaceId];
  const app = context.config.model.applications.find((entry) => entry.id === id);
  const unit = owner.kind === "unit" ? app!.units.find((entry) => entry.id === owner.id) : null;
  if (owner.kind === "unit" && !unit) throw new TypeError(`Unknown unit ${owner.id} in ${id}.`);
  return { group, id, declaration, workspace, root: unit?.path ?? workspace.root, app, unit };
}

function fileTree(context: PlanContext, directory: string): string[] {
  if (context.observe(directory).kind !== "directory") { context.block("source-unavailable", directory, "The selected source root must be an existing directory."); return []; }
  const files: string[] = [];
  for (const entry of context.adapter.listDirectory(context.root, directory)) {
    if (["node_modules", ".git", "dist", "coverage", "build"].includes(entry.name)) {
      context.task("excluded-artifacts", `${directory}/${entry.name}`, "Move or regenerate these excluded local artifacts explicitly after reviewing the source migration.");
      continue;
    }
    const relative = `${directory}/${entry.name}`;
    if (entry.isDirectory()) files.push(...fileTree(context, relative));
    else if (entry.isFile()) files.push(relative);
    else context.block("unsupported-source-kind", relative, "Source moves do not follow links or special files.");
  }
  return files.sort();
}

function replacePaths<T>(value: T, from: string, to: string): T;
function replacePaths(value: unknown, from: string, to: string): unknown {
  if (typeof value === "string") {
    const prefix = value.startsWith("./") ? "./" : "";
    const relative = value.slice(prefix.length);
    return inside(from, relative) ? `${prefix}${to}${relative.slice(from.length)}` : value;
  }
  if (Array.isArray(value)) return value.map((entry: unknown) => replacePaths(entry, from, to));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, replacePaths(entry, from, to)]));
  return value;
}

function renameServerModuleReferences(architecture: ServerDraft, fromId: string, toId: string, fromPath: string, toPath: string) {
  const { fastify, schedule, workers } = architecture as ServerDraft & { fastify?: { openapiEvidence?: { importedRoutes: { file: string }[] } } };
  if (Object.hasOwn(fastify?.modules ?? {}, fromId)) {
    fastify!.modules[toId] = replacePaths(fastify!.modules[fromId], fromPath, toPath);
    delete fastify!.modules[fromId];
  }
  if (fastify) {
    const moveRoute = <T extends { file: string }>(route: T) => ({ ...route, file: replacePaths(route.file, fromPath, toPath) });
    fastify.routes = fastify.routes.map(moveRoute);
    if (fastify.routeCoverage) fastify.routeCoverage.paths = replacePaths(fastify.routeCoverage.paths, fromPath, toPath);
    if (fastify.openapi) fastify.openapi.operations = fastify.openapi.operations.map(moveRoute);
    if (fastify.openapiEvidence) fastify.openapiEvidence.importedRoutes = fastify.openapiEvidence.importedRoutes.map(moveRoute);
    fastify.autoloadEntries = fastify.autoloadEntries.map((entry) => replacePaths(entry, fromPath, toPath));
  }
  for (const { handler } of [...(schedule?.jobs ?? []), ...(workers?.consumers ?? [])]) {
    if (handler.module === fromId) handler.module = toId;
  }
}

function moveFiles(context: PlanContext, change: Rename | Extract, scope: object, moves: Move[], extra = {}) {
  const observation = context.adapter.observeMonorepoChange(context.root, context.parsed, { scope, change });
  const migration = context.adapter.planMonorepoMigrationReferences({ root: context.root, parsed: context.parsed, observation, moves, ...extra });
  for (const entry of [...observation.entries, ...migration.entries]) context.observed.set(entry.path, entry);
  context.blockers.push(...migration.blockers);
  for (const limitation of migration.limitations ?? []) context.task(limitation.code, limitation.path, limitation.message);
  const updates = new Map(migration.updates.map((entry) => [entry.path, entry]));
  for (const { from, to } of moves) {
    assertRepositoryPath(from); assertRepositoryPath(to);
    if (from.toLowerCase() === to.toLowerCase()) { context.block("case-only-rename", to, "Case-only renames are refused on every platform; use a distinct intermediate name in a separate reviewed plan."); continue; }
    const source = context.observe(from);
    if (source.kind !== "file" || context.observe(to).kind !== "missing") { context.block("move-collision", to, "Moves require an existing regular source and an absent destination."); continue; }
    context.mkdir(context.adapter.path.dirname(to));
    const contents = updates.get(from)?.contents ?? context.read(from);
    context.operations.push({ kind: "move-file", path: from, to, contents, sourceFingerprint: source.fingerprint,
      contentFingerprint: context.adapter.contentFingerprint(contents), automatic: true, reason: { code: "monorepo-move" } });
    updates.delete(from);
  }
  for (const update of updates.values()) context.update(update.path, update.contents, "monorepo-import-rewrite");
  return observation;
}


function rename(context: PlanContext, change: Rename) {
  assertChangeFields(change, ["kind", "owner", "root", "id", "name"], ["kind", "owner"]);
  if (!["root", "id", "name"].some((key) => Object.hasOwn(change, key))) throw new TypeError("rename-owner requires root, id or name.");
  const source = ownerFor(context, change.owner);
  if (change.id && (!idPattern.test(change.id) || reserved.has(change.id))) throw new TypeError("id must be a supported architecture identifier.");
  if (change.name && (change.owner.kind !== "package" || !/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/.test(change.name))) throw new TypeError("name must be an npm name for a package owner.");
  if (change.owner.kind === "unit" && change.root) throw new TypeError("Unit roots derive from their application and new unit ID; omit root.");
  const targetRoot = change.owner.kind === "unit" ? `${source.app!.paths.units}/${change.id ?? change.owner.id}` : change.root ?? source.root;
  assertRepositoryPath(targetRoot);
  if (targetRoot !== source.root && context.observe(targetRoot).kind !== "missing") context.block("owner-root-collision", targetRoot, "Choose an absent owner root; existing files and directories remain user-owned.");
  const scope = { kind: change.owner.kind, owner: change.owner, path: source.root, module: "migration" };
  const specification = source.group === "applications" ? (source.app?.architecture as ServerDraft)?.fastify?.openapi?.file : null;
  const specificationPath = specification ? context.adapter.path.join(source.workspace.root, specification) : null;
  if (targetRoot !== source.root && specificationPath && inside(source.root, specificationPath)) {
    context.block("openapi-specification-move", specificationPath,
      "This move would relocate the OpenAPI contract itself. Move the specification and its owning configuration together in a reviewed change.");
    return finishMonorepoPlan(context, { change, scope, summary: {} });
  }
  if (change.id && change.id !== change.owner.id) {
    if (source.unit) {
      const app = context.target.applications[source.id];
      if (app.units.includes(change.id)) context.block("owner-id-collision", change.id, "Choose an unused unit identity.");
      else {
        app.units = app.units.map((id) => id === change.owner.id ? change.id! : id);
        const units = (app.architecture as ServerDraft & { features: Record<string, object> })[app.profile.id === "node-server" ? "modules" : "features"];
        units[change.id] = units[change.owner.id]; delete units[change.owner.id];
        app.units = Object.keys(units).sort();
        if (app.profile.id === "node-server") {
          const offset = source.workspace.root === "." ? 0 : source.workspace.root.length + 1;
          const { fastify } = app.architecture as ServerDraft;
          if (fastify?.registration === "autoload" && Object.hasOwn(fastify.modules, change.owner.id)) {
            const factory = offset ? `${source.workspace.root}/${fastify.entry.file}` : fastify.entry.file;
            context.task("review-server-autoload", factory,
              `Review the module discovery filter reached from this factory and update it to select ${change.id}/register-http.ts.`);
          }
          renameServerModuleReferences(app.architecture as ServerDraft, change.owner.id, change.id, source.root.slice(offset), targetRoot.slice(offset));
        }
      }
    } else if (Object.hasOwn(context.target[source.group], change.id)) context.block("owner-id-collision", change.id, "Choose an unused owner identity.");
    else { Object.assign(context.target[source.group], { [change.id]: context.target[source.group][source.id] }); delete context.target[source.group][source.id]; }
  }
  const declaration = source.unit ? null : context.target[source.group][change.id ?? source.id];
  if (change.name) (declaration as { name: string }).name = change.name;
  if (targetRoot !== source.root && !source.unit) {
    const workspaceId = source.declaration.workspaceId;
    context.target.workspaces[workspaceId] = { ...context.target.workspaces[workspaceId], root: targetRoot, manifest: `${targetRoot}/package.json` };
    context.target.tooling = replacePaths(context.target.tooling, source.root, targetRoot);
  }
  const documents = planOwnerDocumentChanges(context, { source, change, targetRoot });
  const moves = targetRoot === source.root ? [] : fileTree(context, source.root).map((from) => ({ from, to: `${targetRoot}${from.slice(source.root.length)}` }));
  // Structured manifest edits inside the moving owner become the moved bytes.
  const movedUpdates = new Map(context.operations.filter((op) => moves.length && op.kind === "update-file" && inside(source.root, op.path)).map((op) => [op.path, op.contents]));
  context.operations = context.operations.filter((op) => !movedUpdates.has(op.path));
  moveFiles(context, change, scope, moves, change.name ? { packageRename: { from: source.declaration.name, to: change.name } } : {});
  for (const op of context.operations) if (op.kind === "move-file" && movedUpdates.has(op.path)) {
    op.contents = movedUpdates.get(op.path); op.contentFingerprint = context.adapter.contentFingerprint(op.contents!);
  }
  context.task("verify-migration-behavior", source.root, "Run the affected owners and consumers' build, behavior and contract tests, then matlas check; review deployment paths and external consumers explicitly.");
  return finishMonorepoPlan(context, { change, scope, impact: { consumers: documents.consumers }, summary: { before: { id: source.id, root: source.root, name: source.declaration.name ?? null }, after: { id: change.id ?? source.id, root: targetRoot, name: change.name ?? source.declaration.name ?? null }, moves } });
}

function extract(context: PlanContext, change: Extract) {
  assertChangeFields(change, ["kind", "source", "package", "files", "entry"]);
  const source = ownerFor(context, change.source);
  if (!Array.isArray(change.files) || !change.files.length) throw new TypeError("files requires explicit {from,to} assignments.");
  const packageChange = { ...change.package, kind: "add-package" };
  if (packageChange.blueprint !== "pure" || packageChange.examples !== false) throw new TypeError("Bounded extraction requires blueprint pure and examples false.");
  const creation = planPackageCreation({ root: context.root, change: packageChange }, context.adapter);
  context.target = readRepositoryConfiguration(creation.targetContract) as RepositoryDraft;
  context.operations.push(...creation.operations.filter((op) => op.kind !== "update-config"));
  context.tasks.push(...creation.tasks); context.blockers.push(...creation.blockers);
  for (const entry of creation.preconditions) context.observed.set(entry.path, entry);
  const fromPaths = new Set(); const toPaths = new Set();
  const moves = change.files.map((file) => {
    assertChangeFields(file, ["from", "to"]); assertRepositoryPath(file.from); assertRepositoryPath(file.to);
    if (!inside(source.root, file.from) || !file.to.startsWith("src/") || file.to.toLowerCase() === "src/index.ts" || fromPaths.has(file.from) || toPaths.has(file.to.toLowerCase())) throw new TypeError("Extraction requires distinct owned sources and case-insensitively distinct destinations under package src, excluding its generated index.ts.");
    fromPaths.add(file.from); toPaths.add(file.to.toLowerCase());
    return { from: file.from, to: `${packageChange.root}/${file.to}` };
  });
  if (!fromPaths.has(change.entry)) throw new TypeError("entry must name one selected source file.");
  const entryMove = moves.find((move) => move.from === change.entry);
  const index = context.operations.find((op) => op.kind === "create-file" && op.path === `${packageChange.root}/src/index.ts`);
  const specifier = `./${entryMove!.to.slice(`${packageChange.root}/src/`.length).replace(/\.[cm]?[jt]sx?$/, ".js")}`;
  index!.contents = `export * from ${JSON.stringify(specifier)};\n`;
  index!.contentFingerprint = context.adapter.contentFingerprint(index!.contents);
  const scope = { kind: "package", packageId: packageChange.packageId, owner: change.source, path: source.root, module: "extraction" };
  moveFiles(context, change, scope, moves, { publicEntries: { [change.entry]: packageChange.name } });
  context.task("verify-pure-extraction", source.root, "Review purity, side effects, cycles, default exports and public API compatibility; run the same behavior tests before and after extraction plus consumer contract tests and matlas check.");
  // Parent directories shared with blueprint operations must appear once.
  context.operations = context.operations.filter((op, index, all) => op.kind !== "create-directory" || all.findIndex((candidate) => candidate.kind === op.kind && candidate.path === op.path) === index);
  return finishMonorepoPlan(context, { change, scope, summary: { source: change.source, package: creation.packageCreation, moves } });
}

export function planMonorepoMigration(input: ChangeInput, operations: PlanningServices): ChangePlan {
  const context = createMonorepoPlanContext(input, operations);
  return input.change.kind === "rename-owner" ? rename(context, input.change as Rename) : extract(context, input.change as Extract);
}
