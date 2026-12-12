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
