import { createServerArchitecture, createServerSeedDesign, serverModuleBoundaryPaths } from "#src/features/architecture/index.js";
import type { AuthoredRepositoryConfig, ServerArchitectureConfig } from "#src/features/architecture/index.js";
import { createServerSeedProject } from "#src/features/seed/application/server-seed-project.js";
import { fragmentSeedConfiguration } from "#src/features/seed/composition/fragment-config.js";
import { serverModuleFiles } from "#src/features/seed/infrastructure/generation/server-module-files.js";
import { createServerRuntime } from "#src/features/seed/infrastructure/generation/server-runtime.js";

function renderServerSeedDesign(options?: Parameters<typeof createServerSeedDesign>[0]): ReturnType<typeof createServerSeedDesign> {
  return createServerSeedDesign(options);
}

function renderServerSeedProject(input: ReturnType<typeof createServerSeedDesign>, declaredRuntime?: Parameters<typeof createServerSeedProject>[2]):
  ReturnType<typeof createServerSeedProject> & { readonly config: AuthoredRepositoryConfig } {
  return fragmentSeedConfiguration(renderRepositoryServer(input, declaredRuntime));
}


export function renderRepositoryServer(input: ReturnType<typeof createServerSeedDesign>, declaredRuntime?: Parameters<typeof createServerSeedProject>[2]): ReturnType<typeof createServerSeedProject> {
  return createServerSeedProject(input, { createServerArchitecture, createServerRuntime }, declaredRuntime);
}

/** Project just the default module contract and files into an existing server layout. */
function createServerModuleSeed({ root, unit, starters, architecture }: {
  root: string; unit: string; starters: boolean; architecture: ServerArchitectureConfig;
}): { module: { portsAndAdapters: boolean; portsAndAdaptersLayout?: "flat" | "directional" };
  entries: { kind: "file" | "directory"; path: string; content?: string }[] } {
  const defaults = createServerArchitecture({ units: [unit] }).modules[unit];
  const module = { portsAndAdapters: defaults.portsAndAdapters,
    ...(defaults.portsAndAdaptersLayout === undefined ? {} : { portsAndAdaptersLayout: defaults.portsAndAdaptersLayout }) };
  const modulePath = `${root === "." ? "" : `${root}/`}${architecture.directories.units}/${unit}`;
  const files = serverModuleFiles(root === "." ? "" : root, unit, 0, {
    example: false, httpRegistration: Boolean(architecture.fastify), moduleRoot: architecture.directories.units,
    applicationLayer: architecture.layers.application, compositionLayer: architecture.layers.composition,
    publicEntry: architecture.entries.public,
  });
  const paths = new Set<string>([modulePath]);
  if (starters) {
    const layout = { ...architecture, modules: { [unit]: module } };
    for (const path of Object.values(serverModuleBoundaryPaths(layout, unit, modulePath))) if (path) paths.add(path);
  }
  for (const path of [...paths, ...files.map((file) => file.path)]) {
    let parent = path.slice(0, path.lastIndexOf("/"));
    while (parent.startsWith(`${modulePath}/`)) {
      paths.add(parent);
      parent = parent.slice(0, parent.lastIndexOf("/"));
    }
  }
  return { module, entries: [...[...paths].map((path) => ({ kind: "directory" as const, path })), ...files] };
}

export { renderServerSeedDesign as createServerSeedDesign, renderServerSeedProject as createServerSeedProject, createServerModuleSeed };
