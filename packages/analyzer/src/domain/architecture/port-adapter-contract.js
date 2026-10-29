const RULES = Object.freeze({
  "port-application-dependencies": "BOUNDARY-040",
  "technical-application-dependencies": "BOUNDARY-041",
  "adapter-privacy": "BOUNDARY-042",
  "adapter-port-declaration": "API-006",
});

const within = (candidate, boundary) => typeof candidate === "string" && Boolean(boundary) &&
  (candidate === boundary.path || candidate.startsWith(`${boundary.path}/`));

function result(permission, reason, ruleId = null) {
  return { permission, presence: "out-of-scope", conditions: [], reason, ...(ruleId ? { ruleId } : {}) };
}

function boundary(reference, owner, nodeId) {
  return reference.nodes.find((entry) => entry.owner === owner && entry.nodeId === nodeId);
}

function applicationTarget(reference, owner, targetPath) {
  const application = boundary(reference, owner, "feature.application");
  return application && within(targetPath, application) ? application : null;
}

function active(effect, reference, node) {
  if (!effect || !RULES[effect.definitionId]) return result("unknown", "The ports-and-adapters requirement is unavailable.");
  if (effect.applicability === "out-of-scope") return result("out-of-scope", "The ports-and-adapters requirement is not active for this feature.");
  if (effect.applicability === "unknown") return result("unknown", "The ports-and-adapters selection could not be resolved.");
  if (effect.applicability !== "applicable") return result("unknown", "The ports-and-adapters requirement has no resolved activation status.");
  if (reference?.profile !== "feature-layered" || reference.version !== 2 || !Array.isArray(reference.nodes)) {
    return result("unknown", "A resolved feature-layered architecture reference is required.");
  }
  if (!node || typeof node.owner !== "string" || node.owner !== effect.owner) {
    return result("out-of-scope", "This requirement applies only to the owning feature.");
  }
  return null;
}

function resolvedTarget(facts) {
  if (!Object.hasOwn(facts, "targetPath")) return result("conditional", "A statically resolved local dependency target is required to evaluate this boundary.");
  if (typeof facts.targetPath !== "string" || !facts.targetPath.trim()) return result("unknown", "The local dependency target could not be resolved to a repository path.");
  return null;
}

function evaluatePortApplication(effect, { reference, node, path, facts }) {
  if (node.role !== "application") return result("out-of-scope", "This requirement applies to dependencies from the owning feature's application ports.");
  const ports = boundary(reference, effect.owner, "feature.ports-dir");
  const application = boundary(reference, effect.owner, "feature.application");
  if (!ports || !application || !within(path, ports)) return result("out-of-scope", "The source is outside the owning feature's declared application ports.");
  const unresolved = resolvedTarget(facts);
  if (unresolved) return unresolved;
  if (within(facts.targetPath, ports)) return result("allowed", "Ports may depend on their own port contracts.");
  if (!within(facts.targetPath, application)) return result("out-of-scope", "This dependency does not target the owning feature's application.");
  return result("forbidden", "Keep application implementation behind the port: move the shared contract into application/ports and update the import.", RULES[effect.definitionId]);
}

const excludedTechnicalModules = new Set(["adapters", "cache", "server-cache", "transport"]);
const excludedTechnicalResponsibilities = new Set(["adapter", "outbound-adapter", "cache", "transport"]);

function isTechnicalApiOrStorage(reference, node, path) {
  if (node.nodeId === "feature.adapters-dir" || excludedTechnicalModules.has(node.module) ||
    excludedTechnicalResponsibilities.has(node.responsibility)) return false;
  const api = ["feature.api-dir", "feature.backend-integration.infrastructure.api"]
    .map((nodeId) => boundary(reference, node.owner, nodeId)).find(Boolean);
  const storage = boundary(reference, node.owner, "feature.storage-dir");
  return within(path, api) || within(path, storage) ||
    node.nodeId === "feature.api-dir" || node.nodeId === "feature.backend-integration.infrastructure.api" ||
    node.nodeId === "feature.storage-dir" || node.nodeId === "feature.storage-file";
}

