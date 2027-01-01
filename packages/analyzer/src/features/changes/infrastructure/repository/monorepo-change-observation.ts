import path from "node:path";

import { resolveRepositoryModel } from "#src/features/architecture/index.js";
import { observeChangePath } from "#src/features/changes/infrastructure/repository/change-observation.js";
import type { PathState } from "#src/features/changes/infrastructure/repository/change-observation.types.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { observeRepositorySelection } from "#src/features/repository/selection.js";
import { discoverWorkspaceInventory, observeWorkspaceImports } from "#src/features/repository/workspace.js";

type Inventory = ReturnType<typeof discoverWorkspaceInventory>;
type Edge = ReturnType<typeof observeWorkspaceImports>["edges"][number];
type Model = ReturnType<typeof resolveRepositoryModel>;
interface Selection {
  owner?: unknown; application?: unknown; id?: string; packageId?: string; name?: string; root?: string;
  source?: { root?: string }; consumers?: unknown[]; affectedOwners?: unknown[]; owners?: unknown[];
  files?: (string | { path: string })[]; moves?: { from: string; to: string }[];
  module?: string; feature?: string; path?: string; kind?: string; dependency?: unknown;
  dependencies?: unknown[]; install?: boolean; migration?: boolean; codegen?: boolean;
}
interface Details { path?: string | null; owners?: string[]; specifier?: string | null }
interface Limitation extends Details { code: string; message: string }
interface Tooling {
  typescript?: { projects?: string[]; lintProject?: string };
  tools?: Record<string, { projects?: string[]; config?: string; project?: string; directory?: string }>;
}
interface Discovery {
  discoverWorkspaceProjects?: (input: { root: string; inventory: Inventory; config: Model & { model: Model } }) => {
    projects: Parameters<typeof observeWorkspaceImports>[0]["projects"];
    errors: { message: string; field?: string; workspaceId?: string }[];
  };
}

const sourceExtension = /\.(?:[cm]?[jt]sx?)$/i;
const lockfiles = ["bun.lock", "bun.lockb", "npm-shrinkwrap.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock"];
const toolConfigName = /^(?:tsconfig(?:\.[^.]+)?\.json|(?:eslint|vite|vitest|knip|biome|jest|playwright)\.config\.[cm]?[jt]sx?|\.npmrc|\.yarnrc\.yml)$/i;
const within = (parent: string, child: string) => parent === "." || child === parent || child.startsWith(`${parent}/`);

function addLimitation(limitations: Map<string, Limitation>, code: string, message: string, fields: Details = {}) {
  const key = `${code}\0${fields.path ?? ""}\0${message}`;
  if (!limitations.has(key)) limitations.set(key, { code, message, ...fields });
}

function changeOwnerIds(scope: Selection | undefined, change: Selection | undefined) {
  const ids = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === "string" && value) ids.add(value);
    else if (value && typeof value === "object") {
      const owner = value as Record<string, unknown>;
      add(owner.id ?? owner.packageId ?? owner.applicationId ?? owner.workspaceId);
    }
  };
  add(scope?.owner ?? scope?.application ?? scope?.packageId ?? scope?.id);
  add(change?.owner ?? change?.source ?? change?.application ?? change?.packageId);
  for (const value of [change?.consumers, change?.affectedOwners, change?.owners]) {
    if (Array.isArray(value)) value.forEach(add);
  }
  return ids;
}

function selectedPaths(scope: Selection | undefined, change: Selection | undefined, inventory: Inventory, ownerNodes: Inventory["nodes"]) {
  const paths = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === "string" && value && !path.isAbsolute(value)) paths.add(value.replaceAll("\\", "/").replace(/^\.\//, ""));
  };
  add(scope?.path);
  add(change?.root);
  for (const file of change?.files ?? []) add(typeof file === "string" ? file : file?.path);
  for (const move of change?.moves ?? []) { add(move?.from); add(move?.to); }
  // An application owner may contain independent feature owners. When a change
  // explicitly names one feature, retain the application manifest/tooling as
  // owner evidence without fingerprinting every sibling feature's source.
  if (scope?.module !== "feature" && !scope?.feature) {
    for (const node of ownerNodes) add(node.root);
  }
  if (!paths.size && change?.source?.root) add(change.source.root);

  const sourceFiles = new Set(inventory.files.filter((file) => sourceExtension.test(file.path)).map((file) => file.path));
  const selectedFiles = new Set([...paths].filter((value) => sourceFiles.has(value)));
  const selectedRoots = [...paths].filter((value) => !sourceFiles.has(value));
  for (const file of sourceFiles) if (selectedRoots.some((root) => within(root, file))) selectedFiles.add(file);
  return { paths, selectedFiles, selectedRoots };
}

