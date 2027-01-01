import { elementSupportsOwner } from "#src/features/architecture/domain/architecture-elements.js";
import type { ArchitectureElement } from "#src/features/architecture/domain/architecture-elements.types.js";
import { exportOrigins, forwardedBindings, infrastructureExposure } from "#src/features/architecture/domain/export-origin.js";
import type { ExportEdge } from "#src/features/architecture/domain/export-origin.types.js";
import { contractChecks, evaluatePackageContractGraph, packageContractRuleIds } from "#src/features/architecture/domain/package-contract-graph.js";
import type { ContractEdge, ContractGraph, ContractNode } from "#src/features/architecture/domain/package-contract-graph.types.js";
import { evaluatePackageFeatureBoundaries, packageFeatureRuleIds } from "#src/features/architecture/domain/package-feature-boundaries.js";
import { evaluatePackagePrivacy, packagePrivacyRuleIds, packagePrivacyRules } from "#src/features/architecture/domain/package-public-api.js";
import { evaluatePackageSharedBoundaries, packageSharedRuleIds, packageSharedRules } from "#src/features/architecture/domain/package-shared-boundaries.js";
import { publicSurface } from "#src/features/architecture/domain/public-surface.js";
import type { RepositoryPackage } from "#src/features/architecture/domain/repository-model.types.js";
import { typeDeclarationPackageName } from "#src/features/architecture/domain/type-declaration-package.js";

type PackagePolicy = Partial<RepositoryPackage["policy"]>;
interface Owner { unitId?: string; kind?: string; applicationId?: string; packageId?: string }
interface Node extends ContractNode {
  owner?: Owner | null;
  manifest?: { name?: string; monoatlas?: { packagePolicy?: PackagePolicy } };
  packagePolicy?: RepositoryPackage["policy"] | null;
  observedRoles?: Readonly<Record<string, string>>;
  packageContract?: RepositoryPackage["contract"] | null;
  policy?: PackagePolicy;
  allowedDependencies?: readonly string[] | null;
}
interface Edge extends ContractEdge, Omit<ExportEdge, keyof ContractEdge> {
  fromWorkspaceId: string;
  fromOwner?: Owner;
  toOwner?: Owner;
  kind?: string;
  form?: string;
  toolingConfig?: boolean;
  observationOnly?: boolean;
  public?: boolean;
  declarationProvider?: { kind?: string; packageName?: string; installedVersion?: string; installedManifest?: string };
}
interface Graph extends ContractGraph {
  nodes: Node[];
  edges: Edge[];
  featureFiles?: { workspaceId: string; path: string; moduleEntry?: boolean; hasNamedExport?: boolean; infrastructureOwner?: string }[];
}
interface Finding {
  ruleId: string; path: string; line?: number; column?: number; details: string; chain?: readonly string[] | readonly object[]; steps?: object[];
}

const RULE = Object.freeze({
  unlisted: "DEPS-003",
  cycles: "DEPS-005",
  productionDependency: "DEPS-015",
  privatePackageImport: "BOUNDARY-017",
  forbiddenPackageDependency: "BOUNDARY-018",
  applicationDependency: "BOUNDARY-043",
  packageApplicationDependency: "BOUNDARY-044",
});

interface GraphOwnerFacts {
  node: Pick<Node, "id" | "owner" | "packagePolicy" | "packageContract" | "contract" | "observedRoles">;
  browserRoots?: readonly { workspaceId: string }[];
  productionRoots?: readonly { workspaceId: string }[];
}

