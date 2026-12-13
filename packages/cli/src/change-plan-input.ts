import { isRecord } from "#cli/presentation/json-view.js";

import type { planRepositoryChange } from "@monoatlas/analyzer/workspace";


/** Only narrow the plan envelope here. The analyzer checks fingerprints, scope and operations. */
export function isChangePlan(value: unknown): value is ReturnType<typeof planRepositoryChange> {
  if (!isRecord(value) || typeof value.apiVersion !== "string" || typeof value.root !== "string" ||
      !isRecord(value.change) || typeof value.change.kind !== "string" || !isRecord(value.targetContract) ||
      typeof value.executable !== "boolean" || !Array.isArray(value.boundaries) || !isRecord(value.moduleBoundaries) ||
      typeof value.id !== "string" || typeof value.status !== "string" ||
      !isRecord(value.scope) || typeof value.scope.kind !== "string" || !Array.isArray(value.tasks) ||
      !Array.isArray(value.operations) || !isRecord(value.choices) || !Array.isArray(value.choices.effective) ||
      !isRecord(value.policies) || !Array.isArray(value.policies.controls) || !isRecord(value.impact) ||
      !Array.isArray(value.impact.publicEntrypoints) || !Array.isArray(value.impact.imports) ||
      !Array.isArray(value.blockers) || !isRecord(value.fingerprints) || !Array.isArray(value.preconditions) ||
      !Array.isArray(value.limitations)) return false;
  return value.tasks.every((task: unknown) => isRecord(task) && typeof task.code === "string" && typeof task.message === "string") &&
    value.operations.every((operation: unknown) => isRecord(operation) && typeof operation.kind === "string" &&
      typeof operation.automatic === "boolean" && isRecord(operation.reason) && typeof operation.reason.code === "string");
}
