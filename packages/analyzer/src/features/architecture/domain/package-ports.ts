import { evaluateExplicitPortDependencyEffect } from "#src/features/architecture/domain/explicit-port-contract.js";
import type { ArchitectureOrigin, PortAdapterGraph } from "#src/features/architecture/domain/model.js";
import { packageFeatureEntries, packageFeaturePolicy } from "#src/features/architecture/domain/package-layers.js";
import { evaluatePortAdapterEffect, portAdapterSourceFile } from "#src/features/architecture/domain/port-adapter-contract.js";
import { getDeclaredPortAdapterRelations } from "#src/features/architecture/domain/port-adapter-relations.js";
import type { RepositoryModel } from "#src/features/architecture/domain/repository-model.js";

type Package = RepositoryModel["packages"][number];
interface PortNode {
  nodeId: string; role: string; path: string; kind: "directory" | "file"; owner: string;
  provenance: ArchitectureOrigin[];
}
interface PortEffect {
  ruleId: string; definitionId: string; paths: string[]; fact: "edge" | "adapter" | "file" | "binding" | "operation";
  activation: string; owner: string; applicability: "applicable";
}
export interface PackagePortReference {
  profile: "package"; version: 2; owner: string; repositoryOwner: Package["owner"];
  repositoryScope: { kind: "package"; packageId: string; feature?: string };
  nodes: PortNode[]; effects: PortEffect[];
}
interface PortSource {
  ruleId: string; scope: "repository"; owner: "repository"; applicability: "applicable";
  parameters: { contract: string } | { activation: string };
  target: { id: string; module: "ports-and-adapters"; owner: string; paths: string[] };
  origins: { kind: "package-policy"; packageId: string; feature?: string; module: "ports-and-adapters"; activation: string; definitionId: string }[];
}
interface Location { line?: number; column?: number }
interface PortEvaluation {
  findings: (Location & { ruleId: string; path: string; details: string })[];
  unknown: (Location & { ruleId: string; file: string; reason: string })[];
}
interface PortFacts {
  files: readonly string[];
  edges: readonly (Location & { path: string; testOnly?: boolean; status?: string; sourceTarget?: string | null;
    target?: string | null; toWorkspaceId?: string | null })[];
  adapterPoints: PortAdapterGraph["adapterPoints"];
}

const inside = (parent: string, file: string) => parent === "." || parent === file || file.startsWith(`${parent}/`);

export function packagePortEntrypoints({ root, policy, contract }: Pick<Package, "root" | "policy" | "contract">): string[] {
  const entries = Object.values(contract?.entries ?? {})
    .filter(({ kind }) => kind === "runtime" || kind === "types").map(({ source }) => source);
  return [...new Set([...policy.sourceEntrypoints, ...entries])].map((file) => root === "." ? file : `${root}/${file}`);
}

/** Project package-owned layers to the boundary IDs shared by the port recognizers. */
export function packagePortReference(pkg: Package, feature: string | null = null): PackagePortReference | null {
  if (!pkg || (feature && !Object.hasOwn(pkg.policy.features ?? {}, feature))) return null;
  const policy = packageFeaturePolicy(pkg.policy, feature);
  if (!policy?.enabled || (policy.layout !== "layered" && policy.layout !== "feature-layered") || !policy.portsAndAdapters) return null;
  const owner = feature ? `package:${pkg.id}:feature:${feature}` : `package:${pkg.id}`;
  const repositoryScope: PackagePortReference["repositoryScope"] = { kind: "package", packageId: pkg.id, ...(feature ? { feature } : {}) };
  const join = (file: string) => pkg.root === "." ? file : `${pkg.root}/${file}`;
  const layers = Object.fromEntries(Object.entries(policy.layers).map(([role, file]) => [role, join(file)]));
  const { application, infrastructure, composition } = layers;
  const ports = `${application}/ports`;
  const adapters = `${infrastructure}/adapters`;
  const api = `${infrastructure}/api`;
  const storage = `${infrastructure}/storage`;
  const directional = policy.portsAndAdaptersLayout === "directional";
  const publicEntries = feature && policy.layout === "feature-layered"
    ? packageFeatureEntries(pkg.policy, feature).map(join) : packagePortEntrypoints(pkg);
  const nodes: PortNode[] = [];
  const node = (nodeId: string, role: string, path: string, kind: PortNode["kind"] = "directory") => nodes.push({
    nodeId, role, path, kind, owner, provenance: [{ kind: "extension", id: "ports-and-adapters", owner,
      scope: feature ? "feature" : "repository", source: feature ? "feature" : "configuration", module: "ports-and-adapters",
      requested: true, enabled: true, blockedBy: [] }],
  });
  for (const [role, path] of Object.entries(layers)) node(`feature.${role}`, role, path);
  for (const file of publicEntries) node("feature.public-entry", "public", file, "file");
  node("feature.ports-dir", "application", ports);
  node("feature.adapters-dir", "infrastructure", adapters);
  node("feature.backend-integration.infrastructure.api", "infrastructure", api);
  node("feature.storage-dir", "infrastructure", storage);
  if (directional) for (const side of ["in", "out"]) {
    node(`feature.ports-${side}-dir`, "application", `${ports}/${side}`);
    node(`feature.adapters-${side}-dir`, "infrastructure", `${adapters}/${side}`);
  }
  const effects: PortEffect[] = [];
  const add = (ruleId: string, definitionId: string, paths: string[], fact: PortEffect["fact"], activation = "ports-and-adapters") => {
    if (paths.length) effects.push({ ruleId, definitionId, paths, fact, activation, owner, applicability: "applicable" });
  };
  add("BOUNDARY-039", "explicit-port-dependencies", [infrastructure], "edge");
  add("BOUNDARY-040", "port-application-dependencies", [directional ? `${ports}/out` : ports], "edge");
  add("BOUNDARY-041", "technical-application-dependencies", [api, storage], "edge");
  add("BOUNDARY-042", "adapter-privacy", [pkg.root], "edge");
  add("API-006", "adapter-port-declaration", [directional ? `${adapters}/out` : adapters], "adapter");
  add("STRUCTURE-009", "port-filename", [ports], "file");
  add("STRUCTURE-010", "adapter-filename", [adapters], "file");
  add("BOUNDARY-063", "composition-port-bindings", [composition], "binding");
  if (directional) {
    const sides = (root: string) => [`${root}/in`, `${root}/out`];
    add("BOUNDARY-059", "adapter-port-direction", sides(adapters), "edge", "directional");
    add("BOUNDARY-060", "adapter-direction-isolation", sides(adapters), "edge", "directional");
    add("BOUNDARY-061", "inbound-port-application-dependencies", [`${ports}/in`], "edge", "directional");
    add("BOUNDARY-062", "port-direction-isolation", sides(ports), "edge", "directional");
    add("STRUCTURE-008", "port-adapter-direction-placement", [ports, adapters], "file", "directional");
    add("API-010", "inbound-adapter-port-declaration", [`${adapters}/in`], "adapter", "directional");
    add("API-011", "inbound-port-application-implementation", [`${ports}/in`], "operation", "directional");
    add("API-012", "provider-public-operation-signature", publicEntries, "operation", "directional");
  }
  return { profile: "package", version: 2, owner, repositoryOwner: pkg.owner, repositoryScope, nodes, effects };
}

