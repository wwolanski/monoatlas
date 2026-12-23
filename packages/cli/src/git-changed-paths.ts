import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { loadConfig } from "@monoatlas/analyzer/config";
import { observeRepositorySelection } from "@monoatlas/analyzer/workspace";

function git(root: string, args: string[]) {
  const result = spawnSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const details = result.stderr.trim();
    throw new Error(details || `Git command failed: ${args.join(" ")}`);
  }
  return result.stdout;
}

function nulFields(output: string) {
  return output.split("\0").filter(Boolean);
}

function changedPathsFromDiff(output: string) {
  const fields = nulFields(output);
  const paths = new Set<string>();
  for (let index = 0; index < fields.length;) {
    const status = fields[index++];
    paths.add(fields[index++]);
    if (status.startsWith("R") || status.startsWith("C")) paths.add(fields[index++]);
  }
  return paths;
}

/** Return changed repository-relative paths from a commit to the current worktree. */
export function readChangedRepositoryPaths({ root = process.cwd(), revision, respectGitignore, requiredPaths = [] }: {
  root?: string; revision: string; respectGitignore?: boolean; requiredPaths?: readonly string[];
}): { repositoryRoot: string; baseRevision: string; paths: string[] } {
  const requestedRoot = path.resolve(root);
  let repositoryRoot;
  try {
    repositoryRoot = git(requestedRoot, ["rev-parse", "--show-toplevel"]).trim();
  } catch (error) {
    throw new Error(`--since requires a Git repository: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }

  let baseRevision;
  try {
    baseRevision = git(repositoryRoot, ["rev-parse", "--verify", "--end-of-options", `${revision}^{commit}`]).trim();
  } catch (error) {
    throw new Error(`--since revision "${revision}" does not resolve to a commit: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }

  const diff = git(repositoryRoot, ["diff", "--name-status", "-z", "--find-renames", baseRevision, "--"]);
  const paths = changedPathsFromDiff(diff);
  let config: { tooling?: { respectGitignore?: boolean; ignores?: readonly string[] } } | undefined;
  try { config = loadConfig(repositoryRoot); }
  catch { /* Let the normal command preflight report missing or invalid config. */ }
  const active = respectGitignore ?? config?.tooling?.respectGitignore ?? true;
  const selection = observeRepositorySelection(repositoryRoot, {
    respectGitignore: active,
    ignores: config?.tooling?.ignores,
    requiredPaths,
  });
  const required = new Set(requiredPaths.map((filename) => filename.replaceAll("\\", "/").replace(/^\.\//, "")));
  // Git compresses ignored trees to directory entries, avoiding a walk of
  // large products while retaining enough path coverage for owner and graph
  // dependency closure. Explicit dependencies are added after the batch.
  const untracked = active
    ? new Set([
      ...nulFields(git(repositoryRoot, ["ls-files", "--others", "--exclude-per-directory=.gitignore", "-z"])),
      ...nulFields(git(repositoryRoot, ["ls-files", "--others", "--ignored", "--exclude-per-directory=.gitignore", "--directory", "-z"])),
    ])
    : new Set(nulFields(git(repositoryRoot, ["ls-files", "--others", "--exclude-standard", "-z"])));
  for (const raw of untracked) {
    const filename = raw.endsWith("/") ? raw.slice(0, -1) : raw;
    const parts = filename.split("/");
    const hardBoundary = parts.some((part) => [".git", ".codegraph", "node_modules", ".monoatlas-cache"].includes(part)) ||
      parts.some((part, index) => part === ".monoatlas" && parts[index + 1] === ".cache");
    if (!filename || active && hardBoundary) continue;
    paths.add(filename);
  }
  for (const filename of required) {
    const decision = selection.classify(filename, { required: true });
    if (decision.tracked !== true && fs.existsSync(path.resolve(repositoryRoot, ...filename.split("/")))) paths.add(filename);
  }

  return { repositoryRoot, baseRevision, paths: [...paths].sort((left, right) => left.localeCompare(right, "en")) };
}
