import { architectureDecisionCatalog } from "#src/features/architecture/domain/decisions.js";
import type {
  ArchitectureImportContext, ArchitectureImportExplicitPortPolicy, ArchitectureImportPortAdapterPolicy,
  ArchitectureImportModel, ImportBoundaryPolicy,
} from "#src/features/architecture/domain/import-boundaries.types.js";
import { importBoundaryPolicyCatalog, matchesImportPolicySource } from "#src/features/architecture/domain/import-boundary-policies.js";
import type { ArchitectureReferenceNode, ReferenceArchitecture } from "#src/features/architecture/domain/model.types.js";
import { resolvePolicyEffectMetadata } from "#src/features/architecture/domain/policy-effect-metadata.js";
import { hasPortAdapterPolicyEvaluator } from "#src/features/architecture/domain/port-adapter-contract.js";
import { classifyUiModelFile } from "#src/features/architecture/domain/ui-model-contract.js";

type Entry = Pick<ArchitectureReferenceNode, "path" | "kind">;
type Boundaries = Map<string, ArchitectureReferenceNode>;
type Contexts = Map<string, ArchitectureImportContext>;

const codeFile = /\.(?:[cm]?[jt]s|[jt]sx|css)$/;
const signature = (context: ArchitectureImportContext) => JSON.stringify(context);
const within = (path: string, parent: string) => path === parent || path.startsWith(`${parent}/`);

function normalizedPath(path: unknown) {
  return typeof path === "string" && path.length > 0 && !path.startsWith("/") && !path.includes("\\") &&
    !path.split("/").some((part) => !part || part === "." || part === "..");
}

function referenceNodes(references: readonly ReferenceArchitecture[]) {
  const byPath: Boundaries = new Map();
  for (const reference of references) {
    if (reference.profile !== "feature-layered" || reference.version !== 2) throw new TypeError("Import directions require a v2 feature-layered reference.");
    for (const node of reference.nodes) {
      const previous = byPath.get(node.path);
      const contract = ({ nodeId, owner, kind, role, module, open, allowFiles, statePolicy, uiRole }: ArchitectureReferenceNode) =>
        JSON.stringify({ nodeId, owner, kind, role, module, open, allowFiles, statePolicy, uiRole });
      if (previous && contract(previous) !== contract(node)) throw new TypeError(`Conflicting import boundaries at "${node.path}".`);
      byPath.set(node.path, node);
    }
  }
  return byPath;
}

function boundaryFor(node: Entry, declared: Boundaries) {
  const exact = declared.get(node.path);
  if (exact) return exact.kind === node.kind ? exact : null;
  const parts = node.path.split("/");
  for (let length = parts.length - 1; length > 0; length -= 1) {
    const ancestor = declared.get(parts.slice(0, length).join("/"));
    if (!ancestor) continue;
    if (ancestor.kind === "file") return null;
    const directFile = length === parts.length - 1 && node.kind === "file";
    if (directFile && ancestor.allowFiles === false) return null;
    return ancestor.open || directFile && ancestor.allowFiles === true ? ancestor : null;
  }
  return null;
}

function boundaryType(node: ArchitectureReferenceNode, anchors: Boundaries) {
  if (node.owner !== "repository") {
    // Nested responsibilities (state, DTOs, cache) keep the enclosing layer's
    // dependency direction even when their own semantic role is more specific.
    for (const role of ["domain", "application", "infrastructure", "ui", "composition"]) {
      const layer = anchors.get(`${node.owner}:feature.${role}`);
      if (layer && within(node.path, layer.path)) return `feature-${role}`;
    }
    const feature = anchors.get(`${node.owner}:feature.boundary`);
    if (feature && within(node.path, feature.path)) return "feature-module";
    return null;
  }
  for (const [id, type] of [
    ["repository.tests", "test-only"], ["repository.app", "app-composition"],
    ["repository.shared-domain-dir", "shared-domain"], ["repository.shared-ui", "shared-ui"],
    ["repository.shared-lib", "shared-pure"], ["repository.shared", "shared"],
  ]) {
    const anchor = anchors.get(`repository:${id}`);
    if (anchor && within(node.path, anchor.path)) {
      if (type === "shared" && node.module === "transport") return "shared-transport";
      return type;
    }
  }
  return null;
}

