import { exportOrigins, forwardedBindings, infrastructureExposure } from "#src/features/architecture/domain/export-origin.js";
import type { ExportEdge } from "#src/features/architecture/domain/export-origin.types.js";
import { matchPackageLayer, packageFeatureEntries, packageFeatureRoot } from "#src/features/architecture/domain/package-layers.js";
import { publicSurface } from "#src/features/architecture/domain/public-surface.js";
import type { RepositoryPackage } from "#src/features/architecture/domain/repository-model.types.js";

interface PackageNode {
  root: string;
  packagePolicy?: RepositoryPackage["policy"] | null;
  observedRoles?: Readonly<Record<string, string>>;
  packageContract?: { entries?: Readonly<Record<string, { source?: string }>> } | null;
}
interface Finding { ruleId: string; path: string; details: string; line?: number; column?: number }
interface Uncertain { path: string; rule: string; reason: string; host?: string }

export const packagePrivacyRuleIds: readonly string[] = ["API-001", "API-025", "BOUNDARY-008", "BOUNDARY-073"];

export function packagePrivacyRules(policy?: PackageNode["packagePolicy"], observedRoles?: Readonly<Record<string, string>>): string[] {
  if (!policy?.enabled) return [];
  const rules = policy.facade?.directEntries ? ["BOUNDARY-073"] : [];
  if (policy.layout === "layered" || policy.layout === "feature-layered" || policy.layout === "auto" && observedRoles?.infrastructure) {
    rules.push("API-001");
    if (policy.layers.application && policy.layers.composition && policy.layers.infrastructure) rules.push("API-025");
    if (packageFeatureRoot(policy.layers)) rules.push("BOUNDARY-008");
  }
  return rules;
}

export function packageApiPaths(node: PackageNode): { entries: Set<string>; facades: Set<string>; privacyEntries: Set<string> } {
  const policy = node.packagePolicy;
  const join = (file: string) => node.root === "." ? file : `${node.root}/${file}`;
  const facades = new Set((policy?.sourceEntrypoints ?? []).map(join));
  for (const entry of Object.values(node.packageContract?.entries ?? {})) {
    if (entry.source) facades.add(join(entry.source));
  }
  const entries = policy?.layout === "feature-layered"
    ? new Set(Object.keys(policy.features ?? {}).flatMap(name => packageFeatureEntries(policy, name).map(join)))
    : facades;
  // A package export can name a private file directly, bypassing a feature's
  // public entry. Include that file in inspection and path controls as well.
  const privacyEntries = new Set(entries);
  if (policy?.layout === "feature-layered") for (const file of facades) {
    const relative = node.root === "." ? file : file.slice(node.root.length + 1);
    if (matchPackageLayer(Object.entries(policy.layers), relative)?.role === "infrastructure") privacyEntries.add(file);
  }
  return { entries, facades, privacyEntries };
}

export function evaluatePackagePrivacy(node: PackageNode, edges: readonly ExportEdge[], uncertain: (fact: Uncertain) => void): Finding[] {
  const policy = node.packagePolicy;
  const active = packagePrivacyRules(policy, node.observedRoles);
  if (!policy || !active.length) return [];
  const { entries, facades, privacyEntries } = packageApiPaths(node);
  const relative = (file: string) => node.root === "." ? file : file.slice(node.root.length + 1);
  const root = packageFeatureRoot(policy.layers);
  const feature = (file: string) => root && relative(file).startsWith(root + "/")
    ? relative(file).slice(root.length + 1).split("/", 1)[0] : null;
  const privateSource = (file: string) => {
    if (node.root !== "." && !file.startsWith(node.root + "/")) return false;
    const path = relative(file);
    return matchPackageLayer(Object.entries(policy.layers), path)?.role === "infrastructure";
  };
  const origins = exportOrigins(edges);
  const findings = new Map<string, Finding>();
  if (active.includes("API-001")) for (const entry of privacyEntries) {
    if (privateSource(entry)) {
      const finding = { ruleId: "API-001", path: entry,
        details: `Public package entry "${entry}" points directly to private infrastructure. Point the manifest export and matching source entry at a public contract owned by the package. Keep asset loading and other technical dependencies behind that contract.` };
      findings.set(JSON.stringify(finding), finding);
    }
  }
  for (const edge of edges) {
    const target = edge.sourceTarget ?? edge.target;
    if (!target || edge.status !== "resolved") continue;
    const { path, line, column, host } = edge;
    const bindings = forwardedBindings(edge);
    const add = (ruleId: string, details: string, site?: { line?: number; column?: number }) => {
      const row = { path, ruleId, details, line: site?.line ?? line, column: site?.column ?? column };
      findings.set(JSON.stringify(row), row);
    };
    if (active.includes("BOUNDARY-073") && facades.has(path) && facades.has(target) && path !== target && bindings.length) {
      add("BOUNDARY-073", `Package facade "${path}" forwards a peer facade "${target}".`, bindings[0]);
    }
    if (active.includes("API-001") && entries.has(path) && !privateSource(path)) {
      for (const binding of bindings) {
        const sources = origins(edge, binding.imported, reason => uncertain({ path, host, rule: "API-001", reason }));
        for (const source of sources) if (privateSource(source.path)) {
          add("API-001", infrastructureExposure(path, binding.exported, source.path, target), binding);
        }
      }
    }
    const importer = feature(path);
    if (!active.includes("BOUNDARY-008") || !importer) continue;
    for (const name of edge.importedNames ?? ["*"]) {
      const sources = origins(edge, name, reason => uncertain({ path, host, rule: "BOUNDARY-008", reason }));
      for (const source of sources) {
        const owner = feature(source.path);
        if (owner && owner !== importer && privateSource(source.path)) {
          add("BOUNDARY-008", `"${path}" depends on "${source.symbol}" from the private infrastructure of "${owner}" in "${source.path}".`);
        }
      }
    }
  }
  if (active.includes("API-001")) for (const item of publicSurface(edges, origins, {
    entry: file => entries.has(file) && !privateSource(file), infrastructure: privateSource,
    composition: edge => active.includes("API-025") && matchPackageLayer(Object.entries(policy.layers), relative(edge.path))?.role === "composition",
    unknown: ({ path, host }, rule, reason) => uncertain({ path, host, rule, reason }),
  })) findings.set(JSON.stringify(item), item);
  return [...findings.values()];
}