function graphChecks(facts?: GraphOwnerFacts) {
  const checks: { ruleId: string; element: ArchitectureElement }[] = [];
  function include(element: ArchitectureElement, ...ids: string[]) {
    for (const ruleId of ids) checks.push({ ruleId, element });
  }
  const policy = facts?.node.packagePolicy;
  include("source", RULE.unlisted, RULE.cycles, RULE.privatePackageImport);
  include("workspace", RULE.productionDependency);
  if (!facts || (policy?.enabled && policy.allowedDependencies !== null)) include("packageContract", RULE.forbiddenPackageDependency);
  include("application", RULE.applicationDependency);
  include("packageContract", RULE.packageApplicationDependency);
  if (!facts) checks.push(...contractChecks());
  else if (facts.node.owner?.kind === "package") {
    const active = packageContractRuleIds(facts.node);
    checks.push(...contractChecks().filter(({ ruleId }) => active.includes(ruleId)));
  } else {
    checks.push(...contractChecks({
      exported: false, publicTypes: false, published: false,
      browser: !!facts.browserRoots?.some(({ workspaceId }) => workspaceId === facts.node.id),
      production: !!facts.productionRoots?.some(({ workspaceId }) => workspaceId === facts.node.id),
    }));
  }
  if (!facts || (policy?.enabled && policy.layout === "feature-layered")) include("packageFeature", ...packageFeatureRuleIds);
  include("packageFeature", ...(facts ? packageSharedRules(policy, facts.node.observedRoles) : packageSharedRuleIds));
  include("packageFeature", ...(facts ? packagePrivacyRules(policy, facts.node.observedRoles) : packagePrivacyRuleIds));
  if (!facts || facts.node.owner?.kind === "application") {
    include("moduleEntry", "API-020");
    include("feature", "API-001", "API-025", "BOUNDARY-008");
  }
  return checks;
}

const graphElements = new Map(graphChecks().map(({ ruleId, element }) => [ruleId, element]));
export const graphRuleIds = Object.freeze([...graphElements.keys()]);
export function graphRuleElement(id: string): ArchitectureElement | undefined {
  return graphElements.get(id);
}

export function workspaceGraphRuleIds(profile: string, facts: GraphOwnerFacts): string[] {
  return graphChecks(facts).filter(({ element }) => elementSupportsOwner(element, profile)).map(({ ruleId }) => ruleId);
}

const dependencySections = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
const productionSections = ["dependencies", "peerDependencies", "optionalDependencies"];
const managedOwner = (owner?: Owner | null) => owner?.kind === "application" || owner?.kind === "business-unit" || owner?.kind === "package";
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const runtimeSourcePath = (value: unknown): value is string => text(value) && /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(value) && !/\.d\.[cm]?ts$/i.test(value);

function declaredIn(manifest: unknown, sections: string[], packageName: string) {
  return object(manifest) && sections.some((section) => object(manifest[section]) && Object.hasOwn(manifest[section], packageName));
}

function hasDeclaredTypeProvider(edge: Edge, manifest: unknown) {
  const provider = edge.declarationProvider;
  if (edge.kind !== "type" || edge.runtime !== "erased" || provider?.kind !== "types" || !text(edge.packageName) || !text(provider.packageName)) return false;
  return provider.packageName === typeDeclarationPackageName(edge.packageName) && text(provider.installedVersion) &&
    text(provider.installedManifest) && declaredIn(manifest, dependencySections, provider.packageName);
}

function finding(ruleId: string, edge: Edge, details: string, chain?: string[]) {
  return {
    ruleId,
    path: text(edge?.path) ? edge.path : "",
    ...(edge.line !== undefined && Number.isInteger(edge.line) && edge.line > 0 ? { line: edge.line } : {}),
    ...(edge.column !== undefined && Number.isInteger(edge.column) && edge.column > 0 ? { column: edge.column } : {}),
    details,
    ...(chain ? { chain } : {}),
  };
}

function* cycleWitnesses(adjacency: Map<string, Edge[]>, targetForEdge: (edge: Edge) => string) {
  const visited = new Set();
  const activeIndex = new Map<string, number>();

  for (const start of adjacency.keys()) {
    if (visited.has(start)) continue;
    visited.add(start);
    activeIndex.set(start, 0);
    const stack: { node: string; outgoing: Iterator<Edge, undefined>; incoming: Edge | null }[] = [{ node: start, outgoing: adjacency.get(start)!.values(), incoming: null }];

    while (stack.length) {
      const current = stack.at(-1)!;
      const { value: edge, done } = current.outgoing.next();
      if (done) {
        activeIndex.delete(current.node);
        stack.pop();
        continue;
      }
      const target = targetForEdge(edge);
      if (activeIndex.has(target)) {
        const cycle = stack.slice(activeIndex.get(target));
        yield {
          nodes: [...cycle.map((frame) => frame.node), target],
          edges: [...cycle.slice(1).map((frame) => frame.incoming!), edge],
        };
      } else if (!visited.has(target)) {
        visited.add(target);
        activeIndex.set(target, stack.length);
        stack.push({ node: target, outgoing: adjacency.get(target)!.values(), incoming: edge });
      }
    }
  }
}

