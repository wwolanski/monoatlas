import {
  planRepositoryChange as plan,
  saveRepositoryChangePlan as save,
  validateRepositoryChangePlan as validate,
} from "#src/features/changes/application/plan-repository-change.js";
import type { PlanningServices } from "#src/features/changes/application/planning-services.types.js";
import { compareArchitectureContracts } from "#src/features/changes/composition/decision-preview.js";
import { inspectFastifyRoutes } from "#src/features/changes/composition/fastify-routes.js";
import { observeMonorepoChange } from "#src/features/changes/composition/monorepo-change-observation.js";
import { planningCatalogFingerprint } from "#src/features/changes/composition/planning-catalog.js";
import type { ChangePlan, PlanRequest } from "#src/features/changes/domain/change-plan.types.js";
import { createChangePlanningOperations } from "#src/features/changes/infrastructure/workspace/change-planning-operations.js";
import { collectTestingInventory } from "#src/features/repository/typescript.js";
import { createServerSeedProject, getArchitectureSeedPlan } from "#src/features/seed/index.js";

const operations = {
  ...createChangePlanningOperations(),
  catalogFingerprint: planningCatalogFingerprint,
  getArchitectureSeedPlan, compareArchitectureContracts, inspectFastifyRoutes, createServerSeedProject, observeMonorepoChange, collectTestingInventory,
} as PlanningServices;

/** Compose synchronous repository observations with the browser-safe planner. */
export function planRepositoryChange<T extends PlanRequest>(input: { root?: string; change?: T } = {}): ChangePlan {
  return plan(input, operations);
}

/** Recompute current observations and validate a previously reviewed plan. */
export function validateRepositoryChangePlan(input: Parameters<typeof validate>[0] = {}): { apiVersion: string; valid: boolean; issues: { code: string; message: string; }[]; } {
  return validate(input, operations);
}

/** Save a valid plan to a new, safe JSON path outside its selected scope. */
export function saveRepositoryChangePlan(input: Parameters<typeof save>[0] = {}): { path: string; id: string; } {
  return save(input, operations);
}
