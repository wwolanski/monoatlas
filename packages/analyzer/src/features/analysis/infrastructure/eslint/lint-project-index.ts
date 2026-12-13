import path from "node:path";

interface Project {
  path: string;
  fileNames?: readonly string[];
  files?: readonly string[];
}

interface Tooling {
  typescript?: { projects?: readonly string[] };
  tools?: { typecheck?: { projects?: readonly string[] } };
}

/** A typecheck-only project can cover files outside the declared source
 * projects. Two configs in the selected tier leave membership ambiguous. */
export function lintProjectIndex<T extends Project>(root: string, projects: readonly T[], tooling: Tooling): Map<string, T | null> {
  const typecheckOnly = new Set(tooling.tools?.typecheck?.projects?.map((entry) => path.resolve(root, entry)));
  for (const entry of tooling.typescript?.projects ?? []) typecheckOnly.delete(path.resolve(root, entry));
  const members = new Map<string, T | null>();
  const fallback = new Map<string, T | null>();
  for (const project of projects) {
    const config = path.resolve(root, project.path);
    const index = typecheckOnly.has(config) ? fallback : members;
    for (const entry of project.fileNames ?? project.files ?? []) {
      const file = path.resolve(root, entry);
      const previous = index.get(file);
      if (previous === undefined) index.set(file, project);
      else if (previous && path.resolve(root, previous.path) !== config) index.set(file, null);
    }
  }
  for (const [file, project] of fallback) if (!members.has(file)) members.set(file, project);
  return members;
}
