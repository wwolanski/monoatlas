import { createServerArchitecture } from "#src/features/architecture/domain/server-architecture.js";
import { createSystemSeedProject as project, createSystemIntegrationPlan as plan } from "#src/features/seed/application/system-seed-project.js";
import { createSystemRuntime } from "#src/features/seed/infrastructure/adapters/out/generation/system-runtime.js";

const operations = { createSystemRuntime, createServerArchitecture };
export function createSystemSeedProject(design) { return project(design, operations); }
export function renderRepositorySystem(design) {
  return project(design, operations);
}
export function createSystemIntegrationPlan(before, after) { return plan(before, after, operations); }
