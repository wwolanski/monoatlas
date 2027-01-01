const API_VERSION = "monoatlas.workspace-analysis-scope/v1";
const MANIFEST = /(?:^|\/)package\.json$/i;
const LOCKFILE = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock(?:b)?|deno\.lock)$/i;
const TOOLING_FILE = /(?:^|\/)(?:\.monoatlas(?:\/|$)|\.github(?:\/|$)|scripts(?:\/|$)|tools(?:\/|$)|\.npmrc$|\.yarnrc(?:\.yml)?$|\.pnp\.[^/]+$|pnpm-workspace\.yaml$|(?:tsconfig|jsconfig)(?:\.[^/]*)?\.json$|(?:eslint|stylelint)\.config\.[^/]+$|\.(?:eslintrc|stylelintrc|babelrc|prettierrc)(?:\.[^/]+)?$|(?:babel|biome|build|jest|knip|playwright|postcss|prettier|rollup|rspack|storybook|swc|tsup|unbuild|vite|vitest|webpack)\.config\.[^/]+$|(?:biome|knip)\.(?:json|jsonc)$|\.editorconfig$|\.gitignore$|Makefile$|justfile$|turbo\.json$|nx\.json$)/i;

interface Owner {
  kind: string;
  applicationId?: string;
  packageId?: string;
}

interface PackageContract {
  entries?: Record<string, { source?: string }>;
}

interface WorkspaceNode {
  id: string;
  managed?: boolean;
  root?: string;
  owner?: Owner | null;
  manifest?: { name?: string };
  packageContract?: PackageContract | null;
  contract?: PackageContract;
}

interface InventoryFile {
  path?: string;
  workspaceId?: string;
}

interface Inventory {
  nodes: WorkspaceNode[];
  files?: InventoryFile[];
}

interface Participant {
  id: string;
  workspaceId?: string;
  owner?: { kind?: string; workspaceId?: string };
}

interface ScopeModel {
  applications?: readonly Participant[];
  packages?: readonly (Participant & { root: string; contract?: PackageContract })[];
  system?: {
    contracts?: Record<string, { owner: string; publicEntry: string; schemas?: Record<string, { source?: string }> }>;
    operations?: Record<string, { owner: string; contract?: { id: string } }>;
    consumers?: Record<string, { owner: string; ownerKind?: "package"; contract: string; publicEntry: string }>;
  };
}

interface Observation {
  path?: string | null;
  workspaceId?: string | null;
  fromWorkspaceId?: string | null;
  host?: string | null;
  specifier?: string | null;
  status?: string | null;
  reason?: string | null;
}

interface GraphIssue extends Observation {
  field?: string | null;
  code?: string;
  message?: string;
  stage?: string;
  line?: number;
  column?: number;
}

interface Resolution {
  status?: string | null;
  reason?: string | null;
  packageName?: string | null;
  toWorkspaceId?: string | null;
}

interface Edge extends Observation, Resolution {
  runtime?: string;
  runtimeReason?: string;
  /** Resolved repository file selected by a source import. */
  sourceTarget?: string | null;
  target?: string | null;
  typeResolution?: Resolution;
}

interface Graph {
  nodes?: WorkspaceNode[];
  edges: Edge[];
  manifests?: { fromWorkspaceId?: string; toWorkspaceId?: string | null; name?: string }[];
  errors?: GraphIssue[];
  prerequisites?: GraphIssue[];
  unknown?: Observation[];
}

interface ScopeFact {
  path: string | null;
  workspaceId: string | null;
  host?: string | null;
  specifier: string | null;
  status: string | null;
  reason: string;
  stage?: string;
  line?: number;
  column?: number;
  conclusion?: "known-workspace-target" | "external-package";
}

type Request = { mode: "full" } | { mode: "selected"; owners: string[] } |
  { mode: "affected"; paths: string[]; baseRevision?: string };

interface ScopeInput {
  request?: unknown;
  inventory?: Inventory;
  graph?: Graph;
  model?: ScopeModel;
  relationships?: readonly { provider: string; consumer: string }[];
  additionalAffectedReasons?: readonly string[];
}

