import { moduleLayerBoundaryRule } from "#src/features/architecture/domain/module-layer-boundaries.js";
import type { RepositoryPackage } from "#src/features/architecture/domain/repository-model.types.js";

type Policy = RepositoryPackage["policy"];
interface ArchitecturePath { feature?: string; role: string; path: string }
type LayerPolicy = Pick<Policy, "enabled" | "layout" | "features" | "portsAndAdapters" | "portsAndAdaptersLayout"> & {
  readonly layers: Partial<Policy["layers"]>;
};
const layered = (layout?: string) => layout === "layered" || layout === "feature-layered";
const feature = "{feature}";

/** Only an explicitly layered package may repeat a layer beneath one feature directory. */
export function layerPathForValidation(path: string, layout?: string): string {
  if (!layered(layout) || typeof path !== "string") return path;
  return path.replace("/{feature}/", "/feature/");
}

/** Two layer roots conflict if one can be an ancestor of the other for any feature. */
export function packageLayersOverlap(left: string, right: string): boolean {
  const a = left.split("/");
  const b = right.split("/");
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    if (a[index] !== b[index] && a[index] !== feature && b[index] !== feature) return false;
  }
  return true;
}

export function isPackageFeatureName(name: string): boolean {
  return Boolean(name) && !name.startsWith(".") && !["node_modules", "dist", "coverage"].includes(name);
}

/** Select a concrete package-relative boundary for both inspection and import checks. */
export function matchPackageLayer(layers: Iterable<readonly [string, string]>, relativePath: string, contains = (directory: string): boolean =>
  relativePath === directory || relativePath.startsWith(`${directory}/`)): { role: string; directory: string; } | null {
  for (const [role, template] of layers) {
    let directory = template;
    if (template.includes(feature)) {
      const index = template.split("/").indexOf(feature);
      const name = relativePath.split("/")[index];
      if (!isPackageFeatureName(name)) continue;
      directory = template.replace(feature, () => name);
    }
    if (contains(directory)) return { role, directory };
  }
  return null;
}

/** A package feature is one named instance of the declared layer templates. */
export function packageFeatureRoot(layers: LayerPolicy["layers"]): string | null {
  const parent = layers.application?.split("/{feature}/");
  return parent?.length === 2 ? parent[0] : null;
}

export function packageFeatureIssue(policy: LayerPolicy): string | null {
  const { layers, features, portsAndAdapters } = policy;
  if (portsAndAdapters && Object.values(layers).some((path) => path.includes(feature))) {
    return "Configure ports and adapters on each package feature when layers contain {feature}.";
  }
  if (policy.layout === "feature-layered" && (!features || !Object.keys(features).length)) {
    return "Declare at least one package feature for the feature-layered layout.";
  }
  if (!features) return null;
  if (!policy.enabled || !layered(policy.layout)) return "Package features require an enabled layered package policy.";
  const parent = packageFeatureRoot(layers);
  if (!parent || !(["application", "infrastructure", "composition"] as const).every((role) => layers[role]?.startsWith(parent + "/{feature}/")) ||
      Object.values(layers).some((path) => path.includes(feature) && !path.startsWith(parent + "/{feature}/"))) {
    return "Use the same {feature} directory for application, infrastructure, composition and other repeated layers.";
  }
  if (policy.layout === "feature-layered" &&
      !(["domain", "ui"] as const).every((role) => layers[role]?.startsWith(parent + "/{feature}/"))) {
    return "Repeat every layer beneath the same {feature} directory for the feature-layered layout.";
  }
  if (policy.layout !== "feature-layered" && Object.values(features).some((item) => item.publicEntries)) {
    return "Select the feature-layered layout to declare named feature entries.";
  }
  if (policy.layout === "feature-layered") {
    const directories = new Set(Object.values(layers).map((layer) => layer.slice(parent.length + "/{feature}/".length).split("/")[0]));
    for (const [name, item] of Object.entries(features)) {
      if (["index.ts", ...(item.publicEntries ?? [])].some((entry) => directories.has(entry))) {
        return `Keep the public entries of package feature ${name} separate from its layer directories.`;
      }
    }
  }
  if (Object.keys(features).some((name) => !isPackageFeatureName(name))) return "Use a visible source directory name for each feature.";
  return null;
}

