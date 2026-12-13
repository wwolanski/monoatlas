import type {
  PolicyEffectEvaluation, PolicyEffectInstance, PolicyModelBoundary, PolicyEffectProjectionSupport,
} from "#src/features/architecture/domain/model.types.js";
const backendEffectIds = new Set([
  "backend-adapter-privacy", "backend-ui-adapter-privacy", "backend-public-api-privacy",
  "remote-cache-privacy", "remote-cache-ui-privacy", "remote-cache-public-api-privacy",
]);
const featureRoles = new Set(["application", "infrastructure", "ui", "public-api"]);
const isCacheEffect = (definitionId: string) => definitionId.startsWith("remote-cache-");
const isPublicEntry = (node: PolicyModelBoundary) => node.nodeId === "feature.public-entry" || node.role === "public-api";
const within = (path: string | undefined, boundary?: PolicyModelBoundary) => Boolean(boundary && (path === boundary.path || path?.startsWith(`${boundary.path}/`)));

const condition = (id: string, description: string) => ({ id, description });
const result = (permission: PolicyEffectEvaluation["permission"], reason: string, conditions: PolicyEffectEvaluation["conditions"] = []): PolicyEffectEvaluation => ({
  permission,
  presence: "out-of-scope",
  conditions,
  reason,
});

export const isBackendPolicyEffect = (definitionId: string): boolean => backendEffectIds.has(definitionId);

export function getBackendPolicyEffectProjection(definitionId: string): PolicyEffectProjectionSupport {
  return isBackendPolicyEffect(definitionId)
    ? { support: "spatial", reason: "The resolved feature boundary is projected by role; import recognition and behavior tests remain separate." }
    : { support: "unsupported", reason: "This policy effect has no shared spatial evaluator." };
}

/** Project the owner and role reached by shared application, import and UI effects. */
export function evaluateBackendPolicyEffect(
  effect: Pick<PolicyEffectInstance, "definitionId" | "owner" | "applicability">,
  { reference, node, path = node?.path }: { reference?: { nodes: readonly PolicyModelBoundary[] }; node?: PolicyModelBoundary | null; path?: string } = {},
): PolicyEffectEvaluation {
  if (!effect || !isBackendPolicyEffect(effect.definitionId)) return result("unknown", "The effective backend policy contract is unavailable.");
  if (effect.applicability === "out-of-scope") return result("out-of-scope", "The backend capability is inactive for this feature.");
  if (effect.applicability === "unknown") return result("unknown", "The backend capability selection is unresolved.");
  if (!node || !reference?.nodes) return result("unknown", "A resolved feature boundary is required.");
  if (node.owner !== effect.owner) return result("out-of-scope", "This place belongs to another feature.");
  const ownerNodes = reference.nodes.filter((entry) => entry.owner === effect.owner);
  if (!ownerNodes.some((entry) => within(path, entry))) return result("out-of-scope", "This place is outside the owning feature.");
  if (!featureRoles.has(node.role)) return result("out-of-scope", "Backend privacy applies to its declared application, UI or public-entry responsibility.");
  const expectedRole = effect.definitionId.includes("public-api") ? "public-api"
    : effect.definitionId.includes("ui-") ? "ui" : "application";
  if (expectedRole === "public-api" ? !isPublicEntry(node) : node.role !== expectedRole) {
    return result("out-of-scope", "This backend policy applies only to its declared source responsibility.");
  }

  const policyCondition = condition("private-backend-adapter", "Infrastructure owns concrete backend and cache adapters; application and UI code use declared contracts.");
  const behaviorCondition = isCacheEffect(effect.definitionId)
    ? condition("cache-behavior-review", "Freshness, cache keys, invalidation and delivery require behavior tests or review.")
    : condition("adapter-contract-review", "Static placement and import checks do not prove that the adapter implements the intended application contract.");
  return result("conditional", node.role === "infrastructure"
    ? "Keep concrete backend integration within this feature's private infrastructure boundary."
    : "Use application or domain contracts instead of importing private infrastructure directly.", [policyCondition, behaviorCondition]);
}
