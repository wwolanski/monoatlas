import path from "node:path";

import type { observeRepositorySelection } from "#src/features/repository/selection.js";

/** Only generated trees with a known producer qualify. Keep tracked files and ignored local fixtures. */
export function buildOutputFilter(selection: ReturnType<typeof observeRepositorySelection>, ownerRoots: readonly string[] = []): {
  observeProject: (file: string) => void;
  isIgnoredOutput: (file: string) => boolean;
} {
  const roots = new Set<string>();
  for (const root of ownerRoots) {
    for (const directory of ["build", "release", "releases", ".cache"]) roots.add(path.posix.join(root, directory));
  }

  function observeProject(file: string) {
    if (!/\.(?:cs|fs|vb)proj$/i.test(file)) return;
    for (const directory of ["bin", "obj"]) roots.add(path.posix.join(path.posix.dirname(file), directory));
  }

  function isIgnoredOutput(file: string) {
    for (let parent = path.posix.dirname(file); parent !== "."; parent = path.posix.dirname(parent)) {
      if (roots.has(parent)) return selection.classify(file).reason === "gitignore";
    }
    return false;
  }

  return { observeProject, isIgnoredOutput };
}
