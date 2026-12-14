import { forwardedBindings } from "#src/features/architecture/domain/export-origin.js";
import type { ExportEdge } from "#src/features/architecture/domain/export-origin.types.js";
import { packageFeatureRoot } from "#src/features/architecture/domain/package-layers.js";
import { packageApiPaths, packagePrivacyRuleIds } from "#src/features/architecture/domain/package-public-api.js";
import { packageSharedPaths, packageSharedRuleIds } from "#src/features/architecture/domain/package-shared-boundaries.js";
import type { RepositoryPackage } from "#src/features/architecture/domain/repository-model.types.js";

const required = "STRUCTURE-011";
const placement = "STRUCTURE-012";
const declared = "STRUCTURE-013";
const deep = "BOUNDARY-070";
const ownEntry = "BOUNDARY-071";
const facade = "BOUNDARY-072";
const named = "API-020";
const forwarding = "API-021";
export const packageFeatureRuleIds: readonly string[] = Object.freeze([required, placement, declared, deep, ownEntry, facade, named, forwarding]);

export const packageBoundaryRuleIds: readonly string[] = Object.freeze([...packageFeatureRuleIds, ...packagePrivacyRuleIds, ...packageSharedRuleIds]);

interface PackageNode {
  root: string;
  observedRoles?: Readonly<Record<string, string>>;
  packagePolicy?: RepositoryPackage["policy"] | null;
  packageContract?: { entries?: Readonly<Record<string, { source?: string }>> } | null;
}
function boundaries(node: PackageNode) {
  const policy = node.packagePolicy;
  if (!policy?.enabled || policy.layout !== "feature-layered") return null;
  const parent = packageFeatureRoot(policy.layers);
  if (!parent) return null;
  const join = (file: string) => node.root === "." ? file : `${node.root}/${file}`;
  const prefix = join(parent) + "/";
  const names = new Set(Object.keys(policy.features ?? {}));
  const { entries, facades } = packageApiPaths(node);
  const layers = [...names].flatMap(name => Object.values(policy.layers)
    .map(layer => join(layer.replace("{feature}", () => name)) + "/"));
  const feature = (file: string) => file.startsWith(prefix) ? file.slice(prefix.length).split("/", 1)[0] : undefined;
  return { prefix, names, entries, facades, feature, layers };
}

/** Missing files use their expected location for control matching and evidence. */
export function packageFeatureRulePaths(node: PackageNode, ruleId: string, files: readonly string[]): string[] {
  if (packageSharedRuleIds.includes(ruleId)) return packageSharedPaths(node, ruleId, files);
  if (ruleId === "API-001" || ruleId === "API-025" || ruleId === "BOUNDARY-073") {
    const { entries, facades, privacyEntries } = packageApiPaths(node);
    const paths = ruleId === "BOUNDARY-073" ? facades : ruleId === "API-001" ? privacyEntries : entries;
    return files.filter(file => paths.has(file));
  }
  if (ruleId === "BOUNDARY-008") {
    const parent = node.packagePolicy && packageFeatureRoot(node.packagePolicy.layers);
    const prefix = node.root === "." ? parent : `${node.root}/${parent}`;
    return parent ? files.filter(file => file.startsWith(prefix + "/")) : [];
  }
  const layout = boundaries(node);
  if (!layout) return [];
  if (ruleId === required) return [...layout.entries];
  if (ruleId === named || ruleId === forwarding) return files.filter(file => layout.entries.has(file));
  if (ruleId === deep) return [...files];
  return files.filter(file => file.startsWith(layout.prefix));
}

interface FeatureFinding { ruleId: string; path: string; details: string; line?: number; column?: number }
interface SourceFact { path: string; hasNamedExport?: boolean }

/** Use syntax and resolved local edges. No symbol inference or transitive export expansion. */
export function evaluatePackageFeatureBoundaries(node: PackageNode, files: readonly SourceFact[] | undefined, edges: readonly ExportEdge[]): FeatureFinding[] {
  const layout = boundaries(node);
  const findings: FeatureFinding[] = [];
  if (!layout) return findings;
  const { names, entries, feature, facades, prefix } = layout;
  if (files) {
    const present = new Map(files.map(file => [file.path, file]));
    for (const path of entries) {
      if (!present.has(path)) findings.push({ ruleId: required, path, details: `Missing package feature entry "${path}".` });
      else if (present.get(path)?.hasNamedExport === false) {
        findings.push({ ruleId: named, path, details: `Feature entry "${path}" exposes no named export.` });
      }
    }
    for (const path of present.keys()) {
      if (!path.startsWith(prefix)) continue;
      const parts = path.slice(prefix.length).split("/");
      const name = parts[0];
      if (parts.length > 1 && !names.has(name)) {
        findings.push({ ruleId: declared, path, details: `Feature "${name}" has no declaration in this package.` });
      } else if (!entries.has(path) && !layout.layers.some(layer => path.startsWith(layer))) {
        findings.push({ ruleId: placement, path, details: `Source "${path}" is outside a feature layer and is not a declared entry.` });
      }
    }
  }
  for (const edge of edges) {
    const target = edge.sourceTarget ?? edge.target;
    if (edge.status !== "resolved" || !target) continue;
    const sourceName = feature(edge.path);
    const targetName = feature(target);
    const { path, line, column } = edge;
    if (forwardedBindings(edge).length && entries.has(path) && sourceName !== targetName) {
      findings.push({ ruleId: forwarding, path, line, column, details: `Feature entry "${path}" forwards a dependency on "${target}" outside its owner.` });
    }
    if (targetName && names.has(targetName) && sourceName !== targetName && !entries.has(target)) {
      findings.push({ ruleId: deep, path, line, column, details: `"${path}" reaches private feature source "${target}".` });
    } else if (sourceName && sourceName === targetName && entries.has(target)) {
      findings.push({ ruleId: ownEntry, path, line, column, details: `Feature "${sourceName}" imports its own entry "${target}".` });
    } else if (sourceName && facades.has(target)) {
      findings.push({ ruleId: facade, path, line, column, details: `Feature "${sourceName}" depends on package entry "${target}".` });
    }
  }
  return [...new Map(findings.map(item => [JSON.stringify(item), item])).values()];
}
