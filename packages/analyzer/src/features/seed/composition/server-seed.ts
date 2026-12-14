import { createServerArchitecture, createServerSeedDesign } from "#src/features/architecture/index.js";
import { createServerSeedProject } from "#src/features/seed/application/server-seed-project.js";
import { createServerRuntime } from "#src/features/seed/infrastructure/generation/server-runtime.js";

function renderServerSeedDesign(options?: Parameters<typeof createServerSeedDesign>[0]): ReturnType<typeof createServerSeedDesign> {
  return createServerSeedDesign(options);
}

function renderServerSeedProject(input: ReturnType<typeof createServerSeedDesign>, declaredRuntime?: Parameters<typeof createServerSeedProject>[2]): ReturnType<typeof createServerSeedProject> {
  return createServerSeedProject(input, { createServerArchitecture, createServerRuntime }, declaredRuntime);
}

export { renderServerSeedDesign as createServerSeedDesign, renderServerSeedProject as createServerSeedProject };