export function runtimeCycles(nodes: ReadonlyMap<string, Pick<Node, "owner" | "managed">>, edges: readonly Edge[]): Finding[] {
  const selected = new Set([...nodes].filter(([, node]) => node.managed === true && managedOwner(node.owner)).map(([id]) => id));
  const adjacency = new Map<string, Edge[]>([...selected].map((id) => [id, []]));
  for (const edge of edges) {
    if ((edge.runtime ?? edge.kind) !== "value" || edge.status !== "resolved" || edge.fromWorkspaceId === edge.toWorkspaceId ||
        !adjacency.has(edge.fromWorkspaceId) || !edge.toWorkspaceId || !adjacency.has(edge.toWorkspaceId)) continue;
    adjacency.get(edge.fromWorkspaceId)!.push(edge);
  }
  const findings = [];
  const seen = new Set();
  for (const { nodes: cycleNodes, edges: cycleEdges } of cycleWitnesses(adjacency, (edge) => edge.toWorkspaceId!)) {
    // A DFS back edge closes at its active ancestor. Parallel imports can
    // repeat this path, but the same traversal cannot rotate its start.
    const key = JSON.stringify(cycleNodes);
    if (seen.has(key)) continue;
    seen.add(key);
    const label = cycleNodes.join(" -> ");
    const steps = cycleEdges.map((item) => ({ path: item.path, line: item.line, specifier: item.specifier, target: item.target,
      from: item.fromWorkspaceId, to: item.toWorkspaceId, conditions: item.conditions ?? [] }));
    findings.push({ ...finding(RULE.cycles, cycleEdges.at(-1)!,
      `Runtime workspace dependency cycle: ${label}. Move the shared contract or behavior into a lower-level package.`, cycleNodes), steps });
  }
  return findings;
}

function sourceCycleSteps(edges: Edge[], host: string) {
  return edges.map((edge) => ({
    path: edge.path,
    line: edge.line,
    column: edge.column,
    specifier: edge.specifier,
    target: edge.sourceTarget,
    from: edge.path,
    to: edge.sourceTarget,
    host,
    conditions: edge.conditions ?? [],
  }));
}

function runtimeSourceCycles(nodes: Map<string, Node>, edges: Edge[]) {
  const graphs = new Map<string, { host: string; workspaceId: string; adjacency: Map<string, Edge[]> }>();
  for (const edge of edges) {
    const workspaceId = edge.fromWorkspaceId;
    const workspace = nodes.get(workspaceId);
    if (edge.runtime !== "value" || edge.status !== "resolved" || edge.testOnly === true || edge.toolingConfig === true ||
        edge.asset === true || !text(edge.host) || workspaceId !== edge.toWorkspaceId || !workspace?.managed || !managedOwner(workspace.owner) ||
        !runtimeSourcePath(edge.path) || !runtimeSourcePath(edge.sourceTarget)) continue;
    const key = `${edge.host}\0${workspaceId}`;
    if (!graphs.has(key)) graphs.set(key, { host: edge.host, workspaceId, adjacency: new Map() });
    const graph = graphs.get(key)!.adjacency;
    if (!graph.has(edge.path)) graph.set(edge.path, []);
    if (!graph.has(edge.sourceTarget)) graph.set(edge.sourceTarget, []);
    graph.get(edge.path)!.push(edge);
  }
  const findings = [];
  for (const { host, workspaceId, adjacency } of graphs.values()) {
    for (const { nodes: chain, edges: edgesInCycle } of cycleWitnesses(adjacency, (edge) => edge.sourceTarget!)) {
      const label = chain.join(" -> ");
      const cycleFinding = finding(RULE.cycles, edgesInCycle.at(-1)!,
        `Runtime source dependency cycle in workspace ${workspaceId} (${host}): ${label}.`, chain);
      findings.push({ ...cycleFinding, steps: sourceCycleSteps(edgesInCycle, host) });
    }
  }
  return findings;
}

