import { createSystemSeedDesign } from "#src/domain/architecture/system-seed.js";
import { createServerArchitecture } from "#src/domain/architecture/server-architecture.js";
import { createSystemSeedProject as project, createSystemIntegrationPlan as plan } from "#src/application/seed/system-seed-project.js";
import { createSystemRuntime } from "#src/infrastructure/generation/system-runtime.js";

const operations = { createSystemRuntime, createServerArchitecture };
export { createSystemSeedDesign };
export function createSystemSeedProject(design) { return project(design, operations); }
export function createSystemIntegrationPlan(before, after) { return plan(before, after, operations); }
