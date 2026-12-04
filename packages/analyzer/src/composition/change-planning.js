import {
  planRepositoryChange as plan,
  saveRepositoryChangePlan as save,
  validateRepositoryChangePlan as validate,
} from "#src/application/changes/plan-repository-change.js";
import { getArchitectureSeedPlan } from "#src/composition/architecture.js";
import { compareArchitectureContracts } from "#src/composition/decision-preview.js";
import { inspectFastifyRoutes } from "#src/composition/fastify-routes.js";
import { observeMonorepoChange } from "#src/composition/monorepo-change-observation.js";
import { planningCatalogFingerprint } from "#src/composition/planning-catalog.js";
import { createServerSeedProject } from "#src/composition/server-seed.js";
import { collectTestingInventory } from "#src/infrastructure/repository/testing-system-inventory.js";
import { createChangePlanningOperations } from "#src/infrastructure/workspace/change-planning-operations.js";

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
