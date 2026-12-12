import {
  planRepositoryChange as plan,
  saveRepositoryChangePlan as save,
  validateRepositoryChangePlan as validate,
} from "#src/features/changes/application/plan-repository-change.js";
import { compareArchitectureContracts } from "#src/features/changes/composition/decision-preview.js";
import { inspectFastifyRoutes } from "#src/features/changes/composition/fastify-routes.js";
import { observeMonorepoChange } from "#src/features/changes/composition/monorepo-change-observation.js";
import { planningCatalogFingerprint } from "#src/features/changes/composition/planning-catalog.js";
import { createChangePlanningOperations } from "#src/features/changes/infrastructure/adapters/out/workspace/change-planning-operations.js";
import { collectTestingInventory } from "#src/features/repository/infrastructure/adapters/out/testing-system-inventory.js";
import { getArchitectureSeedPlan } from "#src/features/seed/composition/client-seed.js";
import { createServerSeedProject } from "#src/features/seed/composition/server-seed.js";

/**
 * @typedef {ReturnType<typeof createChangePlanningOperations> & {
 *   catalogFingerprint: typeof planningCatalogFingerprint,
 *   getArchitectureSeedPlan: typeof getArchitectureSeedPlan,
 *   compareArchitectureContracts: typeof compareArchitectureContracts,
 *   inspectFastifyRoutes: typeof inspectFastifyRoutes
 * }} ChangePlanningOperations
 */
/** @type {ChangePlanningOperations} */
const operations = {
  ...createChangePlanningOperations(),
  catalogFingerprint: planningCatalogFingerprint,
  getArchitectureSeedPlan, compareArchitectureContracts, inspectFastifyRoutes, createServerSeedProject, observeMonorepoChange, collectTestingInventory,
};

/** Compose synchronous repository observations with the browser-safe planner. */
export function planRepositoryChange(input = {}) {
  return plan(input, operations);
}

/** Recompute current observations and validate a previously reviewed plan. */
export function validateRepositoryChangePlan(input = {}) {
  return validate(input, operations);
}

/** Save a valid plan to a new, safe JSON path outside its selected scope. */
export function saveRepositoryChangePlan(input = {}) {
  return save(input, operations);
}
