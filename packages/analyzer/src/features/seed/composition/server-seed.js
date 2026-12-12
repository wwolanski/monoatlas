import { createServerArchitecture } from "#src/features/architecture/domain/server-architecture.js";
import { createServerSeedDesign as design } from "#src/features/architecture/domain/server-seed.js";
import { createServerSeedProject as project } from "#src/features/seed/application/server-seed-project.js";
import { createServerRuntime } from "#src/features/seed/infrastructure/adapters/out/generation/server-runtime.js";

export function createServerSeedDesign(options) {
  return design(options);
}

export function createServerSeedProject(input, declaredRuntime) {
  return project(input, { createServerArchitecture, createServerRuntime }, declaredRuntime);
}
