import { minimatch } from "minimatch";

/** A globally ignored directory excludes descendants as well as exact matches. */
export function isIgnoredPath(relative, ignores = []) {
  const parts = relative.split("/");
  return parts.some((_, index) => ignores.some((pattern) => {
    const ancestor = parts.slice(0, index + 1).join("/");
    return minimatch(ancestor, pattern, { dot: true }) ||
      minimatch(`${ancestor}/__repoatlas_ignore_probe__`, pattern, { dot: true });
  }));
}
