import path from "node:path";

/** Index project membership once for every project collection in a resolver run. */
export function typeScriptProjectMembership(projects, resolverContext) {
  const collections = resolverContext.cache("typescript-project-membership", () => new WeakMap());
  if (collections.has(projects)) return collections.get(projects);

  const projectsByFile = new Map();
  const filesByProject = new Map();
  const projectsByOutputDirectory = new Map();
  const projectOrder = new Map();
  const projectsWithoutFileNames = [];
  for (const [index, project] of projects.entries()) {
    projectOrder.set(project, index);
    for (const output of [project.options?.outDir, project.options?.declarationDir].filter(Boolean)) {
      const directory = path.resolve(output);
      const outputProjects = projectsByOutputDirectory.get(directory) ?? [];
      outputProjects.push(project);
      projectsByOutputDirectory.set(directory, outputProjects);
    }
    if (!Array.isArray(project.fileNames)) {
      projectsWithoutFileNames.push(project);
      continue;
    }
    const fileNames = new Set(project.fileNames);
    filesByProject.set(project, fileNames);
    for (const filename of fileNames) {
      const fileProjects = projectsByFile.get(filename) ?? [];
      fileProjects.push(project);
      projectsByFile.set(filename, fileProjects);
    }
  }
  const index = {
    applicableProjects(filename) {
      const owners = projectsByFile.get(filename) ?? [];
      return projectsWithoutFileNames.length
        ? [...projectsWithoutFileNames, ...owners].sort((left, right) => projectOrder.get(left) - projectOrder.get(right))
        : owners;
    },
    projectsForFile: (filename) => projectsByFile.get(filename) ?? [],
    projectsForOutput: (filename, workspaceId) => {
      const matches = new Set();
      let directory = path.dirname(path.resolve(filename));
      while (true) {
        for (const project of projectsByOutputDirectory.get(directory) ?? []) {
          if (project.workspaceId === workspaceId) matches.add(project);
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
