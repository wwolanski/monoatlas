function normalizePath(value) {
  const segments = [];
  for (const segment of value.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === ".." && segments.length && segments.at(-1) !== "..") segments.pop();
    else segments.push(segment);
  }
  return segments.join("/") || ".";
}

/** Shared semantic constraints after the complete declaration schema succeeds. */
export function validateRepositoryToolingValues(config) {
  const issues = [];
  const issue = (field, message) => issues.push({ field, code: "invalid-value", message,
    hint: "Correct this explicit declaration; reading configuration never supplies missing choices." });
  const relative = (field, value, { pattern = false } = {}) => {
    const source = value.trim().replaceAll("\\", "/");
    const normalized = normalizePath(source).replace(/^\.\//, "").replace(/\/+$/, "");
    if (!source || source.startsWith("/") || /^[A-Za-z]:\//.test(source)) {
      issue(field, "Path or pattern must be relative to the repository root.");
    } else if (normalized === ".." || normalized.startsWith("../")) {
      issue(field, "Path or pattern must not escape the repository root.");
    } else if (!pattern && /[?*\u005B\u005D{}]/.test(source)) {
      issue(field, "Use an explicit repository path, not a glob pattern.");
    }
    return normalized;
  };
  const patterns = (prefix, values) => values.forEach((value, index) => relative(`${prefix}.${index}`, value, { pattern: true }));
  const tooling = config.tooling;
  patterns("tooling.ignores", tooling.ignores);
  patterns("tooling.typescript.manifest", tooling.typescript.manifest);
  patterns("tooling.typescript.defaultProjectFiles", tooling.typescript.defaultProjectFiles);
  patterns("tooling.typeLocality.ignoredPrefixes", tooling.typeLocality.ignoredPrefixes);
  for (const name of ["filePatterns", "externalPatterns", "supportPatterns"]) patterns(`tooling.testing.${name}`, tooling.testing[name]);
  const roots = new Set();
  tooling.testing.roots.forEach((root, index) => {
    const normalized = relative(`tooling.testing.roots.${index}.path`, root.path);
    if (roots.has(normalized)) issue(`tooling.testing.roots.${index}.path`, `Testing roots must not contain duplicate path "${normalized}".`);
    roots.add(normalized);
  });
  const packages = new Set();
  for (const [index, entry] of (tooling.testing.packages ?? []).entries()) {
    const normalized = relative(`tooling.testing.packages.${index}.path`, entry.path);
    if (packages.has(normalized)) issue(`tooling.testing.packages.${index}.path`, "Package testing paths must be unique.");
    packages.add(normalized);
    for (const name of ["source", "tests"]) relative(`tooling.testing.packages.${index}.${name}`, entry[name]);
  }
  const controls = [["tooling.rules", tooling.rules], ...Object.entries(config.applications)
    .map(([id, app]) => [`applications.${id}.rules`, app.rules])];
  for (const [prefix, rules] of controls) for (const [ruleId, control] of Object.entries(rules)) {
    if (typeof control === "boolean") continue;
    for (const [index, pattern] of (control.exceptions ?? []).entries()) {
      const field = `${prefix}.${ruleId}.exceptions.${index}`;
      relative(field, pattern, { pattern: true });
      if (pattern.trim().replaceAll("\\", "/").replace(/^\.\//, "").startsWith("!")) issue(field, "Rule exceptions must not be negated globs.");
    }
  }
  return issues;
}