function directContext(
  node: Entry, boundary: ArchitectureReferenceNode | null, anchors: Boundaries,
  explicitPortPolicies: Map<string, ArchitectureImportExplicitPortPolicy>,
  portAdapterPolicies: Map<string, ArchitectureImportPortAdapterPolicy>,
): ArchitectureImportContext | null {
  if (!boundary || node.path.endsWith("/.gitkeep")) return null;
  const type = boundaryType(boundary, anchors);
  if (!type) return null;
  if (node.kind === "directory" && !(boundary.open || boundary.allowFiles)) return null;
  const uiRole = classifyUiModelFile(boundary, node.path, node.kind).uiRole;
  const explicitPortPolicy = boundary.role === "infrastructure" ? explicitPortPolicies.get(boundary.owner) : null;
  const portAdapterPolicy = portAdapterPolicies.get(boundary.owner);
  return { type, role: boundary.role, ...(uiRole ? { uiRole } : {}), owner: boundary.owner, publicApi: boundary.role === "public-api",
    nodeId: boundary.nodeId, module: boundary.module, responsibility: boundary.responsibility, boundaryPath: boundary.path,
    ...(boundary.statePolicy ? { statePolicy: { ...boundary.statePolicy } } : {}),
    ...(["feature.ports-dir", "feature.ports-in-dir", "feature.ports-out-dir"].includes(boundary.nodeId)
      ? { explicitPortBoundary: boundary.path } : {}),
    ...(explicitPortPolicy ? { explicitPortApplicability: explicitPortPolicy.effect.applicability } : {}),
    ...(portAdapterPolicy ? { portAdapterApplicability: Object.fromEntries(Object.entries(portAdapterPolicy.effects)
      .map(([id, effect]) => [id, effect.applicability])) } : {}) };
}

/** Classify a source file or a declared directory with a single import responsibility. */
export function importRuleScopesForPath(
  reference: ReferenceArchitecture | null, boundary: ArchitectureReferenceNode | null, path: string,
): Map<string, { sourceType: string; policies: ImportBoundaryPolicy[]; }> | null {
  if (!boundary || reference?.profile !== "feature-layered") return null;
  const directory = boundary.path === path && boundary.kind === "directory";
  if (!directory && !codeFile.test(path)) return null;
  const anchors = new Map(reference.nodes.map((node) => [`${node.owner}:${node.nodeId}`, node]));
  const type = boundaryType(boundary, anchors);
  if (!type || type === "test-only") return null;
  const source = { type, publicApi: boundary.role === "public-api" };
  if (directory && reference.nodes.some((child) => child.path.startsWith(`${path}/`) &&
      (boundaryType(child, anchors) !== type || (child.role === "public-api") !== source.publicApi))) return null;
  const scopes = new Map<string, { sourceType: string; policies: ImportBoundaryPolicy[] }>();
  for (const policy of importBoundaryPolicyCatalog.policies) {
    if (!scopes.has(policy.ruleId)) scopes.set(policy.ruleId, { sourceType: type, policies: [] });
    if (matchesImportPolicySource(policy, source, true)) scopes.get(policy.ruleId)!.policies.push(policy);
  }
  return scopes;
}

function mergeContexts(target: Contexts, values: Iterable<ArchitectureImportContext>) {
  for (const context of values) target.set(signature(context), context);
}

/**
 * Resolve import boundaries once for a displayed projection. No filesystem,
 * runtime providers, rule exceptions or runtime collaboration flows are used.
 * Contexts are folded up the tree so grouping folders retain mixed permissions.

 */