interface Scope {
  apiVersion: typeof API_VERSION;
  mode: Request["mode"];
  requested: unknown;
  selectedWorkspaceIds: string[];
  omittedWorkspaceIds: string[];
  fallbackReasons: string[];
  fallbackFacts: ScopeFact[];
  ruledOutFacts: ScopeFact[];
  full: boolean;
}

type Selection = Pick<Scope, "mode" | "requested"> & { selected: string[]; all: string[] } &
  Partial<Pick<Scope, "fallbackReasons" | "fallbackFacts" | "ruledOutFacts">>;
type Root = WorkspaceNode & { root: string };
type Neighbors = Map<string, Set<string>>;

const lexical = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;

function isRecord(value: unknown): value is object {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fail(message: string): never {
  throw new TypeError(`Invalid workspace analysis scope request: ${message}`);
}

function normalizedPath(value: unknown, label: string) {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) {
    fail(`${label} must be a non-empty repository-relative path.`);
  }
  const slashes = value.replaceAll("\\", "/").normalize("NFC");
  if (slashes.startsWith("/") || /^[A-Za-z]:/.test(slashes) || slashes.endsWith("/")) {
    fail(`${label} must be a repository-relative file path.`);
  }
  const parts = slashes.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) {
    fail(`${label} must not contain empty, dot, or traversal path segments.`);
  }
  return parts.join("/");
}

function managedNodes(inventory: Inventory | undefined) {
  if (!Array.isArray(inventory?.nodes)) return [];
  return inventory.nodes.filter((node) => node?.managed === true && typeof node.id === "string");
}

function allManagedIds(nodes: WorkspaceNode[]) {
  const syntheticRoot = nodes.some((node) => node.id === "$root" && node.owner?.kind === "repository");
  return [...new Set([...(syntheticRoot ? ["$root"] : []), ...nodes.map(({ id }) => id)])].sort(lexical);
}

function result({ mode, requested, selected, all, fallbackReasons = [], fallbackFacts = [], ruledOutFacts = [] }: Selection): Scope {
  const selectedWorkspaceIds = [...new Set([...(all.includes("$root") ? ["$root"] : []), ...selected])].sort(lexical);
  const selectedSet = new Set(selectedWorkspaceIds);
  const omittedWorkspaceIds = all.filter((id) => !(id === "$root" && all.includes("$root")) && !selectedSet.has(id));
  const full = omittedWorkspaceIds.length === 0;
  return {
    apiVersion: API_VERSION,
    mode,
    requested,
    selectedWorkspaceIds: full ? all : selectedWorkspaceIds,
    omittedWorkspaceIds: full ? [] : omittedWorkspaceIds,
    fallbackReasons: [...new Set(fallbackReasons)].sort(lexical),
    fallbackFacts: uniqueFacts(fallbackFacts),
    ruledOutFacts: uniqueFacts(ruledOutFacts),
    full,
  };
}

function uniqueFacts(facts: ScopeFact[]) {
  const byKey = new Map(facts.map((fact) => [JSON.stringify(fact), fact]));
  return [...byKey.values()].sort((left, right) => lexical(JSON.stringify(left), JSON.stringify(right)));
}

function cloneRequest(request: unknown): unknown {
  return request === undefined ? null : structuredClone(request);
}

function requestRecord(value: unknown): value is Record<string, unknown> {
  return isRecord(value);
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && !value.some((item: unknown) => typeof item !== "string");
}

function validateRequest(request: unknown): Request {
  if (request === undefined || request === null) return { mode: "full" };
  if (!requestRecord(request) || (request.mode !== "selected" && request.mode !== "affected")) {
    fail('expected { mode: "selected", owners } or { mode: "affected", paths, baseRevision? }.');
  }
  if (request.mode === "selected") {
    if (Object.keys(request).some((key) => !["mode", "owners"].includes(key))) fail("selected scope accepts only mode and owners.");
    if (!strings(request.owners) || request.owners.length === 0 || request.owners.some((id) => !id)) {
      fail("selected scope requires a non-empty owners array of workspace IDs or qualified application/package owners.");
    }
    if (new Set(request.owners).size !== request.owners.length) fail("selected owners must be unique.");
    return { mode: "selected", owners: [...request.owners].sort(lexical) };
  }
  if (Object.keys(request).some((key) => !["mode", "paths", "baseRevision"].includes(key))) fail("affected scope accepts mode, paths and optional baseRevision.");
  if (!strings(request.paths) || request.paths.length === 0) {
    fail("affected scope requires a non-empty paths array of repository-relative paths.");
  }
  if (request.baseRevision !== undefined && (typeof request.baseRevision !== "string" || !/^(?:[a-f\d]{40}|[a-f\d]{64})$/i.test(request.baseRevision))) {
    fail("baseRevision must be a 40- or 64-character hexadecimal Git object ID.");
  }
  const paths = request.paths.map((item, index) => normalizedPath(item, `paths[${index}]`));
  return { mode: "affected", paths: [...new Set(paths)].sort(lexical), ...(request.baseRevision ? { baseRevision: request.baseRevision } : {}) };
}

