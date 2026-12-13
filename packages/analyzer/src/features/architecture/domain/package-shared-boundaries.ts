import type { ExportEdge } from "#src/features/architecture/domain/export-origin.types.js";
import { moduleLayerBoundaryRule } from "#src/features/architecture/domain/module-layer-boundaries.js";
import { matchPackageLayer, packageFeatureAt, packageFeatureRoot } from "#src/features/architecture/domain/package-layers.js";
import type { RepositoryPackage } from "#src/features/architecture/domain/repository-model.types.js";

type PackagePolicy = RepositoryPackage["policy"];
interface PackageNode { root: string; packagePolicy?: PackagePolicy | null; observedRoles?: Readonly<Record<string, string>> }
interface Finding { ruleId: string; path: string; details: string; line?: number; column?: number }


export const packageSharedRuleIds: readonly string[] = Object.freeze([
  "BOUNDARY-019", "BOUNDARY-020", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023",
]);

function hasLayers(policy: PackagePolicy, observedRoles?: PackageNode["observedRoles"]) {
  return policy.layout === "layered" || policy.layout === "feature-layered" ||
    policy.layout === "auto" && Boolean(observedRoles?.domain);
}

/** Shared sources can be declared independently of a layered module layout. */
export function packageSharedRules(policy?: PackagePolicy | null, observedRoles?: PackageNode["observedRoles"]): string[] {
  if (!policy?.enabled || !policy.sharedLayers) return [];
  const { shared, ui, transport, composition } = policy.sharedLayers;
  const features = policy.layout === "feature-layered" && Object.keys(policy.features ?? {}).length > 0;
  const layered = hasLayers(policy, observedRoles);
  const active = [];
  if (shared && features) active.push("BOUNDARY-019");
  if (shared && composition) active.push("BOUNDARY-020");
  if (features && composition) active.push("BOUNDARY-021");
  if (ui && (shared || layered)) active.push("BOUNDARY-022");
  if (transport && (shared || ui || layered)) active.push("BOUNDARY-023");
  return active;
}

function inside(file: string, root: string) { return file === root || file.startsWith(`${root}/`); }

function sharedRole(policy: PackagePolicy, relative: string): string | null {
  const layers = policy.sharedLayers;
  if (!layers) return null;
  if (layers.ui && inside(relative, layers.ui)) return "shared-ui";
  if (layers.transport && inside(relative, layers.transport)) return "shared-transport";
  if (layers.composition && inside(relative, layers.composition)) return "composition";
  if (layers.shared && inside(relative, layers.shared)) return "shared";
  return null;
}

function sharedRoleForRule(policy: PackagePolicy, relative: string, layered: boolean): string | null {
  const explicit = sharedRole(policy, relative);
  if (explicit || !layered) return explicit;
  const packageLayer = matchPackageLayer(Object.entries(policy.layers), relative)?.role;
  if (packageLayer && packageLayer !== "composition") return packageLayer;
  return packageFeatureAt(policy, relative) ? "feature" : null;
}

function packageRelative(node: PackageNode, file: string): string | null {
  if (node.root === ".") return file;
  return file.startsWith(`${node.root}/`) ? file.slice(node.root.length + 1) : null;
}

function expandedLayerRoots(policy: PackagePolicy, role: "domain" | "application" | "ui"): string[] {
  const template = policy.layers[role];
  if (!template.includes("{feature}")) return [template];
  return Object.keys(policy.features ?? {}).map((feature) => template.replace("{feature}", () => feature));
}

