import { createSystemSeedProject as project, createSystemIntegrationPlan as plan } from "#src/application/seed/system-seed-project.js";
import { createServerArchitecture } from "#src/domain/architecture/server-architecture.js";
import { createSystemRuntime } from "#src/infrastructure/generation/system-runtime.js";

const operations = { createSystemRuntime, createServerArchitecture };
export function createSystemSeedProject(design) { return project(design, operations); }
export function renderRepositorySystem(design, clientArchitecture, authoredRuntime) {
  return project(design, { ...operations, createSystemRuntime: (seed, server) =>
    createSystemRuntime(seed, server, clientArchitecture, authoredRuntime) });
}
export function createSystemIntegrationPlan(before, after) { return plan(before, after, operations); }
