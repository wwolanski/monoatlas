import fs from "node:fs";
import path from "node:path";

import { parse } from "yaml";

import type { Manifest } from "#src/features/repository/infrastructure/observation/package-inventory.types.js";

const lockfileNames = ["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock"];
const normalizePattern = (pattern: string) => pattern.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/$/, "");

interface WorkspacePatterns {
  patterns: string[];
  issue?: { field: string; code: string; message: string };
  manager: string;
  lockfiles: string[];
  hasPnpmWorkspace: boolean;
}

/** Read workspace patterns from the configuration selected by the root manager. */
export function resolveWorkspacePatternsWith(filesystem: typeof fs, root: string, manifest: Manifest): WorkspacePatterns {
  const pnpmFile = path.join(root, "pnpm-workspace.yaml");
  const hasPnpmWorkspace = filesystem.existsSync(pnpmFile);
  const lockfiles = lockfileNames.filter((file) => filesystem.existsSync(path.join(root, file)));
  const detected = manifest.packageManager?.split("@")[0] ?? (
    hasPnpmWorkspace || lockfiles.includes("pnpm-lock.yaml") ? "pnpm" :
      lockfiles.includes("yarn.lock") ? "yarn" : "npm"
  );
  const metadata = { manager: detected, lockfiles, hasPnpmWorkspace };
  const field = detected === "pnpm" ? "pnpm-workspace.yaml" : "package.json#workspaces";
  const invalid = (message: string) => ({ ...metadata, patterns: [], issue: { field, code: "workspace-config", message } });

  let patterns: unknown;
  if (detected === "pnpm" && hasPnpmWorkspace) {
    try {
      const workspace: unknown = parse(filesystem.readFileSync(pnpmFile, "utf8"));
      if (workspace !== null && (typeof workspace !== "object" || Array.isArray(workspace))) {
        return invalid("Workspace configuration must be a mapping.");
      }
      patterns = workspace && "packages" in workspace ? workspace.packages : undefined;
    } catch (error) {
      return invalid(error instanceof Error ? error.message : String(error));
    }
  } else if (detected !== "pnpm") {
    const configured = manifest.workspaces;
    patterns = configured && typeof configured === "object" && !Array.isArray(configured)
      ? configured.packages ?? null : configured;
  }
  if (patterns !== undefined && (!Array.isArray(patterns) || !patterns.every((value): value is string => typeof value === "string" && value.trim() !== ""))) {
    return invalid("Workspace patterns must be an array of non-empty strings.");
  }
  return { ...metadata, issue: undefined, patterns: (patterns ?? []).map((pattern) =>
    pattern.startsWith("!") ? `!${normalizePattern(pattern.slice(1))}` : normalizePattern(pattern)) };
}

export const resolveWorkspacePatterns = resolveWorkspacePatternsWith.bind(undefined, fs);
