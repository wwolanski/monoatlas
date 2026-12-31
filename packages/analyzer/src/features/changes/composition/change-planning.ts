import { resolveConfigurationChoices } from "#src/features/architecture/inspection.js";
import {
  planRepositoryChange,
  saveRepositoryChangePlan,
  validateRepositoryChangePlan,
} from "#src/features/changes/application/plan-repository-change.js";
import type { PlanningServices } from "#src/features/changes/application/planning-services.types.js";
import { compareArchitectureContracts } from "#src/features/changes/composition/decision-preview.js";
import { inspectFastifyRoutes } from "#src/features/changes/composition/fastify-routes.js";
import { observeMonorepoChange } from "#src/features/changes/composition/monorepo-change-observation.js";
import { planningCatalogFingerprint } from "#src/features/changes/composition/planning-catalog.js";
import type { ChangePlan, PlanRequest } from "#src/features/changes/domain/change-plan.types.js";
import { createChangePlanningOperations } from "#src/features/changes/infrastructure/workspace/change-planning-operations.js";
import { collectTestingInventory } from "#src/features/repository/typescript.js";
import { createServerModuleSeed, createServerSeedProject, getArchitectureSeedPlan } from "#src/features/seed/index.js";

const operations = {
  ...createChangePlanningOperations(),
  resolveConfigurationChoices,
  catalogFingerprint: planningCatalogFingerprint,
  getArchitectureSeedPlan, compareArchitectureContracts, inspectFastifyRoutes, createServerSeedProject, createServerModuleSeed, observeMonorepoChange, collectTestingInventory,
} as PlanningServices;

/** Compose synchronous repository observations with the browser-safe planner. */
function composeRepositoryChangePlan<T extends PlanRequest>(input: { root?: string; change?: T } = {}): ChangePlan {
  return planRepositoryChange(input, operations);
}

/** Recompute current observations and validate a previously reviewed plan. */
function validateComposedRepositoryChangePlan(input: Parameters<typeof validateRepositoryChangePlan>[0] = {}): { apiVersion: string; valid: boolean; issues: { code: string; message: string; }[]; } {
  return validateRepositoryChangePlan(input, operations);
}

/** Save a valid plan to a new, safe JSON path outside its selected scope. */
function saveComposedRepositoryChangePlan(input: Parameters<typeof saveRepositoryChangePlan>[0] = {}): { path: string; id: string; } {
  return saveRepositoryChangePlan(input, operations);
}

export { composeRepositoryChangePlan as planRepositoryChange, saveComposedRepositoryChangePlan as saveRepositoryChangePlan,
  validateComposedRepositoryChangePlan as validateRepositoryChangePlan };
