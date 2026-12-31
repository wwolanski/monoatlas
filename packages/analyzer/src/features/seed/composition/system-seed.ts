import { createServerArchitecture } from "#src/features/architecture/index.js";
import type { AuthoredRepositoryConfigV4, SystemSeedDesign } from "#src/features/architecture/index.js";
import type { SystemSeedOperations } from "#src/features/seed/application/ports/out/types/runtime-operations-port.js";
import { createSystemSeedProject, createSystemIntegrationPlan } from "#src/features/seed/application/system-seed-project.js";
import { fragmentSeedConfiguration } from "#src/features/seed/composition/fragment-config.js";
import { createSystemRuntime } from "#src/features/seed/infrastructure/generation/system-runtime.js";

const operations: SystemSeedOperations = { createSystemRuntime, createServerArchitecture };
function finalizeSystemSeedProject(project: ReturnType<typeof createSystemSeedProject>): ReturnType<typeof createSystemSeedProject> & { readonly authoredConfig: AuthoredRepositoryConfigV4 } {
  return fragmentSeedConfiguration(project);
}
function renderSystemSeedProject(design: SystemSeedDesign): ReturnType<typeof finalizeSystemSeedProject> {
  return finalizeSystemSeedProject(createSystemSeedProject(design, operations));
}
export function renderRepositorySystem(design: SystemSeedDesign): ReturnType<typeof createSystemSeedProject> {
  return createSystemSeedProject(design, operations);
}
function renderSystemIntegrationPlan(before: SystemSeedDesign, after: SystemSeedDesign): ReturnType<typeof createSystemIntegrationPlan> {
  return createSystemIntegrationPlan(before, after, operations, (input, adapters: SystemSeedOperations) =>
    finalizeSystemSeedProject(createSystemSeedProject(input, adapters)));
}

export { renderSystemSeedProject as createSystemSeedProject, renderSystemIntegrationPlan as createSystemIntegrationPlan };
