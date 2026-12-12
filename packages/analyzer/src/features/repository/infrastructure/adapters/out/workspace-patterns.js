import fs from "node:fs";
import path from "node:path";

import { minimatch } from "minimatch";
import { parse } from "yaml";

const lockfileNames = ["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock"];
const normalizePattern = (pattern) => pattern.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/$/, "");

/** Read workspace patterns from the configuration selected by the root manager. */
export function resolveWorkspacePatterns(root, manifest) {
  const pnpmFile = path.join(root, "pnpm-workspace.yaml");
  const hasPnpmWorkspace = fs.existsSync(pnpmFile);
  const lockfiles = lockfileNames.filter((file) => fs.existsSync(path.join(root, file)));
  const detected = manifest.packageManager?.split("@")[0] ?? (
    hasPnpmWorkspace || lockfiles.includes("pnpm-lock.yaml") ? "pnpm" :
      lockfiles.includes("yarn.lock") ? "yarn" : "npm"
  );
  const metadata = { manager: detected, lockfiles, hasPnpmWorkspace };
  const field = detected === "pnpm" ? "pnpm-workspace.yaml" : "package.json#workspaces";
  const invalid = (message) => ({ ...metadata, patterns: [], issue: { field, code: "workspace-config", message } });

  let patterns;
  if (detected === "pnpm" && hasPnpmWorkspace) {
    try {
      const workspace = parse(fs.readFileSync(pnpmFile, "utf8"));
      if (workspace !== null && (typeof workspace !== "object" || Array.isArray(workspace))) {
        return invalid("Workspace configuration must be a mapping.");
      }
      patterns = workspace?.packages;
    } catch (error) {
      return invalid(error.message);
    }
  } else if (detected !== "pnpm") {
    const configured = manifest.workspaces;
    patterns = configured && typeof configured === "object" && !Array.isArray(configured)
      ? configured.packages ?? null : configured;
  }
  if (patterns !== undefined && (!Array.isArray(patterns) || patterns.some((value) => typeof value !== "string" || !value.trim()))) {
    return invalid("Workspace patterns must be an array of non-empty strings.");
  }
  return { ...metadata, patterns: (patterns ?? []).map((pattern) =>
    pattern.startsWith("!") ? `!${normalizePattern(pattern.slice(1))}` : normalizePattern(pattern)) };
}

export function matchesWorkspace(root, patterns) {
  return patterns.some((pattern) => !pattern.startsWith("!") && minimatch(root, pattern)) &&
    !patterns.some((pattern) => pattern.startsWith("!") && minimatch(root, pattern.slice(1)));
}
