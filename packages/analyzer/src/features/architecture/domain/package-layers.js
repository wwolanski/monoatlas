const feature = "{feature}";

/** Only an explicitly layered package may repeat a layer beneath one feature directory. */
export function layerPathForValidation(path, layout) {
  if (layout !== "layered" || typeof path !== "string") return path;
  return path.replace("/{feature}/", "/feature/");
}

/** Two layer roots conflict if one can be an ancestor of the other for any feature. */
export function packageLayersOverlap(left, right) {
  const a = left.split("/");
  const b = right.split("/");
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    if (a[index] !== b[index] && a[index] !== feature && b[index] !== feature) return false;
  }
  return true;
}

export function isPackageFeatureName(name) {
  return Boolean(name) && !name.startsWith(".") && !["node_modules", "dist", "coverage"].includes(name);
}

/** Select a concrete package-relative boundary for both inspection and import checks. */
export function matchPackageLayer(layers, relativePath, contains = (directory) =>
  relativePath === directory || relativePath.startsWith(`${directory}/`)) {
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
export function packageFeatureRoot(layers) {
  const parent = layers.application?.split("/{feature}/");
  return parent?.length === 2 ? parent[0] : null;
}

export function packageFeatureIssue(policy) {
  const { layers, features, portsAndAdapters } = policy;
  if (portsAndAdapters && Object.values(layers).some((path) => path.includes(feature))) {
    return "Configure ports and adapters on each package feature when layers contain {feature}.";
  }
  if (!features) return null;
  if (!policy.enabled || policy.layout !== "layered") return "Package features require an enabled layered package policy.";
  const parent = packageFeatureRoot(layers);
  if (!parent || !["application", "infrastructure", "composition"].every((role) => layers[role]?.startsWith(parent + "/{feature}/")) ||
      Object.values(layers).some((path) => path.includes(feature) && !path.startsWith(parent + "/{feature}/"))) {
    return "Use the same {feature} directory for application, infrastructure, composition and other repeated layers.";
  }
  if (Object.keys(features).some((name) => !isPackageFeatureName(name))) return "Use a visible source directory name for each feature.";
  return null;
}

export function packageFeatureAt(policy, relative) {
  if (!policy.features) return null;
  const prefix = packageFeatureRoot(policy.layers) + "/";
  if (!relative.startsWith(prefix)) return null;
  const name = relative.slice(prefix.length).split("/", 1)[0];
  return Object.hasOwn(policy.features, name) ? name : null;
}

export function packageFeaturePolicy(policy, name) {
  if (!name) return policy;
  const layers = Object.fromEntries(Object.entries(policy.layers).map(([role, path]) => [role, path.replace(feature, () => name)]));
  return { ...policy, ...policy.features[name], layers };
}

export function packagePortsEnabled(policy) {
  return policy?.enabled && policy.layout === "layered" &&
    (policy.portsAndAdapters || Object.values(policy.features ?? {}).some((item) => item.portsAndAdapters));
}

/** Package-relative directories for design previews, independent of filesystem observations. */
export function packageArchitecturePaths(policy) {
  if (policy.layout !== "layered") return [];
  const paths = [];
  const names = Object.keys(policy.features ?? {}).sort();
  for (const [role, path] of Object.entries(policy.layers)) {
    if (!path.includes(feature)) paths.push({ role, path });
  }
  for (const name of names.length ? names : [null]) {
    const resolved = packageFeaturePolicy(policy, name);
    if (name) {
      paths.push({ feature: name, role: "feature", path: `${packageFeatureRoot(policy.layers)}/${name}` });
      for (const [role, path] of Object.entries(resolved.layers)) {
        if (policy.layers[role].includes(feature)) paths.push({ feature: name, role, path });
      }
    }
    if (!resolved.portsAndAdapters) continue;
    for (const [role, layer] of [["ports", "application"], ["adapters", "infrastructure"]]) {
      const prefix = `${resolved.layers[layer]}/${role}`;
      for (const suffix of resolved.portsAndAdaptersLayout === "directional" ? ["/in", "/out"] : [""]) {
        paths.push({ ...(name ? { feature: name } : {}), role: role + suffix, path: prefix + suffix });
      }
    }
  }
  return paths;
}
