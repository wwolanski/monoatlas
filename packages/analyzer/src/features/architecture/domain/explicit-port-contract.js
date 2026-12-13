const condition = (id, description) => ({ id, description });
const result = (permission, reason, conditions = []) => ({
  permission,
  presence: "out-of-scope",
  conditions,
  reason,
});

const within = (path, boundary) => typeof path === "string" && Boolean(boundary) &&
  (path === boundary.path || path.startsWith(`${boundary.path}/`));

/** Evaluate whether a resolved adapter dependency targets its feature's port boundary.
 * @param {object} effect
 * @param {{ reference?: object, node?: object, path?: string, facts?: object }} [options]
 */
export function evaluateExplicitPortDependencyEffect(effect, {
  reference,
  node,
  path = node?.path,
  facts = {},
} = {}) {
  if (!effect || effect.definitionId !== "explicit-port-dependencies") {
    return result("unknown", "The explicit-port dependency contract is unavailable.");
  }
  if (effect.applicability === "out-of-scope") {
    return result("out-of-scope", "Explicit ports are not active for this feature.");
  }
  if (effect.applicability === "unknown") {
    return result("unknown", "The explicit-port selection could not be resolved.");
  }
  if (!["feature-layered", "package"].includes(reference?.profile) || reference.version !== 2) {
    return result("out-of-scope", "This boundary applies only to the resolved feature-layered profile.");
  }
  if (!node || !reference.nodes) {
    return result("unknown", "A resolved feature responsibility is required to assess this dependency.");
  }
  if (node.owner !== effect.owner || node.role !== "infrastructure") {
    return result("out-of-scope", "This requirement applies to dependencies from the owning feature infrastructure.");
  }

  const infrastructure = reference.nodes.find((entry) => entry.owner === effect.owner && entry.nodeId === "feature.infrastructure");
  const application = reference.nodes.find((entry) => entry.owner === effect.owner && entry.nodeId === "feature.application");
  if (!infrastructure || !application || !within(path, infrastructure)) {
    return result("out-of-scope", "This path is outside the owning feature infrastructure boundary.");
  }
  if (!Object.hasOwn(facts, "targetPath")) {
    return result("conditional", "The application dependency target must be resolved to assess the explicit-port boundary.", [
      condition("resolved-local-dependency", "Applies to statically resolved local module dependencies, including type imports, re-exports, literal dynamic imports and require."),
    ]);
  }
  if (typeof facts.targetPath !== "string" || !facts.targetPath.trim()) {
    return result("unknown", "The local dependency target could not be resolved to a repository path.", [
      condition("resolved-local-dependency", "Unresolved local targets remain unknown; the checker does not infer destinations from arbitrary wrappers."),
    ]);
  }

  if (!within(facts.targetPath, application)) {
    return result("out-of-scope", "This dependency does not target the owning feature application.");
  }
  const portBoundaries = reference.nodes.filter((entry) => entry.owner === effect.owner &&
    ["feature.ports-in-dir", "feature.ports-out-dir"].includes(entry.nodeId));
  if (!portBoundaries.length) {
    portBoundaries.push(reference.nodes.find((entry) => entry.owner === effect.owner && entry.nodeId === "feature.ports-dir"));
  }
  const conditions = [
    condition("declared-feature-port-boundary", "The allowed target is resolved from the owning feature's declared application/ports boundary; path renames follow the shared architecture reference."),
    condition("adapter-contract-implementation", "This dependency check does not prove that an adapter implements the contract or that composition wires it at runtime."),
  ];
  if (portBoundaries.some((boundary) => within(facts.targetPath, boundary))) {
    return result("allowed", "The adapter dependency targets the owning feature's declared application ports.", conditions);
  }
  return result("forbidden", "Move the application-owned contract into the declared application/ports boundary and make the adapter depend on that contract; wire the adapter from composition.", conditions);
}

export function hasExplicitPortPolicyEvaluator(definitionId) {
  return definitionId === "explicit-port-dependencies";
}

export function getExplicitPortPolicyProjection(definitionId) {
  return hasExplicitPortPolicyEvaluator(definitionId)
    ? { support: "spatial", reason: "The shared evaluator resolves the owning feature's declared ports path; import recognition and runtime implementation remain separate." }
    : { support: "unsupported", reason: "This policy effect has no explicit-port boundary evaluator." };
}