/** Expanded package-relative source roots used for graph execution and inspection. */
export function packageSharedRoots(node: PackageNode, ruleId: string): string[] {
  const policy = node.packagePolicy;
  if (!policy || !packageSharedRules(policy, node.observedRoles).includes(ruleId)) return [];
  const layers = policy.sharedLayers;
  const featureRoot = packageFeatureRoot(policy.layers);
  const sourceRoots: string[] = [];
  if (["BOUNDARY-019", "BOUNDARY-020", "BOUNDARY-022", "BOUNDARY-023"].includes(ruleId) && layers?.shared) sourceRoots.push(layers.shared);
  if (ruleId === "BOUNDARY-023" && layers?.ui) sourceRoots.push(layers.ui);
  if (ruleId === "BOUNDARY-021" && featureRoot) {
    sourceRoots.push(...Object.keys(policy.features ?? {}).map((feature) => `${featureRoot}/${feature}`));
  }
  if (hasLayers(policy, node.observedRoles) && ["BOUNDARY-022", "BOUNDARY-023"].includes(ruleId)) {
    for (const role of (ruleId === "BOUNDARY-022" ? ["domain", "application"] as const : ["domain", "application", "ui"] as const)) {
      sourceRoots.push(...expandedLayerRoots(policy, role));
    }
  }
  return [...new Set(sourceRoots.map((root) => node.root === "." ? root : `${node.root}/${root}`))];
}

/** Scopes graph execution to the explicitly selected source roles for one rule. */
export function packageSharedPaths(node: PackageNode, ruleId: string, files: readonly string[]): string[] {
  const joined = packageSharedRoots(node, ruleId);
  return files.filter((file) => joined.some((root) => inside(file, root)));
}

/** Evaluate only resolved intra-package graph edges. Unknown imports remain outside this predicate. */
export function evaluatePackageSharedBoundaries(node: PackageNode, edges: readonly ExportEdge[]): Finding[] {
  const policy = node.packagePolicy;
  if (!policy) return [];
  const active = new Set(packageSharedRules(policy, node.observedRoles));
  if (!active.size) return [];
  const featureRoot = packageFeatureRoot(policy.layers);
  const findings = new Map<string, Finding>();
  const layered = hasLayers(policy, node.observedRoles);
  for (const edge of edges) {
    const target = edge.sourceTarget ?? edge.target;
    if (!target || edge.status !== "resolved") continue;
    const sourcePath = packageRelative(node, edge.path);
    const targetPath = packageRelative(node, target);
    if (sourcePath === null || targetPath === null) continue;
    const targetIsFeature = Boolean(featureRoot && inside(targetPath, featureRoot) && packageFeatureAt(policy, targetPath));
    const sourceIsFeature = Boolean(featureRoot && inside(sourcePath, featureRoot) && packageFeatureAt(policy, sourcePath));
    const rawSourceRole = sharedRoleForRule(policy, sourcePath, layered);
    let targetRole = sharedRoleForRule(policy, targetPath, layered);
    const sourceRole = sourceIsFeature && targetRole === "composition" ? "feature" : rawSourceRole;
    if (sourceRole === "shared" && targetIsFeature) targetRole = "feature";
    const add = (ruleId: string, details: string) => {
      if (!active.has(ruleId)) return;
      const finding = { ruleId, path: edge.path, details,
        ...(edge.line !== undefined ? { line: edge.line } : {}), ...(edge.column !== undefined ? { column: edge.column } : {}) };
      findings.set(JSON.stringify(finding), finding);
    };
    const roleRule = moduleLayerBoundaryRule(sourceRole, targetRole);
    if (roleRule === "BOUNDARY-019" && sourceRole === "shared" && targetIsFeature) {
      add("BOUNDARY-019", "Shared package code depends on a package feature; move the feature-specific behavior into its declared feature.");
    }
    if (roleRule === "BOUNDARY-020") {
      add("BOUNDARY-020", "Shared package code depends on package application composition.");
    }
    if (roleRule === "BOUNDARY-021") {
      add("BOUNDARY-021", "A package feature depends on package application composition.");
    }
    if (roleRule === "BOUNDARY-022") {
      add("BOUNDARY-022", "Core or pure shared package code depends on shared UI.");
    }
    if (roleRule === "BOUNDARY-023") {
      add("BOUNDARY-023", "Core, UI or pure shared package code depends on shared transport.");
    }
  }
  return [...findings.values()];
}
