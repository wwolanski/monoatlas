import {
  planRepositoryChange as plan,
  saveRepositoryChangePlan as save,
  validateRepositoryChangePlan as validate,
} from "#src/application/changes/plan-repository-change.js";
import { getArchitectureSeedPlan } from "#src/composition/architecture.js";
import { createChangePlanningOperations } from "#src/infrastructure/workspace/change-planning-operations.js";

/**
 * @typedef {ReturnType<typeof createChangePlanningOperations> & {
 *   getArchitectureSeedPlan: typeof getArchitectureSeedPlan
 * }} ChangePlanningOperations
 */
/** @type {ChangePlanningOperations} */
const operations = { ...createChangePlanningOperations(), getArchitectureSeedPlan };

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