function packageAllowedDependencies(node: Node) {
  if (Array.isArray(node?.allowedDependencies) && node.allowedDependencies.every(text)) return node.allowedDependencies;
  const policy = node?.packagePolicy ?? node?.policy ?? node?.manifest?.monoatlas?.packagePolicy;
  if (Array.isArray(policy?.allowedDependencies) && policy.allowedDependencies.every(text)) return policy.allowedDependencies;
  return null;
}

function packagePolicy(node: Node) {
  return node?.packagePolicy ?? node?.policy ?? node?.manifest?.monoatlas?.packagePolicy ?? null;
}

function packagePolicyEnabled(node: Node) {
  return packagePolicy(node)?.enabled !== false;
}

function knownManifestEdge(edge: Edge) {
  return ["resolved", "unresolved", "blocked", "missing-artifact"].includes(edge.status);
}

function knownOwnedTarget(edge: Edge) {
  return edge.status === "resolved" || (edge.status === "missing-artifact" && text(edge.sourceTarget));
}

function runtimeToolingPaths(edges: Edge[]) {
  const toolingImports = new Map<string, string[]>(edges.filter((edge) => edge.toolingConfig === true).map((edge) => [edge.path, []]));
  const reachable = new Set<string>();
  if (!toolingImports.size) return reachable;
  for (const edge of edges) {
    const target = edge.sourceTarget ?? edge.target;
    if (!target || !toolingImports.has(target) || !knownOwnedTarget(edge) || edge.asset === true ||
        edge.testOnly === true || (edge.runtime ?? edge.kind) !== "value") continue;
    if (toolingImports.has(edge.path)) toolingImports.get(edge.path)!.push(target);
    else reachable.add(target);
  }
  for (const file of reachable) for (const target of toolingImports.get(file)!) reachable.add(target);
  return reachable;
}

function isWorkspaceGraph(input: unknown): input is Graph {
  return object(input) && Array.isArray(input.nodes) && Array.isArray(input.edges);
}

function evaluateManifestDependencies(edge: Edge, from: Node | undefined, toolingUsedAtRuntime: Set<string>, findings: Finding[]) {
  const importerIsManaged = from && from.managed !== false && (edge.fromWorkspaceId === "$root" || managedOwner(from.owner));
  const sameWorkspaceReference = edge.fromWorkspaceId === edge.toWorkspaceId;
  if (text(edge.packageName) && importerIsManaged && !sameWorkspaceReference && object(from.manifest) &&
      !declaredIn(from.manifest, dependencySections, edge.packageName) && !hasDeclaredTypeProvider(edge, from.manifest)) {
    findings.push(finding(RULE.unlisted, edge, `Package "${edge.packageName}" is imported but is not declared in the importing workspace manifest. Declare it in the manifest section appropriate to its use.`));
  }

  if (text(edge.packageName) && !sameWorkspaceReference && from?.managed === true && managedOwner(from.owner) &&
      (edge.runtime ?? edge.kind) === "value" && edge.testOnly !== true &&
      (edge.toolingConfig !== true || toolingUsedAtRuntime.has(edge.path)) && object(from.manifest) &&
      declaredIn(from.manifest, ["devDependencies"], edge.packageName) &&
      !declaredIn(from.manifest, productionSections, edge.packageName)) {
    findings.push(finding(RULE.productionDependency, edge, `Production value import "${edge.packageName}" is declared only as a devDependency. Declare the runtime contract in dependencies, or use a role-appropriate peerDependencies or optionalDependencies entry.`));
  }

}

