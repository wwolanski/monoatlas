import type { PathSelectionDecision, PathSelectionRule, PathVisibilityFacts, RepositorySelectionStatus } from "#src/features/repository/domain/path-selection.types.js";

/** Evaluate independently observed path facts against the discovery policy. */
export function evaluatePathSelection(facts: PathVisibilityFacts, status: RepositorySelectionStatus,
  { required, configuredIgnored }: { required: boolean; configuredIgnored: boolean }): PathSelectionDecision {
  const { path, tracked, trackedExact, reincludedBelow, rule } = facts;
  const decision = (visible: boolean, reason: PathSelectionDecision["reason"], source?: PathSelectionRule): PathSelectionDecision => ({
    path, visible, tracked, reason, ...(reincludedBelow ? { reincludedBelow: true } : {}), ...(source ? { rule: source } : {}),
  });
  if (isTechnicalSelectionBoundary(path)) return decision(false, "technical-boundary");
  if (required) return decision(true, "required-input");
  if (configuredIgnored) return decision(false, "configured-ignore");
  if (status === "disabled" || status === "unavailable") return decision(true, status);
  if (!facts.observed) return decision(true, "unavailable");
  if (trackedExact) return decision(true, "tracked", rule);
  if (facts.ignored) return decision(false, "gitignore", rule);
  return decision(true, facts.reincluded ? "reincluded" : "visible", rule);
}

export function normalizeSelectionPath(value: string): string {
  const parts = value.split("/");
  if (value.startsWith("/") || parts.includes("..")) {
    throw new TypeError("Repository selection paths must be relative and stay inside the repository root");
  }
  return parts.filter((part) => part !== "" && part !== ".").join("/") || ".";
}

export function isTechnicalSelectionBoundary(relativePath: string): boolean {
  const parts = relativePath.split("/");
  return parts.some((part) => part === ".git" || part === ".codegraph" || part === "node_modules" || part === ".monoatlas-cache") ||
    parts.some((part, index) => part === ".monoatlas" && parts[index + 1] === ".cache");
}