/** Return package-relative source files for a declared feature, independently of package exports. */
export function packageFeatureEntries(policy: LayerPolicy, name: string): string[] {
  if (policy.layout !== "feature-layered" || !policy.features || !Object.hasOwn(policy.features, name)) return [];
  const root = packageFeatureRoot(policy.layers);
  if (!root) return [];
  return ["index.ts", ...(policy.features[name].publicEntries ?? [])].map((file) => `${root}/${name}/${file}`);
}

export function packageFeatureAt(policy: LayerPolicy, relative: string): string | null {
  if (!policy.features) return null;
  const prefix = packageFeatureRoot(policy.layers) + "/";
  if (!relative.startsWith(prefix)) return null;
  const name = relative.slice(prefix.length).split("/", 1)[0];
  return Object.hasOwn(policy.features, name) ? name : null;
}

export function packageFeaturePolicy(policy: Policy, name?: string | null): Policy {
  if (!name) return policy;
  const layers = Object.fromEntries(Object.entries(policy.layers).map(([role, path]) => [role, path.replace(feature, () => name)]));
  return { ...policy, ...policy.features?.[name], layers: layers as Policy["layers"] };
}

export function packagePortsEnabled(policy?: LayerPolicy | null): boolean | undefined {
  return policy?.enabled && layered(policy.layout) &&
    (policy.portsAndAdapters || Object.values(policy.features ?? {}).some((item) => item.portsAndAdapters));
}

/** Package-relative directories for design previews, independent of filesystem observations. */
export function packageArchitecturePaths(policy: Policy): ArchitecturePath[] {
  if (!layered(policy.layout)) return [];
  const paths: ArchitecturePath[] = [];
  const names = Object.keys(policy.features ?? {}).sort();
  for (const [role, path] of Object.entries(policy.layers)) {
    if (!path.includes(feature)) paths.push({ role, path });
  }
  for (const name of names.length ? names : [null]) {
    const resolved = packageFeaturePolicy(policy, name);
    if (name) {
      paths.push({ feature: name, role: "feature", path: `${packageFeatureRoot(policy.layers)}/${name}` });
      for (const path of packageFeatureEntries(policy, name)) paths.push({ feature: name, role: "public-entry", path });
      for (const [role, path] of Object.entries(resolved.layers)) {
        if (policy.layers[role as keyof Policy["layers"]].includes(feature)) paths.push({ feature: name, role, path });
      }
    }
    if (!resolved.portsAndAdapters) continue;
    for (const [role, layer] of [["ports", "application"], ["adapters", "infrastructure"]] as const) {
      const prefix = `${resolved.layers[layer]}/${role}`;
      for (const suffix of resolved.portsAndAdaptersLayout === "directional" ? ["/in", "/out"] : [""]) {
        paths.push({ ...(name ? { feature: name } : {}), role: role + suffix, path: prefix + suffix });
      }
    }
  }
  return paths;
}

const packageLayerRoles = ["domain", "application", "ui", "infrastructure"] as const;
const packageLayerTargets = [...packageLayerRoles, "composition"] as const;
const packageBoundaries: Record<string, Record<string, string>> = {};
for (const source of packageLayerRoles) {
  const targets: Record<string, string> = {};
  for (const target of packageLayerTargets) {
    const ruleId = moduleLayerBoundaryRule(source, target);
    if (ruleId) targets[target] = ruleId;
  }
  packageBoundaries[source] = Object.freeze(targets);
}
export const packageLayerBoundaries: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze(packageBoundaries);

export const packageLayerRuleIds = [...new Set(Object.values(packageLayerBoundaries).flatMap((rules) => Object.values(rules)))].sort();