function evaluatePackageImport(edge: Edge, from: Node | undefined, to: Node | undefined, findings: Finding[]) {
  const sameWorkspaceReference = edge.fromWorkspaceId === edge.toWorkspaceId;
  const targetPackageName = text(edge.packageName) ? edge.packageName : text(to?.manifest?.name) ? to.manifest.name : null;
  if ((edge.status === "resolved" || edge.status === "blocked") && edge.fromWorkspaceId !== edge.toWorkspaceId &&
      to?.managed === true && to.owner?.kind === "package" && packagePolicyEnabled(to) &&
      packagePolicy(to)?.enforcePublicImports !== false && edge.public === false) {
    findings.push(finding(RULE.privatePackageImport, edge, `Import "${edge.specifier ?? targetPackageName ?? to.owner.packageId ?? edge.toWorkspaceId}" resolves to private source of package "${targetPackageName ?? to.owner.packageId ?? edge.toWorkspaceId}". Use a declared public package entry.`));
  }

  if (edge.status === "resolved" && targetPackageName && !sameWorkspaceReference && from?.managed === true && from.owner?.kind === "package" &&
      packagePolicyEnabled(from) && to?.managed === true && to.owner?.kind === "package") {
    const allowed = packageAllowedDependencies(from);
    if (allowed && !allowed.includes(targetPackageName)) {
      findings.push(finding(RULE.forbiddenPackageDependency, edge, `Package "${from.owner.packageId ?? from.manifest?.name ?? edge.fromWorkspaceId}" depends on "${targetPackageName}", which is outside its allowed package dependencies.`));
    }
  }

}

function evaluateApplicationImport(edge: Edge, from: Node | undefined, to: Node | undefined, findings: Finding[]) {
  const fromApp = from?.managed === true && (from.owner?.kind === "application" || from.owner?.kind === "business-unit");
  const toApp = to?.managed === true && (to.owner?.kind === "application" || to.owner?.kind === "business-unit");
  const fromApplicationId = from?.owner?.applicationId ?? edge.fromOwner?.applicationId;
  const toApplicationId = to?.owner?.applicationId ?? edge.toOwner?.applicationId;
  if (knownOwnedTarget(edge) && fromApp && toApp && fromApplicationId !== toApplicationId) {
    findings.push(finding(RULE.applicationDependency, edge, `Application source must not depend on source owned by another application (${edge.fromOwner?.applicationId ?? from.owner?.applicationId} → ${edge.toOwner?.applicationId ?? to.owner?.applicationId}). Move shared contracts into a package consumed by both applications.`));
  }

  if (knownOwnedTarget(edge) && from?.managed === true && from.owner?.kind === "package" && toApp) {
    findings.push(finding(RULE.packageApplicationDependency, edge, `Package source must not depend on application source (${edge.fromOwner?.packageId ?? from.owner.packageId ?? edge.fromWorkspaceId} → ${edge.toOwner?.applicationId ?? to.owner?.applicationId}). Move reusable contracts or behavior into a package.`));
  }
}

