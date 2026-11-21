const API_VERSION = "repoatlas.workspace-analysis-scope/v1";
const MANIFEST = /(?:^|\/)package\.json$/i;
const LOCKFILE = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock(?:b)?|deno\.lock)$/i;
const TOOLING_FILE = /(?:^|\/)(?:\.repoatlas(?:\/|$)|\.github(?:\/|$)|scripts(?:\/|$)|tools(?:\/|$)|\.npmrc$|\.yarnrc(?:\.yml)?$|\.pnp\.[^/]+$|pnpm-workspace\.yaml$|(?:tsconfig|jsconfig)(?:\.[^/]*)?\.json$|(?:eslint|stylelint)\.config\.[^/]+$|\.(?:eslintrc|stylelintrc|babelrc|prettierrc)(?:\.[^/]+)?$|(?:babel|biome|build|jest|knip|playwright|postcss|prettier|rollup|rspack|storybook|swc|tsup|unbuild|vite|vitest|webpack)\.config\.[^/]+$|(?:biome|knip)\.(?:json|jsonc)$|\.editorconfig$|\.gitignore$|Makefile$|justfile$|turbo\.json$|nx\.json$)/i;
const lexical = (left, right) => left < right ? -1 : left > right ? 1 : 0;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fail(message) {
  throw new TypeError(`Invalid workspace analysis scope request: ${message}`);
}

function normalizedPath(value, label) {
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

function managedNodes(inventory) {
  if (!Array.isArray(inventory?.nodes)) return [];
  return inventory.nodes.filter((node) => node?.managed === true && typeof node.id === "string");
}

function allManagedIds(nodes) {
  const syntheticRoot = nodes.some((node) => node.id === "$root" && node.owner?.kind === "repository");
  return [...new Set([...(syntheticRoot ? ["$root"] : []), ...nodes.map(({ id }) => id)])].sort(lexical);
}

function result({ mode, requested, selected, all, fallbackReasons = [] }) {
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
    full,
  };
}

function cloneRequest(request) {
  return request === undefined ? null : structuredClone(request);
}

function validateRequest(request) {
  if (request === undefined || request === null) return { mode: "full" };
  if (!isRecord(request) || !["selected", "affected"].includes(request.mode)) {
    fail('expected { mode: "selected", owners } or { mode: "affected", paths }.');
  }
  if (request.mode === "selected") {
    if (Object.keys(request).some((key) => !["mode", "owners"].includes(key))) fail("selected scope accepts only mode and owners.");
    if (!Array.isArray(request.owners) || request.owners.length === 0 || request.owners.some((id) => typeof id !== "string" || !id)) {
      fail("selected scope requires a non-empty owners array of workspace IDs.");
    }
    if (new Set(request.owners).size !== request.owners.length) fail("selected owners must be unique.");
    return { mode: "selected", owners: [...request.owners].sort(lexical) };
  }
  if (Object.keys(request).some((key) => !["mode", "paths"].includes(key))) fail("affected scope accepts only mode and paths.");
  if (!Array.isArray(request.paths) || request.paths.length === 0 || request.paths.some((item) => typeof item !== "string")) {
    fail("affected scope requires a non-empty paths array of repository-relative paths.");
  }
  const paths = request.paths.map((item, index) => normalizedPath(item, `paths[${index}]`));
  return { mode: "affected", paths: [...new Set(paths)].sort(lexical) };
}

function nodeRoots(nodes) {
  return nodes.map((node) => ({ ...node, root: (node.root ?? ".").normalize("NFC").replaceAll("\\", "/").replace(/\/$/, "") || "." }))
    .sort((left, right) => right.root.length - left.root.length || lexical(left.id, right.id));
}

function pathInside(root, filename) {
  return root === "." || filename === root || filename.startsWith(`${root}/`);
}