function nodeRoots(nodes: WorkspaceNode[]): Root[] {
  return nodes.map((node) => ({ ...node, root: (node.root ?? ".").normalize("NFC").replaceAll("\\", "/").replace(/\/$/, "") || "." }))
    .sort((left, right) => right.root.length - left.root.length || lexical(left.id, right.id));
}

function pathInside(root: string, filename: string) {
  return root === "." || filename === root || filename.startsWith(`${root}/`);
}

function workspaceForPath(filename: string, roots: Root[], inventoryFiles: InventoryFile[] = []) {
  const workspaceRoots = roots.filter((node) => node.root !== ".");
  const exact = workspaceRoots.find((node) => pathInside(node.root, filename));
  if (exact) return { node: exact, caseMismatch: false };
  const lower = filename.toLocaleLowerCase("en-US");
  const folded = workspaceRoots.find((node) => pathInside(node.root.toLocaleLowerCase("en-US"), lower));
  if (folded) return { node: folded, caseMismatch: true };
  // The synthetic repository node is useful for repository-wide selection,
  // but it does not own arbitrary paths. A root application/package is an
  // actual owner and may resolve paths that are not under a child workspace.
  const declaredRoot = roots.find((node) => node.root === "." && node.managed === true &&
    !(node.id === "$root" && node.owner?.kind === "repository"));
  if (declaredRoot) return { node: declaredRoot, caseMismatch: false };
  const rootOwned = inventoryFiles.some((file) => file?.path?.normalize?.("NFC").replaceAll("\\", "/") === filename && file.workspaceId === "$root");
  return rootOwned ? { node: roots.find((node) => node.id === "$root") ?? null, caseMismatch: false }
    : { node: null, caseMismatch: false };
}

function triggerReason(filename: string) {
  if (MANIFEST.test(filename)) return "workspace-manifest-change";
  if (LOCKFILE.test(filename)) return "lockfile-change";
  if (TOOLING_FILE.test(filename)) return "configuration-or-tooling-change";
  return null;
}

function inspectResolution(edge: Edge, resolution: Resolution, graphIds: Set<unknown>, packageOwners: Map<string, string>,
  safeFactKeys: Set<string>, unsafeFactKeys: Set<string>, fallbackFacts: ScopeFact[], ruledOutFacts: ScopeFact[]): boolean {
  const uncertain = ["unknown", "unresolved", "blocked", "missing-artifact"].includes(resolution.status ?? "") ||
    (resolution === edge && edge.runtime === "unknown");
  if (!uncertain) return false;
  const packageName = resolution.packageName ?? edge.packageName;
  const targetId = resolution.toWorkspaceId ?? (packageName == null ? undefined : packageOwners.get(packageName));
  const knownTarget = resolution.status !== "missing-artifact" && typeof targetId === "string" && graphIds.has(targetId);
  const packageSpecifier = edge.specifier;
  const matchesPackageSpecifier = typeof packageName === "string" && typeof packageSpecifier === "string" &&
    (packageSpecifier === packageName || packageSpecifier.startsWith(`${packageName}/`));
  const hasExternalPackageName = matchesPackageSpecifier && !packageOwners.has(packageName);
  const fact = {
    path: edge.path ?? null, workspaceId: edge.fromWorkspaceId ?? null, host: edge.host ?? null,
    specifier: edge.specifier ?? null, status: resolution.status ?? null,
    reason: resolution.reason ?? (resolution === edge ? edge.runtimeReason : null) ?? "Dependency target is unresolved.",
  };
  if (knownTarget || hasExternalPackageName) {
    ruledOutFacts.push({ ...fact, conclusion: knownTarget ? "known-workspace-target" : "external-package" });
    if (typeof fact.specifier === "string") safeFactKeys.add(`${fact.path ?? ""}\0${fact.specifier}`);
    return false;
  }
  fallbackFacts.push(fact);
  if (typeof fact.specifier === "string") unsafeFactKeys.add(`${fact.path ?? ""}\0${fact.specifier}`);
  return true;
}

