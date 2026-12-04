import { createServerSeedProject as project } from "#src/application/seed/server-seed-project.js";
import { createServerArchitecture } from "#src/domain/architecture/server-architecture.js";
import { createServerSeedDesign as design } from "#src/domain/architecture/server-seed.js";
import { createServerRuntime } from "#src/infrastructure/generation/server-runtime.js";

export function createServerSeedDesign(options) {
  return design(options);
}

export function createServerSeedProject(input, declaredRuntime) {
  return project(input, { createServerArchitecture, createServerRuntime }, declaredRuntime);
}
