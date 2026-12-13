import type { RepositoryModelIssue, RepositoryModelConfig, RepositoryToolingConfig } from "#src/features/architecture/domain/repository-model.js";

export interface ValidatedTooling extends RepositoryToolingConfig {
  paths: Record<string, string | null>;
  tools: { output: { format: string }; typecheck: { projects: string[] }; knip: { config: string | null; directory: string | null } };
  ignores: readonly string[];
  typescript: { projects: string[]; lintProject: string | null; manifest: readonly string[]; defaultProjectFiles: readonly string[] };
  typeLocality: { ignoredPrefixes: readonly string[] };
  testing: {
    filePatterns: readonly string[];
    externalPatterns: readonly string[];
    supportPatterns: readonly string[];
    roots: readonly { path: string }[];
    packages?: readonly { path: string; source: string; tests: string }[];
  };
  rules: Record<string, boolean | { exceptions?: readonly string[] }>;
}

function normalizePath(value: string) {
  const segments = [];
  for (const segment of value.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === ".." && segments.length && segments.at(-1) !== "..") segments.pop();
    else segments.push(segment);
  }
  return segments.join("/") || ".";
}

/** Shared semantic constraints after the complete declaration schema succeeds. */
export function validateRepositoryToolingValues(config: RepositoryModelConfig): RepositoryModelIssue[] {
  const issues: RepositoryModelIssue[] = [];
  const issue = (field: string, message: string, code = "invalid-value") => issues.push({ field, code, message,
    hint: "Correct this explicit declaration; reading configuration never supplies missing choices." });
  const relative = (field: string, value: string, { pattern = false } = {}) => {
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
  const patterns = (prefix: string, values: readonly string[]) => values.forEach((value, index) => relative(`${prefix}.${index}`, value, { pattern: true }));
  const tooling = config.tooling as ValidatedTooling;
  const reviewedDynamicLoads = new Set();
  const sourceExtensions = /\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/u;
  const forbiddenPathCharacters = ["?", "*", "[", "]", "{", "}", "\u0000"];
  for (const [index, entry] of (tooling.reviewedDynamicLoads ?? []).entries()) {
    const field = `tooling.reviewedDynamicLoads.${index}`;
    const { path, line, column, code, reason } = entry;
    const segments = path.split("/");
    const canonicalPath = path === path.trim() && !path.includes("\\") && !path.includes(":") &&
      !forbiddenPathCharacters.some((character) => path.includes(character)) && !path.startsWith("/") && !/^[A-Za-z]:/u.test(path) &&
      segments.every((segment) => segment && segment !== "." && segment !== "..") && sourceExtensions.test(path);
    if (!canonicalPath) {
      issue(`${field}.path`, "Use an exact canonical repository-relative JavaScript or TypeScript source file path without globs or traversal.", "invalid-path");
    }
    if (!code.trim()) issue(`${field}.code`, "Include the exact nonempty source text of the dynamic loader call.");
    if (!reason.trim()) issue(`${field}.reason`, "Explain why this exact dynamic loader call is reviewed.");
    const identity = JSON.stringify([path, line, column]);
    if (reviewedDynamicLoads.has(identity)) {
      issue(`${field}.line`, "Reviewed dynamic loader declarations must be unique for each exact path and callsite.", "duplicate-reviewed-load");
    }
    reviewedDynamicLoads.add(identity);
  }
  patterns("tooling.ignores", tooling.ignores);
  patterns("tooling.typescript.manifest", tooling.typescript.manifest);
  patterns("tooling.typescript.defaultProjectFiles", tooling.typescript.defaultProjectFiles);
  patterns("tooling.typeLocality.ignoredPrefixes", tooling.typeLocality.ignoredPrefixes);
  for (const name of ["filePatterns", "externalPatterns", "supportPatterns"] as const) patterns(`tooling.testing.${name}`, tooling.testing[name]);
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
    for (const name of ["source", "tests"] as const) relative(`tooling.testing.packages.${index}.${name}`, entry[name]);
  }
  const controls = [["tooling.rules", tooling.rules], ...Object.entries(config.applications)
    .map(([id, app]) => [`applications.${id}.rules`, app.rules as ValidatedTooling["rules"]] as const)] as const;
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
