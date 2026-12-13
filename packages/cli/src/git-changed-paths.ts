import { spawnSync } from "node:child_process";
import path from "node:path";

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
export function readChangedRepositoryPaths({ root = process.cwd(), revision }: { root?: string; revision: string }): { repositoryRoot: string; baseRevision: string; paths: string[] } {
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
  for (const filename of nulFields(git(repositoryRoot, ["ls-files", "--others", "--exclude-standard", "-z"]))) {
    paths.add(filename);
  }

  return { repositoryRoot, baseRevision, paths: [...paths].sort((left, right) => left.localeCompare(right, "en")) };
}
