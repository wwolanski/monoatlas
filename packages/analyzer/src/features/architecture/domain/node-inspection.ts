import type { ArchitectureNodeInspection, ArchitecturePathResolution, ArchitectureReferenceNode, ArchitecturePolicyBinding, ArchitectureDecisionRecord, ArchitectureFlow, ArchitecturePresetRecord, DecisionReferenceArchitecture } from "#src/features/architecture/domain/model.js";
import { classifyUiModelFile as classify } from "#src/features/architecture/domain/ui-model-contract.js";


const classifyUiModelFile: (
  node: ArchitectureReferenceNode, path: string, kind: "file" | "directory" | "unknown",
) => ArchitectureReferenceNode = classify;

/**
 * Return the policy and decision context that applies to one declared node.
 * Policy bindings describe declared relationships; they do not claim that a
 * check has run or passed.
 */
export function getNodeInspection(
  node: Pick<ArchitectureReferenceNode, "module" | "role" | "owner" | "policyIds" | "rules">,
  decisions: readonly ArchitectureDecisionRecord[] = [],
  policies: readonly ArchitecturePolicyBinding[] = [],
  flows: readonly ArchitectureFlow[] = [],
  presets: readonly ArchitecturePresetRecord[] = [],
): ArchitectureNodeInspection {
  const owner = node.module ?? node.role;
  const wholeFeature = node.role === "feature";
  const relevantPolicies = uniqueById(policies.filter((policy) =>
    wholeFeature ? policy.targetOwners?.includes(node.owner) ?? true : node.policyIds?.includes(policy.id)));
  const relevantDecisions = uniqueById(decisions.filter((decision) =>
    decision.active && (wholeFeature || decision.module === owner || decision.affectedModules.includes(owner))));
  const relevantFlows = uniqueById(flows.filter((flow) =>
    wholeFeature || [flow.from, flow.via, flow.to].includes(owner)));

  return {
    rules: [...new Set(node.rules)],
    reviews: uniqueById(relevantPolicies.flatMap((policy) => policy.checks
      .filter((check) => check.kind === "review")
      .map((check, index) => ({ id: `${policy.id}-${index}`, label: policy.label, description: check.description })))),
    decisions: relevantDecisions,
    presets: presets.filter((preset) => wholeFeature || preset.module === owner),
    flows: relevantFlows,
    policies: relevantPolicies,
  };
}

function uniqueById<T extends { id: string }>(values: readonly T[]) {
  const seen = new Set<string>();
  return values.filter((value) => {
    if (seen.has(value.id)) return false;
    seen.add(value.id);
    return true;
  });
}

/**
 * Resolve a normalized repository-relative path against a v2 architecture
 * reference without consulting the filesystem.
 */
export function resolveArchitecturePath(reference: DecisionReferenceArchitecture, path: string, kind: "file" | "directory" | "unknown" = "unknown"): ArchitecturePathResolution {
  if (reference?.profile !== "feature-layered" || reference.version !== 2 ||
      typeof path !== "string" || !path || path.startsWith("/") || path.includes("\\") ||
      path.split("/").some((part) => !part || part === "." || part === "..") ||
      !["file", "directory", "unknown"].includes(kind)) {
    return { kind: "unrecognized", node: null };
  }

  const byPath = new Map(reference.nodes.map((node) => [node.path, node]));
  const declared = byPath.get(path);
  if (declared) return { kind: "declared", node: classifyUiModelFile(declared, path, kind) };

  const parts = path.split("/");
  for (let length = parts.length - 1; length > 0; length -= 1) {
    const ancestor = byPath.get(parts.slice(0, length).join("/"));
    if (!ancestor) continue;
    if (ancestor.kind === "file") return { kind: "unrecognized", node: null };

    const directChild = length === parts.length - 1;
    if (directChild && kind === "file" && ancestor.allowFiles === false) {
      return { kind: "unrecognized", node: null };
    }
    if (!ancestor.open) {
      const allowedDirectFile = directChild && kind === "file" && ancestor.allowFiles === true;
      return allowedDirectFile
        ? { kind: "within-boundary", node: classifyUiModelFile(ancestor, path, kind) }
        : { kind: "unrecognized", node: null };
    }
    return { kind: "within-boundary", node: classifyUiModelFile(ancestor, path, kind) };
  }

  return { kind: "unrecognized", node: null };
}
