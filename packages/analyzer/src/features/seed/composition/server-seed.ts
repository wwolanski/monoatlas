import { createServerArchitecture, createServerSeedDesign as design } from "#src/features/architecture/index.js";
import { createServerSeedProject as project } from "#src/features/seed/application/server-seed-project.js";
import { createServerRuntime } from "#src/features/seed/infrastructure/generation/server-runtime.js";

export function createServerSeedDesign(options?: Parameters<typeof design>[0]): ReturnType<typeof design> {
  return design(options);
}

export function createServerSeedProject(input: ReturnType<typeof design>, declaredRuntime?: Parameters<typeof project>[2]): ReturnType<typeof project> {
  return project(input, { createServerArchitecture, createServerRuntime }, declaredRuntime);
}