export function resolveArchitectureImportModel(
  { references = [], nodes }: { references?: readonly ReferenceArchitecture[]; nodes?: readonly Entry[] } = {},
): ArchitectureImportModel {
  const declared = referenceNodes(references);
  const anchors = new Map([...declared.values()].map((node) => [`${node.owner}:${node.nodeId}`, node]));
  const portEffects = resolvePolicyEffectMetadata(architectureDecisionCatalog, references).effects;
  const explicitPortPolicies = new Map<string, ArchitectureImportExplicitPortPolicy>();
  for (const reference of references) {
    const owner = reference.nodes.find((node) => node.nodeId === "feature.infrastructure")?.owner;
    const effect = portEffects.find((entry) => entry.owner === owner && entry.definitionId === "explicit-port-dependencies");
    const infrastructure = reference.nodes.find((node) => node.owner === owner && node.nodeId === "feature.infrastructure");
    const boundaryNodes = reference.nodes.filter((node) => node.owner === owner &&
      ["feature.infrastructure", "feature.application", "feature.ports-dir", "feature.ports-in-dir", "feature.ports-out-dir"].includes(node.nodeId));
    if (owner && effect && infrastructure) explicitPortPolicies.set(owner, {
      effect: { definitionId: effect.definitionId, owner: effect.owner, applicability: effect.applicability },
      reference: { profile: reference.profile, version: reference.version, nodes: boundaryNodes },
      node: { owner: infrastructure.owner, role: infrastructure.role, path: infrastructure.path },
    });
  }
  const portAdapterPolicies = new Map<string, ArchitectureImportPortAdapterPolicy>();
  for (const reference of references) {
    const owner = reference.nodes.find((node) => node.role === "feature")?.owner;
    const effects = Object.fromEntries(portEffects.filter((effect) => effect.owner === owner &&
      effect.applicability !== "out-of-scope" && hasPortAdapterPolicyEvaluator(effect.definitionId))
      .map((effect) => [effect.definitionId, { definitionId: effect.definitionId, owner: effect.owner, applicability: effect.applicability }]));
    const nodes = reference.nodes.map(({ nodeId, owner: nodeOwner, path, role, module, responsibility }) =>
      ({ nodeId, owner: nodeOwner, path, role, module, responsibility }));
    if (owner && Object.keys(effects).length) portAdapterPolicies.set(owner, {
      effects,
      reference: { profile: reference.profile, version: reference.version, nodes },
    });
  }
  const entries = new Map<string, Entry & { sources: Contexts; targets: Contexts }>();
  for (const node of nodes ?? declared.values()) {
    if (!normalizedPath(node.path) || !["file", "directory"].includes(node.kind)) throw new TypeError("Import projection entries require a normalized path and a file or directory kind.");
    if (entries.has(node.path)) throw new TypeError(`Duplicate import projection path "${node.path}".`);
    const boundary = boundaryFor(node, declared);
    const context = directContext(node, boundary, anchors, explicitPortPolicies, portAdapterPolicies);
    const source = context && context.type !== "test-only" && (node.kind === "directory" || codeFile.test(node.path)) ? [context] : [];
    entries.set(node.path, { path: node.path, kind: node.kind, sources: new Map(source.map((value) => [signature(value), value])),
      targets: new Map(context ? [[signature(context), context]] : []) });
  }
  // Only immediate displayed ancestors receive summaries; skipped parents are
  // found by path segments, without scanning every source/target pair.
  for (const entry of [...entries.values()].sort((a, b) => b.path.split("/").length - a.path.split("/").length)) {
    const parts = entry.path.split("/");
    for (let length = parts.length - 1; length > 0; length -= 1) {
      const parent = entries.get(parts.slice(0, length).join("/"));
      if (!parent) continue;
      if (parent.kind !== "directory") throw new TypeError(`Import projection file "${parent.path}" cannot contain entries.`);
      mergeContexts(parent.sources, entry.sources.values());
      mergeContexts(parent.targets, entry.targets.values());
      break;
    }
  }
  return { apiVersion: "monoatlas.import-model/v1", enforcement: "not-evaluated",
    policies: importBoundaryPolicyCatalog.policies,
    explicitPortPolicies: Object.fromEntries(explicitPortPolicies),
    portAdapterPolicies: Object.fromEntries(portAdapterPolicies),
    sources: [...entries.values()].filter((entry) => entry.kind === "directory" && entry.sources.size > 0).map((entry) => entry.path),
    nodes: [...entries.values()].map((entry) => ({ path: entry.path, kind: entry.kind,
      sourceContexts: [...entry.sources.values()], targetContexts: [...entry.targets.values()] })) };
}