/** Evaluate fixed workspace contracts from an already-resolved dependency graph. Unknown facts stay unknown. */
export function evaluateWorkspaceGraphResult(graph: unknown): { findings: Finding[]; unknown: ReturnType<typeof evaluatePackageContractGraph>["unknown"] } {
  if (!isWorkspaceGraph(graph)) return { findings: [], unknown: [] };
  const nodes = new Map(graph.nodes.filter((node) => object(node) && text(node.id)).map((node) => [node.id, node]));
  const edges = graph.edges.filter((edge) => object(edge));
  const toolingUsedAtRuntime = runtimeToolingPaths(edges);
  const findings: Finding[] = [];

  const evaluateManifestEdge = (edge: Edge) => {
    if (!knownManifestEdge(edge)) return;
    const from = nodes.get(edge.fromWorkspaceId);
    const to = edge.toWorkspaceId ? nodes.get(edge.toWorkspaceId) : undefined;
    evaluateManifestDependencies(edge, from, toolingUsedAtRuntime, findings);
    evaluatePackageImport(edge, from, to, findings);
    evaluateApplicationImport(edge, from, to, findings);
  };
  for (const edge of edges) evaluateManifestEdge(edge);

  const packageContracts = evaluatePackageContractGraph(graph);
  for (const node of nodes.values()) {
    if (!node.managed || !node.root) continue;
    if (node.owner?.kind === "application") {
      const inventory = (graph.featureFiles ?? []).filter(file => file.workspaceId === node.id);
      for (const file of inventory) {
        if (file.workspaceId === node.id && file.hasNamedExport === false) {
          findings.push({ ruleId: "API-020", path: file.path, details: `Module entry "${file.path}" exposes no named export.` });
        }
      }
      const infrastructure = new Map(inventory.filter(file => file.infrastructureOwner).map(file => [file.path, file.infrastructureOwner]));
      if (infrastructure.size) {
        const entries = new Set(inventory.filter(file => file.moduleEntry || file.hasNamedExport !== undefined).map(file => file.path));
        const local = edges.filter(edge => edge.fromWorkspaceId === node.id && edge.toWorkspaceId === node.id &&
          !edge.testOnly && !edge.toolingConfig && edge.status === "resolved");
        const origins = exportOrigins(local);
        findings.push(...publicSurface(local, origins, {
          entry: path => entries.has(path), infrastructure: path => infrastructure.has(path),
          composition: edge => edge.composition === true,
          unknown: ({ path, host }, rule, reason) => packageContracts.unknown.push({ path, host, rule, reason, workspaceId: node.id }),
        }));
        const evaluateLocalEdge = (edge: Edge) => {
          const target = edge.sourceTarget ?? edge.target;
          if (!target) return;
          const uncertain = (rule: string) => (reason: string) => packageContracts.unknown.push({
            rule, reason, workspaceId: node.id, host: edge.host, path: edge.path,
          });
          // The client boundary provider already owns direct syntactic dependencies.
          if (entries.has(edge.path) && (edge.form !== "re-export" || !infrastructure.has(target))) {
            for (const binding of forwardedBindings(edge)) {
              for (const origin of origins(edge, binding.imported, uncertain("API-001"))) {
                if (infrastructure.has(origin.path)) findings.push(finding("API-001",
                  { ...edge, line: binding.line ?? edge.line, column: binding.column ?? edge.column },
                  infrastructureExposure(edge.path, binding.exported, origin.path, target)));
              }
            }
          }
          if (infrastructure.has(target) || !edge.fromOwner?.unitId) return;
          for (const name of edge.importedNames ?? ["*"]) {
            for (const origin of origins(edge, name, uncertain("BOUNDARY-008"))) {
              const owner = infrastructure.get(origin.path);
              if (owner && owner !== edge.fromOwner.unitId) findings.push(finding("BOUNDARY-008", edge,
                `"${name}" exposes the private infrastructure of "${owner}" through "${target}".`));
            }
          }
        };
        for (const edge of local) evaluateLocalEdge(edge);
      }
      continue;
    }
    if (node.owner?.kind !== "package" || !node.packagePolicy?.enabled) continue;
    const files = graph.featureFiles?.filter(file => file.workspaceId === node.id);
    const localEdges = edges.filter(edge => edge.fromWorkspaceId === node.id && edge.toWorkspaceId === node.id && !edge.testOnly && !edge.toolingConfig);
    const pkg = { ...node, root: node.root };
    findings.push(...evaluatePackageFeatureBoundaries(pkg, files, localEdges));
    findings.push(...evaluatePackageSharedBoundaries(pkg, localEdges));
    findings.push(...evaluatePackagePrivacy(pkg, localEdges, fact => packageContracts.unknown.push({ ...fact, workspaceId: node.id })));
  }
  findings.push(...runtimeCycles(nodes, edges), ...runtimeSourceCycles(nodes, edges));
  findings.push(...packageContracts.findings);
  // Reachable excluded modules supply dependency evidence, not new subjects for
  // file-level boundary rules. Transitive findings retain their witness chain.
  const observationOnlyPaths = new Set(edges.filter((edge) => edge.observationOnly).map((edge) => edge.path));
  return { findings: findings.filter((item) => !observationOnlyPaths.has(item.path) || item.ruleId.startsWith("DEPS-") || item.chain?.length), unknown: packageContracts.unknown };
}

export function evaluateWorkspaceGraph(graph: unknown): Finding[] {
  return evaluateWorkspaceGraphResult(graph).findings;
}
