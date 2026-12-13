import { isArray } from "#src/features/architecture/domain/array-validation.js";
import type { PolicyEffectPermission } from "#src/features/architecture/domain/model.types.js";
const PERMISSIONS = ["allowed", "forbidden", "conditional", "mixed", "out-of-scope", "unknown", "unsupported"];

/**
 * Conjoin independently evaluated constraints for ONE inspected location.
 * Recognition and selecting that location belong to the caller. A permit is
 * never an exception to another effect; runtime exceptions are conditions of
 * the owning effect. Parent aggregation is represented by mixed, not allowed.
 */
export function combinePolicyEffectConstraints(
  constraints: readonly { instanceId: string; permission: PolicyEffectPermission; combination: "all-constraints" }[],
): { permission: PolicyEffectPermission; constraints: { instanceId: string; permission: PolicyEffectPermission; }[]; } {
  if (!isArray(constraints)) throw new TypeError("Policy effect constraints must be an array");
  const ids = new Set();
  for (const constraint of constraints) {
    if (!constraint || typeof constraint.instanceId !== "string" || !constraint.instanceId || ids.has(constraint.instanceId)) {
      throw new TypeError("Policy effect constraints require distinct instance identities");
    }
    ids.add(constraint.instanceId);
    if (constraint.combination !== "all-constraints") {
      throw new TypeError("Overlapping policy effects require explicit all-constraints conflict resolution");
    }
    if (!PERMISSIONS.includes(constraint.permission)) throw new TypeError("Unknown policy effect permission");
  }
  const relevant = constraints.filter(({ permission }) => permission !== "out-of-scope");
  const states = new Set(relevant.map(({ permission }) => permission));
  let permission: PolicyEffectPermission;
  if (!constraints.length) permission = "unknown";
  else if (!relevant.length) permission = "out-of-scope";
  else if (states.has("forbidden")) permission = "forbidden";
  else if (states.size === 1 && states.has("unsupported")) permission = "unsupported";
  else if (states.has("unknown") || states.has("unsupported")) permission = "unknown";
  else if (states.has("mixed")) permission = "mixed";
  else if (states.has("conditional")) permission = "conditional";
  else permission = "allowed";
  return {
    permission,
    constraints: [...constraints].sort((a, b) => a.instanceId.localeCompare(b.instanceId))
      .map(({ instanceId, permission }) => ({ instanceId, permission })),
  };
}