function graphSafety(graph: Graph | undefined, managedIds: string[]) {
  const reasons: string[] = [];
  const fallbackFacts: ScopeFact[] = [];
  const ruledOutFacts: ScopeFact[] = [];
  if (!isRecord(graph) || !Array.isArray(graph.edges) || !Array.isArray(graph.nodes)) {
    return { reasons: ["workspace-graph-unavailable"], fallbackFacts, ruledOutFacts };
  }
  if (Array.isArray(graph.errors) && graph.errors.length) {
    reasons.push("workspace-graph-has-errors");
    fallbackFacts.push(...graph.errors.map((item) => ({ path: item.field ?? item.path ?? null,
      workspaceId: item.workspaceId ?? item.fromWorkspaceId ?? null, host: item.host ?? null,
      specifier: item.specifier ?? null, status: item.code ?? null,
      reason: item.message ?? item.reason ?? "A workspace graph observation failed.",
      ...(item.stage ? { stage: item.stage } : {}), ...(item.line ? { line: item.line } : {}),
      ...(item.column ? { column: item.column } : {}) })));
  }
  const safeFactKeys = new Set<string>();
  const unsafeFactKeys = new Set<string>();
  const graphIds = new Set(graph.nodes.map((node) => node?.id).filter((id) => typeof id === "string"));
  const packageOwners = packageNames(graph.nodes);
  const unsafeEdges = new Set<number>();
  if (managedIds.some((id) => !graphIds.has(id))) reasons.push("workspace-graph-missing-managed-node");
  for (const [index, edge] of graph.edges.entries()) {
    if (!isRecord(edge)) { reasons.push("workspace-graph-has-invalid-edge"); continue; }
    if (typeof edge.status !== "string") {
      reasons.push("workspace-graph-has-unknown-target");
      unsafeEdges.add(index);
    }
    if (typeof edge.fromWorkspaceId !== "string" || !graphIds.has(edge.fromWorkspaceId)) {
      reasons.push("workspace-graph-has-unknown-target");
      unsafeEdges.add(index);
    }
    for (const id of [edge.fromWorkspaceId, edge.toWorkspaceId]) {
      if (id !== null && id !== undefined && typeof id === "string" && !graphIds.has(id)) {
        reasons.push("workspace-graph-has-unknown-target");
        unsafeEdges.add(index);
      }
    }
    const resolutions = [edge, ...(isRecord(edge.typeResolution) ? [edge.typeResolution] : [])];
    for (const resolution of resolutions) {
      if (inspectResolution(edge, resolution, graphIds, packageOwners, safeFactKeys, unsafeFactKeys, fallbackFacts, ruledOutFacts)) {
        reasons.push("workspace-graph-has-unknown-target");
        unsafeEdges.add(index);
      }
    }
  }
  const unresolvedPrerequisites = (graph.prerequisites ?? []).filter((item) =>
    !safeFactKeys.has(`${item.field ?? item.path ?? ""}\0${item.specifier ?? ""}`) ||
    unsafeFactKeys.has(`${item.field ?? item.path ?? ""}\0${item.specifier ?? ""}`));
  if (unresolvedPrerequisites.length) {
    reasons.push("workspace-graph-has-prerequisites");
    for (const item of unresolvedPrerequisites) {
      const path = item.field ?? item.path ?? null;
      const matches = graph.edges.filter((edge) => isRecord(edge) && edge.path === path && edge.specifier === item.specifier);
      const missing = matches.filter((edge) => !fallbackFacts.some((fact) => fact.path === (edge.path ?? null) &&
        fact.specifier === (edge.specifier ?? null) && fact.host === (edge.host ?? null)));
      if (missing.length) {
        fallbackFacts.push(...missing.map((edge) => ({ path: edge.path ?? null, workspaceId: edge.fromWorkspaceId ?? null,
          host: edge.host ?? null, specifier: edge.specifier ?? null, status: item.code ?? edge.status ?? null,
          reason: item.message ?? edge.reason ?? "A graph prerequisite is unresolved.",
          ...(item.stage ? { stage: item.stage } : {}), ...(item.line ? { line: item.line } : {}) })));
      } else if (matches.length === 0) {
        fallbackFacts.push({ path, workspaceId: item.workspaceId ?? null, host: item.host ?? null,
          specifier: item.specifier ?? null, status: item.code ?? null,
          reason: item.message ?? "A graph prerequisite is unresolved.",
          ...(item.stage ? { stage: item.stage } : {}), ...(item.line ? { line: item.line } : {}) });
      }
    }
  }
  const representedUnknown = new Set(graph.edges.filter((edge) => isRecord(edge) &&
    (["unknown", "unresolved", "blocked", "missing-artifact"].includes(edge.status ?? "") || edge.runtime === "unknown"))
    .map((edge) => `${edge.path ?? ""}\0${edge.specifier ?? ""}\0${edge.fromWorkspaceId ?? ""}\0${edge.host ?? ""}`));
  const uncoveredUnknown = (Array.isArray(graph.unknown) ? graph.unknown : []).filter((item) => !representedUnknown.has(
    `${item.path ?? ""}\0${item.specifier ?? ""}\0${item.workspaceId ?? item.fromWorkspaceId ?? ""}\0${item.host ?? ""}`));
  if (uncoveredUnknown.length) {
    reasons.push("workspace-graph-has-unknown-facts");
    fallbackFacts.push(...uncoveredUnknown.map((item) => ({ path: item.path ?? null,
      workspaceId: item.workspaceId ?? item.fromWorkspaceId ?? null, specifier: item.specifier ?? null,
      status: item.status ?? null, reason: item.reason ?? "Unclassified graph fact is unknown." })));
  }
  for (const index of unsafeEdges) {
    const edge = graph.edges[index];
    if (!fallbackFacts.some((fact) => fact.path === (edge.path ?? null) && fact.specifier === (edge.specifier ?? null))) {
      fallbackFacts.push({ path: edge.path ?? null, workspaceId: edge.fromWorkspaceId ?? null,
        specifier: edge.specifier ?? null, status: edge.status ?? null,
        reason: edge.reason ?? edge.runtimeReason ?? "Dependency ownership or target is unknown." });
    }
  }
  return { reasons: [...new Set(reasons)], fallbackFacts, ruledOutFacts };
}