function evaluateTechnicalApplication(effect, { reference, node, path, facts }) {
  if (node.role !== "infrastructure" || !isTechnicalApiOrStorage(reference, node, path)) {
    return result("out-of-scope", "This requirement applies to technical api and storage responsibilities, excluding separately classified adapters, cache and transport.");
  }
  const application = applicationTarget(reference, effect.owner, facts.targetPath);
  if (!application) {
    const unresolved = resolvedTarget(facts);
    return unresolved ?? result("out-of-scope", "This dependency does not target the owning feature's application.");
  }
  return result("forbidden", "Keep api and storage integration code independent of application; expose a port in application and implement it in the adapter boundary.", RULES[effect.definitionId]);
}

function evaluateAdapterPrivacy(effect, { reference, node, facts }) {
  const adapters = boundary(reference, effect.owner, "feature.adapters-dir");
  if (!adapters) return result("out-of-scope", "The owning feature has no resolved adapters boundary.");
  const unresolved = resolvedTarget(facts);
  if (unresolved) return unresolved;
  if (!within(facts.targetPath, adapters)) return result("out-of-scope", "This dependency does not target the owning feature's adapters.");
  if (facts.sourceIsTest === true || node.role === "composition" || node.nodeId === "feature.composition" ||
    node.nodeId === "feature.adapters-dir" || within(node.path, adapters)) {
    return result("allowed", "Adapter implementations are available to their own adapter code, composition and classified tests.");
  }
  return result("forbidden", "Keep concrete adapters private; use the application port from this role and construct the adapter in composition.", RULES[effect.definitionId]);
}

function evaluateAdapterPortDeclaration(effect, { reference, node, path, facts }) {
  if (node.role !== "infrastructure") return result("out-of-scope", "This declaration requirement applies to exported adapter points in infrastructure.");
  const adapters = boundary(reference, effect.owner, "feature.adapters-dir");
  if (!adapters || !within(path, adapters)) return result("out-of-scope", "This path is outside the owning feature's adapters boundary.");
  const point = facts.adapterPoint;
  if (!point || typeof point !== "object") return result("unknown", "No supported exported adapter point was resolved for this source location.");
  if (point.status === "declared" && Array.isArray(point.ports) && point.ports.some((port) => typeof port === "string" && port.trim())) {
    return result("allowed", "The exported adapter point declares at least one resolved port.");
  }
  if (point.status === "missing") return result("forbidden", "Declare at least one own application port on this exported adapter point using a supported type or JSDoc annotation.", RULES[effect.definitionId]);
  if (point.status === "invalid") return result("forbidden", point.reason || "The adapter declaration must identify at least one port owned by this feature.", RULES[effect.definitionId]);
  return result("unknown", point.reason || "The adapter declaration could not be resolved in a supported form.");
}

/** Evaluate one ports-and-adapters obligation from resolved architecture and checker facts. */
export function evaluatePortAdapterEffect(effect, {
  reference,
  node,
  path = node?.path,
  facts = {},
} = {}) {
  const unavailable = active(effect, reference, node);
  if (unavailable) return unavailable;
  if (!facts || typeof facts !== "object" || Array.isArray(facts)) return result("unknown", "Resolved checker facts are required.");
  switch (effect.definitionId) {
    case "port-application-dependencies":
      return evaluatePortApplication(effect, { reference, node, path, facts });
    case "technical-application-dependencies":
      return evaluateTechnicalApplication(effect, { reference, node, path, facts });
    case "adapter-privacy":
      return evaluateAdapterPrivacy(effect, { reference, node, facts });
    case "adapter-port-declaration":
      return evaluateAdapterPortDeclaration(effect, { reference, node, path, facts });
    default:
      return result("unknown", "The ports-and-adapters requirement is unavailable.");
  }
}

export function hasPortAdapterPolicyEvaluator(definitionId) {
  return Object.hasOwn(RULES, definitionId);
}

export function getPortAdapterPolicyProjection(definitionId) {
  return hasPortAdapterPolicyEvaluator(definitionId)
    ? { support: "spatial",
      reason: definitionId === "adapter-port-declaration"
        ? "The declaration checker is limited to exported adapter points inside the owning adapters boundary; declaration facts remain separate from import projection."
        : "The shared evaluator resolves owner-scoped ports, technical responsibilities and adapter boundaries; dependency recognition and executor evidence remain separate." }
    : { support: "unsupported", reason: "This policy effect has no ports-and-adapters evaluator." };
}