function workspaceForPath(filename, roots, inventoryFiles = []) {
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

function triggerReason(filename) {
  if (MANIFEST.test(filename)) return "workspace-manifest-change";
  if (LOCKFILE.test(filename)) return "lockfile-change";
  if (TOOLING_FILE.test(filename)) return "configuration-or-tooling-change";
  return null;
}

function graphSafetyReasons(graph, managedIds) {
  const reasons = [];
  if (!isRecord(graph) || !Array.isArray(graph.edges) || !Array.isArray(graph.nodes)) return ["workspace-graph-unavailable"];
  if (Array.isArray(graph.unknown) && graph.unknown.length) reasons.push("workspace-graph-has-unknown-facts");
  if (Array.isArray(graph.errors) && graph.errors.length) reasons.push("workspace-graph-has-errors");
  if (Array.isArray(graph.prerequisites) && graph.prerequisites.length) reasons.push("workspace-graph-has-prerequisites");
  const graphIds = new Set(graph.nodes.map((node) => node?.id).filter((id) => typeof id === "string"));
  if (managedIds.some((id) => !graphIds.has(id))) reasons.push("workspace-graph-missing-managed-node");
  for (const edge of graph.edges) {
    if (!isRecord(edge)) { reasons.push("workspace-graph-has-invalid-edge"); continue; }
    if (typeof edge.status !== "string") reasons.push("workspace-graph-has-unknown-target");
    if (["unknown", "unresolved", "blocked", "missing-artifact"].includes(edge.status) || edge.runtime === "unknown") {
      reasons.push("workspace-graph-has-unknown-target");
    }
    if (typeof edge.fromWorkspaceId !== "string" || !graphIds.has(edge.fromWorkspaceId)) reasons.push("workspace-graph-has-unknown-target");
    for (const id of [edge.fromWorkspaceId, edge.toWorkspaceId]) {
      if (id !== null && id !== undefined && typeof id === "string" && !graphIds.has(id)) reasons.push("workspace-graph-has-unknown-target");
    }
  }
  return [...new Set(reasons)];
}

function localWorkspaceEdges(graph, nodes, reverse = true) {
  const ids = new Set(nodes.map(({ id }) => id));
  const byName = new Map(nodes.map((node) => [node.manifest?.name, node.id]).filter(([name]) => typeof name === "string"));
  const neighbors = new Map(nodes.map(({ id }) => [id, new Set()]));
  const add = (from, to) => {
    if (ids.has(from) && ids.has(to) && from !== to) neighbors.get(reverse ? to : from).add(reverse ? from : to);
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
    const to = edge.toWorkspaceId ?? byName.get(edge.name);
    add(from, to);
  }
  return neighbors;
}

function systemRelationshipEdges(model, nodes) {
  const reverse = new Map(nodes.map(({ id }) => [id, new Set()]));
  const byApplication = new Map((model?.applications ?? []).map((app) => [app.id, app.owner?.workspaceId ?? app.workspaceId]));
  const byPackage = new Map((model?.packages ?? []).map((pkg) => [pkg.id, pkg.owner?.workspaceId ?? pkg.workspaceId]));
  const addFamily = (ids) => {
    const distinct = [...new Set(ids.filter((id) => reverse.has(id)))];
    for (const owner of distinct) for (const peer of distinct) if (owner !== peer) reverse.get(owner).add(peer);
  };
  for (const [contractId, contract] of Object.entries(model?.system?.contracts ?? {})) {
    const contractWorkspace = byPackage.get(contract.owner);
    const family = [contractWorkspace];
    for (const operation of Object.values(model.system.operations ?? {})) {
      if (operation.contract?.id === contractId) family.push(byApplication.get(operation.owner));
    }
    for (const consumer of Object.values(model.system.consumers ?? {})) {
      if (consumer.contract === contractId && consumer.publicEntry === contract.publicEntry) family.push(byApplication.get(consumer.owner));
    }
    addFamily(family);
  }
  return reverse;
}

function workspaceClosure(seeds, neighbors) {
  const selected = new Set(seeds);
  for (const id of selected) for (const neighbor of neighbors.get(id) ?? []) selected.add(neighbor);
  return selected;
}

/** Keep full discovery while limiting blockers to selected owners and their dependencies. */
export function scopedGraphUnknown(scope, inventory, graph) {
  if (scope.full || graph.unknown.length === 0) return graph.unknown;
  const roots = nodeRoots(inventory.nodes);
  const relevant = workspaceClosure(scope.selectedWorkspaceIds, localWorkspaceEdges(graph, roots, false));
  const omitted = new Set(scope.omittedWorkspaceIds);
  return graph.unknown.filter((item) => {
    const filename = item.path?.replaceAll("\\", "/");
    const id = item.workspaceId ?? item.fromWorkspaceId ?? (filename ? workspaceForPath(filename, roots, inventory.files).node?.id : null);
    return relevant.has(id) || !omitted.has(id);
  });
}

function publicEntrySources(nodes) {
  const output = new Map();
  for (const node of nodes) {
    const sources = new Set();
    for (const entry of Object.values(node.packageContract?.entries ?? node.contract?.entries ?? {})) {
      if (typeof entry?.source === "string") {
        sources.add(`${node.root === "." ? "" : `${node.root}/`}${entry.source}`.normalize("NFC").replaceAll("\\", "/"));
      }
    }
    output.set(node.id, sources);
  }
  return output;
}

function systemContractSources(model) {
  const packageWorkspace = new Map((model?.packages ?? []).map((pkg) => [pkg.id, pkg.owner?.workspaceId ?? pkg.workspaceId]));
  const output = new Map();
  for (const contract of Object.values(model?.system?.contracts ?? {})) {
    const workspaceId = packageWorkspace.get(contract.owner);
    if (!workspaceId) continue;
    const pkg = (model.packages ?? []).find((item) => item.id === contract.owner);
    const entry = pkg?.contract?.entries?.[contract.publicEntry];
    const files = output.get(workspaceId) ?? new Set();
    if (typeof entry?.source === "string") files.add(`${pkg.root}/${entry.source}`);
    for (const schema of Object.values(contract.schemas ?? {})) if (typeof schema.source === "string") files.add(schema.source);
    output.set(workspaceId, files);
  }
  for (const [id, files] of output) {
    output.set(id, new Set([...files].map((file) => file.normalize("NFC").replaceAll("\\", "/"))));
  }
  return output;
}

/** Resolve a conservative owner scope from explicit selection or changed paths. */
export function resolveWorkspaceAnalysisScope({ request, inventory, graph, model } = {}) {
  const parsed = validateRequest(request);
  const nodes = managedNodes(inventory);
  const all = allManagedIds(nodes);
  const ids = new Set(all);
  const requested = cloneRequest(request);

  if (parsed.mode === "full") return result({ mode: "full", requested, selected: all, all });

  if (parsed.mode === "selected") {
    for (const id of parsed.owners) if (!ids.has(id)) fail(`unknown managed workspace ID "${id}".`);
    return result({ mode: "selected", requested, selected: parsed.owners, all });
  }

  const roots = nodeRoots((inventory?.nodes ?? []).filter((node) => typeof node?.id === "string"));
  const seeds = new Set();
  const reasons = new Set();
  const normalizedPaths = parsed.paths;
  for (const filename of normalizedPaths) {
    const trigger = triggerReason(filename);
    if (trigger) reasons.add(trigger);
    const { node, caseMismatch } = workspaceForPath(filename, roots, inventory?.files);
    if (!node) reasons.add("changed-path-owner-unknown");
    else if (caseMismatch) reasons.add("changed-path-case-mismatch");
    else if (node.managed !== true) reasons.add("changed-path-owner-unknown");
    else seeds.add(node.id);
  }
  if (reasons.size) return result({ mode: "affected", requested, selected: all, all, fallbackReasons: [...reasons] });

  const unsafeGraph = graphSafetyReasons(graph, all);
  if (unsafeGraph.length) return result({ mode: "affected", requested, selected: all, all, fallbackReasons: unsafeGraph });

  const publicSources = publicEntrySources(roots);
  const systemSources = systemContractSources(model);
  const publicOwners = new Set();
  for (const filename of normalizedPaths) {
    for (const [workspaceId, sources] of publicSources) if (sources.has(filename)) publicOwners.add(workspaceId);
    for (const [workspaceId, sources] of systemSources) if (sources.has(filename)) publicOwners.add(workspaceId);
  }

  const observedEdges = localWorkspaceEdges(graph, roots);
  const systemEdges = systemRelationshipEdges(model, roots);
  for (const [owner, consumers] of systemEdges) for (const consumer of consumers) observedEdges.get(owner)?.add(consumer);
  // A public entry or declared system contract includes every registered consumer,
  // even when a consumer currently has no source import edge.
  const closure = workspaceClosure([...seeds, ...publicOwners], observedEdges);
  return result({ mode: "affected", requested, selected: [...closure], all });
}