function configuredPaths(config: Model & { model: Model }, ownerNodes: Inventory["nodes"], inventory: Inventory) {
  const paths = new Set<string>();
  const add = (value: unknown) => { if (typeof value === "string" && value) paths.add(value.replaceAll("\\", "/").replace(/^\.\//, "")); };
  const tooling = (config.tooling ?? config.model?.tooling ?? {}) as Tooling;
  const typescript = tooling.typescript ?? {};
  for (const value of [...(typescript.projects ?? []), typescript.lintProject]) add(value);
  for (const tool of Object.values(tooling.tools ?? {})) {
    if (!tool || typeof tool !== "object") continue;
    for (const key of ["config", "project", "directory"] as const) add(tool[key]);
    for (const value of tool.projects ?? []) add(value);
  }
  const roots = ownerNodes.map((node) => node.root);
  for (const file of inventory.files) {
    if (!toolConfigName.test(path.posix.basename(file.path))) continue;
    if (path.posix.dirname(file.path) === "." || roots.some((root) => within(root, file.path))) paths.add(file.path);
  }
  return paths;
}

function referencesSelection(edge: Edge, selectedFiles: Set<string>, selectedRoots: string[], packageNames: Set<string>) {
  const target = edge.sourceTarget?.replaceAll("\\", "/");
  if (target && [...selectedFiles].some((file) => target === file || target.endsWith(`/${file}`))) return true;
  if (target && [...selectedRoots].some((root) => within(root, target))) return true;
  if (typeof edge.specifier === "string" && edge.specifier.startsWith(".")) {
    const lexicalTarget = path.posix.normalize(path.posix.join(path.posix.dirname(edge.path), edge.specifier));
    if ([...selectedFiles].some((file) => lexicalTarget === file || lexicalTarget.endsWith(`/${file}`)) ||
        [...selectedRoots].some((root) => within(root, lexicalTarget))) return true;
  }
  const candidates = Array.isArray(edge.candidates) ? edge.candidates.map((value) => String(value).replaceAll("\\", "/")) : [];
  if (candidates.some((candidate) => [...selectedFiles].some((file) => candidate === file || candidate.endsWith(`/${file}`)) ||
      [...selectedRoots].some((root) => within(root, candidate)))) return true;
  return (edge.specifier != null && packageNames.has(edge.specifier)) || [...packageNames].some((name) => edge.specifier?.startsWith(`${name}/`));
}

function managerCommands(manager: Inventory["manager"]) {
  const name = manager?.name;
  if (name === "pnpm") return ["pnpm install"];
  if (name === "yarn") return ["yarn install"];
  if (name === "bun") return ["bun install"];
  if (name === "npm") return ["npm install"];
  return [];
}

/**
 * Observe the repository-wide facts that can affect a planned owner/API change.
 * Source bytes enter the fingerprint only for the selected API and files which
 * actually refer to it; workspace metadata remains repository-wide evidence.
 */
export function observeMonorepoChange(root: string, parsedConfig: unknown, { scope, change }: { scope?: Selection; change?: Selection } = {}, { discoverWorkspaceProjects }: Discovery = {}): MonorepoObservation {
  if (typeof discoverWorkspaceProjects !== "function") throw new TypeError("discoverWorkspaceProjects service is required");
  const repositoryRoot = path.resolve(root);
  const model = resolveRepositoryModel(parsedConfig);
  const config = { ...model, model } as Model & Parameters<typeof discoverWorkspaceInventory>[0]["config"] &
    Parameters<typeof observeWorkspaceImports>[0]["config"];
  const selection = observeRepositorySelection(repositoryRoot, {
    respectGitignore: model.tooling.respectGitignore,
    ignores: Array.isArray(model.tooling.ignores) ? model.tooling.ignores : [],
  });
  const inventory = discoverWorkspaceInventory({ root: repositoryRoot, config, selection });
  const projectResult = discoverWorkspaceProjects({ root: repositoryRoot, config, inventory });
  const graph = observeWorkspaceImports({ root: repositoryRoot, config, inventory,
    projects: projectResult.projects, projectErrors: projectResult.errors, resolverContext: createResolverContext() });
  const limitations = new Map<string, Limitation>();
  for (const issue of inventory.issues) addLimitation(limitations, issue.code ?? "inventory-issue", issue.message, { path: issue.field });
  for (const error of projectResult.errors) addLimitation(limitations, "typescript-project-unknown", error.message, { path: error.field });
  for (const error of graph.errors) addLimitation(limitations, error.code ?? "import-observation-error", error.message, { path: error.field });

  const ids = changeOwnerIds(scope, change);
  const ownerNodes = inventory.nodes.filter((node) => ids.has(node.id) || ids.has(node.workspaceId) ||
    node.owner && ["applicationId", "packageId", "workspaceId"].some((key) => ids.has((node.owner as Record<string, string>)[key])));
  if (ids.size && !ownerNodes.length) addLimitation(limitations, "owner-scope-unresolved",
    "The requested owner does not resolve to a declared workspace; owner-specific source and manifest coverage is incomplete.", { owners: [...ids].sort() });
  const { paths: selectedPathsToObserve, selectedFiles, selectedRoots } = selectedPaths(scope, change, inventory, ownerNodes);
  const packageNames = new Set(ownerNodes.map((node) => node.manifest?.name).filter((name): name is string => typeof name === "string"));
  if (typeof change?.name === "string") packageNames.add(change.name);

  const relevantImports = graph.edges.filter((edge) => selectedFiles.has(edge.path) ||
    referencesSelection(edge, selectedFiles, selectedRoots, packageNames));
  const consumers = new Set((change?.consumers ?? []).filter((value) => typeof value === "string"));
  const collectConsumersAndLimitations = () => {
    for (const manifest of graph.manifests) {
      if (manifest.toWorkspaceId && (ids.has(manifest.toWorkspaceId) || ownerNodes.some((node) => node.id === manifest.toWorkspaceId)) &&
          manifest.fromWorkspaceId !== "$root" && !ids.has(manifest.fromWorkspaceId)) consumers.add(manifest.fromWorkspaceId);
    }
    for (const edge of relevantImports) {
      if (edge.fromWorkspaceId && !ids.has(edge.fromWorkspaceId) && edge.fromWorkspaceId !== "$root") consumers.add(edge.fromWorkspaceId);
    }
    for (const edge of graph.edges) if (edge.status === "unknown" || edge.unknown || edge.runtime === "unknown") {
      const relevantOwner = ids.has(edge.fromWorkspaceId) || consumers.has(edge.fromWorkspaceId);
      const maybeSelected = relevantOwner || referencesSelection(edge, selectedFiles, selectedRoots, packageNames);
      if (maybeSelected) addLimitation(limitations, "dynamic-or-unresolved-import",
        edge.reason ?? edge.runtimeReason ?? "An import could not be resolved to a stable repository target.",
        { path: edge.path, specifier: edge.specifier });
    }
    for (const edge of relevantImports) if (edge.status === "unknown" || edge.unknown || edge.runtime === "unknown") {
      addLimitation(limitations, "dynamic-or-unresolved-import",
        edge.reason ?? edge.runtimeReason ?? "An import could not be resolved to a stable repository target.",
        { path: edge.path, specifier: edge.specifier });
    }
  };
  collectConsumersAndLimitations();

  const affectedIds = new Set([...ids, ...consumers]);
  const relatedUnknownImports = graph.edges.filter((edge) => affectedIds.has(edge.fromWorkspaceId) &&
    (edge.status === "unknown" || edge.unknown || edge.runtime === "unknown"));
  const observedImports = [...new Map([...relevantImports, ...relatedUnknownImports].map((edge) =>
    [`${edge.path}\0${edge.line ?? ""}\0${edge.specifier ?? ""}`, edge])).values()];
  const affectedNodes = inventory.nodes.filter((node) => affectedIds.has(node.id) || affectedIds.has(node.workspaceId));
  const selectedSourceFiles = new Set([...selectedFiles]);
  for (const file of inventory.files) if (sourceExtension.test(file.path) && selectedRoots.some((item) => within(item, file.path))) selectedSourceFiles.add(file.path);
  const entries = new Map<string, PathState>();
  const observe = (relative: string | null) => {
    if (!relative || relative === ".monoatlas" || relative === ".monoatlas/.change-execution.lock" || relative.startsWith(".monoatlas/changes/")) return;
    if (entries.has(relative)) return;
    try { entries.set(relative, observeChangePath(repositoryRoot, relative)); }
    catch (error) {
      entries.set(relative, { path: relative, kind: "blocked", code: (error as NodeJS.ErrnoException).code ?? "observation-failed" });
      addLimitation(limitations, (error as NodeJS.ErrnoException).code === "SYMLINK_PATH" ? "symlink-not-followed" : "path-observation-failed",
        (error instanceof Error ? error.message : String(error)), { path: relative });
    }
  };

  const observeAffectedPaths = () => {
    // Root metadata and manager declarations affect package identity, exports,
    // workspace registration, lockfile state, and tool versions.
    for (const relative of ["package.json", "pnpm-workspace.yaml", ".npmrc", ".yarnrc.yml", ...lockfiles]) observe(relative);
    for (const node of affectedNodes) {
      observe(node.manifestPath);
      for (const filename of lockfiles) observe(path.posix.join(node.root, filename));
    }

    const toolingPaths = configuredPaths(config, affectedNodes, inventory);
    for (const relative of toolingPaths) observe(relative);
    for (const relative of selectedPathsToObserve) observe(relative);
    for (const relative of selectedRoots) {
      if (inventory.directories?.includes(relative)) observe(relative);
      for (const directory of inventory.directories ?? []) if (within(relative, directory)) observe(directory);
    }
    for (const file of selectedSourceFiles) observe(file);
    for (const edge of observedImports) observe(edge.path);
  };
  observeAffectedPaths();

  const installRequired = ["add-package", "add-server", "add-module", "extract-package"].includes(change?.kind ?? "") ||
    change?.dependency !== undefined || Array.isArray(change?.dependencies) || change?.install === true || change?.codegen === true || change?.migration === true;
  const verificationCommands = installRequired ? managerCommands(inventory.manager) : [];
  const commandWorkspaces = new Set([...affectedNodes].filter((node) => node.id !== "$root" && node.managed).map((node) => node.id));
  const appendWorkspaceVerification = () => {
    for (const workspaceId of [...commandWorkspaces].sort()) {
      const node = inventory.nodes.find((entry) => entry.id === workspaceId);
      const scripts = node?.manifest?.scripts ?? {};
      for (const script of ["build", "test"]) if (typeof scripts[script] === "string") {
        verificationCommands.push(inventory.manager?.name === "pnpm"
          ? `pnpm --filter ${node?.manifest.name ?? workspaceId} run ${script}`
          : `npm run ${script} --workspace ${node?.manifest.name ?? workspaceId}`);
      }
    }
  };
  appendWorkspaceVerification();
  if (!inventory.manager?.name) addLimitation(limitations, "package-manager-unknown",
    "The repository package manager is not declared; installation and verification commands cannot be selected safely.");

  return {
    manager: inventory.manager?.name ?? null,
    entries: [...entries.values()].sort((left, right) => left.path.localeCompare(right.path)),
    imports: observedImports.sort((left, right) => left.path.localeCompare(right.path) || (left.line ?? 0) - (right.line ?? 0) ||
      (left.specifier ?? "").localeCompare(right.specifier ?? "")),
    consumers: [...consumers].sort(),
    limitations: [...limitations.values()]
      .sort((left, right) => left.code.localeCompare(right.code) || (left.path ?? "").localeCompare(right.path ?? "")),
    verification: { commands: [...new Set(verificationCommands)] },
  };
}

interface MonorepoObservation {
  manager: string | null;
  entries: PathState[];
  imports: Edge[];
  consumers: string[];
  limitations: Limitation[];
  verification: { commands: string[] };
}