/** Resolve one independent set of effects per explicitly enabled owner. */
export function packagePortReferences(pkg: Package): PackagePortReference[] {
  const names = pkg.policy.features ? Object.keys(pkg.policy.features).sort() : [null];
  return names.map((name) => packagePortReference(pkg, name)).filter((entry) => entry !== null);
}

export function declaredPackagePorts(reference: PackagePortReference): PortAdapterGraph {
  const graph = getDeclaredPortAdapterRelations(reference);
  return { ...graph, boundaries: graph.boundaries.map((boundary) => ({ ...boundary, repositoryOwner: reference.repositoryOwner })) };
}

/** One source of activation for package inspection, previews and execution evidence. */
export function packagePortSources(pkg: Pick<Package, "id" | "name">, reference?: PackagePortReference | null): PortSource[] {
  if (!reference) return [];
  return reference.effects.map(({ ruleId, definitionId, paths, activation }) => ({
    ruleId, scope: "repository", owner: "repository", applicability: "applicable",
    parameters: ruleId === "BOUNDARY-039" ? { contract: activation } : { activation },
    target: { id: `${reference.owner}:${definitionId}`, module: "ports-and-adapters", owner: pkg.name, paths },
    origins: [{ kind: "package-policy", packageId: pkg.id, ...(reference.repositoryScope.feature ? { feature: reference.repositoryScope.feature } : {}), module: "ports-and-adapters", activation, definitionId }],
  }));
}

/** Evaluate imports, filenames and adapter points using the shared boundary contracts. */
export function evaluatePackagePortFacts(reference: PackagePortReference, { files, edges, adapterPoints }: PortFacts): PortEvaluation {
  const findings: PortEvaluation["findings"] = [];
  const unknown: PortEvaluation["unknown"] = [];
  const owned = new Set(files);
  const directories = reference.nodes.filter(({ kind }) => kind === "directory").sort((a, b) => b.path.length - a.path.length);
  const assess = (kind: PortEffect["fact"], path: string, location: Location, facts: { targetPath?: string; adapterPoint?: PortFacts["adapterPoints"][number]; sourceFile?: boolean }) => {
    const node = directories.find((entry) => inside(entry.path, path)) ?? { owner: reference.owner, role: "package", path };
    for (const effect of reference.effects) {
      if (effect.fact !== kind || !effect.paths.some((root) => inside(root, path))) continue;
      const evaluate = effect.definitionId === "explicit-port-dependencies" ? evaluateExplicitPortDependencyEffect : evaluatePortAdapterEffect;
      const context = { reference, node, path, facts };
      const result = evaluate(effect, context);
      const { ruleId } = effect;
      const { line, column } = location;
      if (result.permission === "forbidden") findings.push({ ruleId, path, line, column, details: result.reason });
      if (result.permission === "unknown") unknown.push({ ruleId, file: path, line, column, reason: result.reason });
    }
  };
  for (const file of files) if (portAdapterSourceFile(file)) assess("file", file, {}, { sourceFile: true });
  for (const point of adapterPoints) {
    if (owned.has(point.file)) assess("adapter", point.file, point.location, { adapterPoint: point });
  }
  for (const edge of edges) {
    if (!owned.has(edge.path) || edge.testOnly || edge.status === "unknown") continue;
    const targetPath = edge.sourceTarget ?? edge.target;
    if (typeof targetPath !== "string" || edge.toWorkspaceId && ("workspaceId" in reference.repositoryOwner && edge.toWorkspaceId !== reference.repositoryOwner.workspaceId)) continue;
    assess("edge", edge.path, edge, { targetPath });
  }
  return { findings, unknown };
}
