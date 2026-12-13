import path from "node:path";

import type { ResolverContext } from "#src/features/repository/infrastructure/observation/resolver-context.js";

import type ts from "typescript";


export interface Project {
  path: string; workspaceId?: string; options?: ts.CompilerOptions; fileNames?: readonly string[];
}
export interface Membership<T> {
  applicableProjects(filename: string): T[];
  projectsForFile(this: void, filename: string): T[];
  projectsForOutput(filename: string, workspaceId: string): T[];
  hasFile(project: T, filename: string): boolean;
}


/** Index project membership once for every project collection in a resolver run. */
export function typeScriptProjectMembership<T extends Project | string>(projects: readonly T[], resolverContext: ResolverContext): Membership<T> {
  const collections = resolverContext.cache("typescript-project-membership", () => new WeakMap<readonly T[], Membership<T>>());
  const previous = collections.get(projects);
  if (previous) return previous;

  const projectsByFile = new Map<string, T[]>();
  const filesByProject = new Map<T, Set<string>>();
  const projectsByOutputDirectory = new Map<string, T[]>();
  const projectOrder = new Map<T, number>();
  const projectsWithoutFileNames: T[] = [];
  for (const [index, project] of projects.entries()) {
    projectOrder.set(project, index);
    if (typeof project === "string") { projectsWithoutFileNames.push(project); continue; }
    for (const output of [project.options?.outDir, project.options?.declarationDir].filter((value): value is string => !!value)) {
      const directory = path.resolve(output);
      const outputProjects = projectsByOutputDirectory.get(directory) ?? [];
      outputProjects.push(project);
      projectsByOutputDirectory.set(directory, outputProjects);
    }
    if (!Array.isArray(project.fileNames)) {
      projectsWithoutFileNames.push(project);
      continue;
    }
    const fileNames = new Set<string>(project.fileNames);
    filesByProject.set(project, fileNames);
    for (const filename of fileNames) {
      const fileProjects = projectsByFile.get(filename) ?? [];
      fileProjects.push(project);
      projectsByFile.set(filename, fileProjects);
    }
  }
  const index: Membership<T> = {
    applicableProjects(filename) {
      const owners = projectsByFile.get(filename) ?? [];
      return projectsWithoutFileNames.length
        ? [...projectsWithoutFileNames, ...owners].sort((left, right) => projectOrder.get(left)! - projectOrder.get(right)!)
        : owners;
    },
    projectsForFile: (filename) => projectsByFile.get(filename) ?? [],
    projectsForOutput: (filename, workspaceId) => {
      const matches = new Set<T>();
      let directory = path.dirname(path.resolve(filename));
      while (true) {
        for (const project of projectsByOutputDirectory.get(directory) ?? []) {
          if (typeof project !== "string" && project.workspaceId === workspaceId) matches.add(project);
        }
        const parent = path.dirname(directory);
        if (parent === directory) break;
        directory = parent;
      }
      return [...matches];
    },
    hasFile: (project, filename) => filesByProject.get(project)?.has(filename) ?? false,
  };
  collections.set(projects, index);
  return index;
}
