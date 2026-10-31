import { createServerSeedDesign as design, createServerSeedProject as project } from "#src/application/seed/server-seed-project.js";
import { createServerArchitecture } from "#src/domain/architecture/server-architecture.js";
import { createServerRuntime } from "#src/infrastructure/generation/server-runtime.js";

export function createServerSeedDesign(options) {
  return design(options);
}

export function createServerSeedProject(input) {
  return project(input, { createServerArchitecture, createServerRuntime });
}
