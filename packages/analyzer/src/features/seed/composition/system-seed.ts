import { createServerArchitecture } from "#src/features/architecture/index.js";
import type { SystemSeedDesign } from "#src/features/architecture/index.js";
import { createSystemSeedProject as project, createSystemIntegrationPlan as plan } from "#src/features/seed/application/system-seed-project.js";
import { createSystemRuntime } from "#src/features/seed/infrastructure/generation/system-runtime.js";

const operations = { createSystemRuntime, createServerArchitecture };
export function createSystemSeedProject(design: SystemSeedDesign): ReturnType<typeof project> { return project(design, operations); }
export function renderRepositorySystem(design: SystemSeedDesign): ReturnType<typeof project> {
  return project(design, operations);
}
export function createSystemIntegrationPlan(before: SystemSeedDesign, after: SystemSeedDesign): ReturnType<typeof plan> { return plan(before, after, operations); }