function packageNames(nodes: WorkspaceNode[]) {
  const names = new Map<string, string>();
  for (const node of nodes) {
    if (typeof node?.manifest?.name === "string") names.set(node.manifest.name, node.id);
  }
  return names;
}

function localWorkspaceEdges(graph: Graph, nodes: Root[], reverse = true) {
  const ids = new Set(nodes.map(({ id }) => id));
  const byName = packageNames(nodes);
  const neighbors = new Map(nodes.map(({ id }) => [id, new Set<string>()]));
  const add = (from?: string | null, to?: string | null) => {
    if (typeof from === "string" && typeof to === "string" && ids.has(from) && ids.has(to) && from !== to) {
      neighbors.get(reverse ? to : from)?.add(reverse ? from : to);
    }
  };
  for (const edge of graph.edges) {
    if (!isRecord(edge)) continue;
    const from = edge.fromWorkspaceId;
    let to = edge.toWorkspaceId;
    if (!to && typeof edge.packageName === "string") to = byName.get(edge.packageName);
    add(from, to);
    const typeTarget = edge.typeResolution?.toWorkspaceId;
    add(from, typeTarget);
  }
  for (const edge of graph.manifests ?? []) {
    if (!isRecord(edge)) continue;
    const from = edge.fromWorkspaceId;
    const to = edge.toWorkspaceId ?? (edge.name === undefined ? undefined : byName.get(edge.name));
    add(from, to);
  }
  return neighbors;
}

