import { createServerArchitecture, createServerSeedDesign, serverModuleBoundaryPaths } from "#src/features/architecture/index.js";
import type { AuthoredRepositoryConfig, AuthoredRepositoryConfigV4, ServerArchitectureConfig } from "#src/features/architecture/index.js";
import type { ServerSeedOperations } from "#src/features/seed/application/ports/out/types/runtime-operations-port.js";
import { createServerSeedProject } from "#src/features/seed/application/server-seed-project.js";
import { fragmentSeedConfiguration } from "#src/features/seed/composition/fragment-config.js";
import { serverModuleFiles } from "#src/features/seed/infrastructure/generation/server-module-files.js";
import { createServerRuntime } from "#src/features/seed/infrastructure/generation/server-runtime.js";

const operations: ServerSeedOperations = { createServerArchitecture, createServerRuntime };

function renderServerSeedDesign(options?: Parameters<typeof createServerSeedDesign>[0]): ReturnType<typeof createServerSeedDesign> {
  return createServerSeedDesign(options);
}

function renderServerSeedProject(input: ReturnType<typeof createServerSeedDesign>, declaredRuntime?: Parameters<typeof createServerSeedProject>[2]):
  ReturnType<typeof createServerSeedProject> & { readonly config: AuthoredRepositoryConfig; readonly authoredConfig: AuthoredRepositoryConfigV4 } {
  return fragmentSeedConfiguration(renderRepositoryServer(input, declaredRuntime));
}


export function renderRepositoryServer(input: ReturnType<typeof createServerSeedDesign>, declaredRuntime?: Parameters<typeof createServerSeedProject>[2]): ReturnType<typeof createServerSeedProject> {
  return createServerSeedProject(input, operations, declaredRuntime);
}

/** Project just the default module contract and files into an existing server layout. */
function createServerModuleSeed({ root, unit, starters, architecture, template }: {
  root: string; unit: string; starters: boolean; architecture: ServerArchitectureConfig;
  template?: Partial<ServerArchitectureConfig["modules"][string]>;
}): { module: ServerArchitectureConfig["modules"][string];
  entries: { kind: "file" | "directory"; path: string; content?: string }[] } {
  const defaults = createServerArchitecture({ units: [unit] }).modules[unit];
  const portsAndAdapters = template?.portsAndAdapters ?? defaults.portsAndAdapters;
  const portsAndAdaptersLayout = portsAndAdapters ? template?.portsAndAdaptersLayout ?? defaults.portsAndAdaptersLayout : undefined;
  const module = { portsAndAdapters,
    ...(portsAndAdaptersLayout === undefined ? {} : { portsAndAdaptersLayout }),
    ...(template?.portable ? { portable: structuredClone(template.portable) } : {}) };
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
