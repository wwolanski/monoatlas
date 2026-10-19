import type { ArchitectureDecisionRecord, ArchitectureFlow, ArchitecturePolicyBinding, ArchitectureReferenceNode } from "@repoatlas/analyzer/architecture";

interface NodeInspection {
  rules: string[];
  reviews: { id: string; label: string; description: string }[];
  decisions: ArchitectureDecisionRecord[];
  flows: ArchitectureFlow[];
}

/** Keep a node's context local; only a feature root summarizes the whole feature. */
export function getNodeInspection(node: ArchitectureReferenceNode, decisions: readonly ArchitectureDecisionRecord[], policies: readonly ArchitecturePolicyBinding[], flows: readonly ArchitectureFlow[]): NodeInspection {
  const owner = node.module ?? node.role;
  const wholeFeature = node.role === "feature";
  const relevantPolicies = policies.filter((policy) => wholeFeature || node.policyIds?.includes(policy.id) || policy.modules.includes(owner));
  return {
    rules: [...new Set([...node.rules, ...relevantPolicies.flatMap((policy) => policy.checks.filter((check) => check.kind !== "review").flatMap((check) => check.rules))])],
    reviews: relevantPolicies.flatMap((policy) => policy.checks.filter((check) => check.kind === "review").map((check, index) => ({ id: `${policy.id}-${index}`, label: policy.label, description: check.description }))),
    decisions: decisions.filter((decision) => decision.active && (wholeFeature || decision.module === owner || decision.affectedModules.includes(owner))),
    flows: flows.filter((flow) => wholeFeature || [flow.from, flow.via, flow.to].includes(owner)),
  };
}