function systemRelationshipEdges(model: ScopeModel | undefined, nodes: Root[]) {
  const reverse = new Map(nodes.map(({ id }) => [id, new Set<string>()]));
  const byApplication = new Map((model?.applications ?? []).map((app) => [app.id, app.owner?.workspaceId ?? app.workspaceId]));
  const byPackage = new Map((model?.packages ?? []).map((pkg) => [pkg.id, pkg.owner?.workspaceId ?? pkg.workspaceId]));
  const addFamily = (ids: (string | undefined)[]) => {
    const distinct = [...new Set(ids.filter((id): id is string => id !== undefined && reverse.has(id)))];
    for (const owner of distinct) for (const peer of distinct) if (owner !== peer) reverse.get(owner)?.add(peer);
  };
  for (const [contractId, contract] of Object.entries(model?.system?.contracts ?? {})) {
    const contractWorkspace = byPackage.get(contract.owner);
    const family = [contractWorkspace];
    for (const operation of Object.values(model?.system?.operations ?? {})) {
      if (operation.contract?.id === contractId) family.push(byApplication.get(operation.owner));
    }
    for (const consumer of Object.values(model?.system?.consumers ?? {})) {
      if (consumer.contract === contractId && consumer.publicEntry === contract.publicEntry) {
        family.push(consumer.ownerKind === "package" ? byPackage.get(consumer.owner) : byApplication.get(consumer.owner));
      }
    }
    addFamily(family);
  }
  return reverse;
}

function workspaceClosure(seeds: string[], neighbors: Neighbors) {
  const selected = new Set(seeds);
  for (const id of selected) for (const neighbor of neighbors.get(id) ?? []) selected.add(neighbor);
  return selected;
}

/** Keep full discovery while limiting blockers to selected owners and their dependencies. */
export function scopedGraphUnknown<T extends Observation>(
  scope: Pick<Scope, "full" | "selectedWorkspaceIds" | "omittedWorkspaceIds">,
  inventory: Inventory, graph: Pick<Graph, "edges" | "manifests"> & { unknown: T[] },
): T[] {
  if (scope.full || graph.unknown.length === 0) return graph.unknown;
  const roots = nodeRoots(inventory.nodes);
  const relevant = workspaceClosure(scope.selectedWorkspaceIds, localWorkspaceEdges(graph, roots, false));
  const omitted = new Set(scope.omittedWorkspaceIds);
  return graph.unknown.filter((item) => {
    const filename = item.path?.replaceAll("\\", "/");
    const id = item.workspaceId ?? item.fromWorkspaceId ?? (filename ? workspaceForPath(filename, roots, inventory.files).node?.id : null);
    return id == null || relevant.has(id) || !omitted.has(id);
  });
}

function publicEntrySources(nodes: Root[]) {
  const output = new Map<string, Set<string>>();
  for (const node of nodes) {
    const sources = new Set<string>();
    for (const entry of Object.values(node.packageContract?.entries ?? node.contract?.entries ?? {})) {
      if (typeof entry?.source === "string") {
        sources.add(`${node.root === "." ? "" : `${node.root}/`}${entry.source}`.normalize("NFC").replaceAll("\\", "/"));
      }
    }
    output.set(node.id, sources);
  }
  return output;
}

function systemContractSources(model: ScopeModel | undefined) {
  const packageWorkspace = new Map((model?.packages ?? []).map((pkg) => [pkg.id, pkg.owner?.workspaceId ?? pkg.workspaceId]));
  const output = new Map<string, Set<string>>();
  for (const contract of Object.values(model?.system?.contracts ?? {})) {
    const workspaceId = packageWorkspace.get(contract.owner);
    if (!workspaceId) continue;
    const pkg = (model?.packages ?? []).find((item) => item.id === contract.owner);
    const entry = pkg?.contract?.entries?.[contract.publicEntry];
    const files = output.get(workspaceId) ?? new Set<string>();
    if (pkg && typeof entry?.source === "string") files.add(`${pkg.root}/${entry.source}`);
    for (const schema of Object.values(contract.schemas ?? {})) if (typeof schema.source === "string") files.add(schema.source);
    output.set(workspaceId, files);
  }
  for (const [id, files] of output) {
    output.set(id, new Set([...files].map((file) => file.normalize("NFC").replaceAll("\\", "/"))));
  }
  return output;
}

/** Resolve a conservative owner scope from explicit selection or changed paths. */
export function resolveWorkspaceAnalysisScope({ request, inventory, graph, model, relationships = [], additionalAffectedReasons = [] }: ScopeInput = {}): Scope {
  const parsed = validateRequest(request);
  const nodes = managedNodes(inventory);
  const all = allManagedIds(nodes);
  const ids = new Set(all);
  const requested = cloneRequest(request);

  if (parsed.mode === "full") return result({ mode: "full", requested, selected: all, all });

  if (parsed.mode === "selected") {
    const selected = parsed.owners.flatMap((owner) => {
      if (ids.has(owner)) return [owner];
      const separator = owner.indexOf(":");
      if (separator < 0) fail("unknown managed workspace ID \"" + owner + "\".");
      const kind = owner.slice(0, separator);
      const id = owner.slice(separator + 1);
      if (!["application", "package"].includes(kind) || !id) {
        fail("owner selector \"" + owner + "\" must use application:<id> or package:<id>.");
      }
      const matches = nodes.filter((node) => node.managed === true && node.owner?.kind === kind &&
        (kind === "application" ? node.owner.applicationId : node.owner.packageId) === id);
      if (!matches.length) fail("unknown managed " + kind + " owner \"" + id + "\".");
      if (matches.length > 1) fail("qualified " + kind + " owner \"" + id + "\" maps to multiple managed workspaces.");
      return [matches[0].id];
    });
    return result({ mode: "selected", requested, selected: [...new Set(selected)], all });
  }

  const roots = nodeRoots((inventory?.nodes ?? []).filter((node) => typeof node?.id === "string"));
  const seeds = new Set<string>();
  const reasons = new Set<string>();
  for (const reason of additionalAffectedReasons) reasons.add(reason);
  const normalizedPaths = parsed.paths;
  for (const filename of normalizedPaths) {
    const trigger = triggerReason(filename);
    if (trigger) reasons.add(trigger);
    const { node, caseMismatch } = workspaceForPath(filename, roots, inventory?.files);
    const target = filename.replaceAll("\\", "/").normalize("NFC");
    const dependencyConsumers = (graph?.edges ?? []).filter((edge) => {
      if (!isRecord(edge) || typeof edge.fromWorkspaceId !== "string") return false;
      const sourceTarget = edge.sourceTarget ?? edge.target;
      if (typeof sourceTarget !== "string") return false;
      const normalizedTarget = sourceTarget.replaceAll("\\", "/").normalize("NFC");
      return normalizedTarget === target || normalizedTarget.startsWith(`${target}/`);
    });
    if (!node && dependencyConsumers.length === 0) reasons.add("changed-path-owner-unknown");
    else if (caseMismatch) reasons.add("changed-path-case-mismatch");
    else {
      if (node?.managed === true) seeds.add(node.id);
      else if (node) reasons.add("changed-path-owner-unknown");
      for (const edge of dependencyConsumers) if (typeof edge.fromWorkspaceId === "string") seeds.add(edge.fromWorkspaceId);
    }
  }
  if (reasons.size) return result({ mode: "affected", requested, selected: all, all, fallbackReasons: [...reasons] });

  const safety = graphSafety(graph, all);
  if (!graph || safety.reasons.length) return result({ mode: "affected", requested, selected: all, all,
    fallbackReasons: safety.reasons, fallbackFacts: safety.fallbackFacts, ruledOutFacts: safety.ruledOutFacts });

  const publicSources = publicEntrySources(roots);
  const systemSources = systemContractSources(model);
  const publicOwners = new Set<string>();
  for (const filename of normalizedPaths) {
    for (const [workspaceId, sources] of publicSources) if (sources.has(filename)) publicOwners.add(workspaceId);
    for (const [workspaceId, sources] of systemSources) if (sources.has(filename)) publicOwners.add(workspaceId);
  }

  const observedEdges = localWorkspaceEdges(graph, roots);
  for (const { provider, consumer } of relationships) {
    if (observedEdges.has(consumer)) observedEdges.get(provider)?.add(consumer);
  }
  const systemEdges = systemRelationshipEdges(model, roots);
  for (const [owner, consumers] of systemEdges) for (const consumer of consumers) observedEdges.get(owner)?.add(consumer);
  // A public entry or declared system contract includes every registered consumer,
  // even when a consumer currently has no source import edge.
  const closure = workspaceClosure([...seeds, ...publicOwners], observedEdges);
  return result({ mode: "affected", requested, selected: [...closure], all, ruledOutFacts: safety.ruledOutFacts });
}
