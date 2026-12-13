import type { PolicyModelBoundary, PolicyEffectInstance } from "#src/features/architecture/domain/model.types.js";
type ModelEndpoint = Partial<Pick<PolicyModelBoundary, "role" | "uiRole" | "module" | "statePolicy">>;

/** File conventions identify presentation helpers without classifying components as models. */
export const isPresentationModel = (node?: ModelEndpoint | null): boolean => ["model", "mapper", "formatter"].includes(node?.uiRole ?? "");

export function classifyUiModelFile<T extends PolicyModelBoundary>(node: T, path: string, kind: string): T {
  if (!node || node.role !== "ui" || node.statePolicy || kind !== "file") return node;
  const name = path.split("/").at(-1)!;
  const match = /(?:^|\.)(model|mapper|formatter)\.(?:[cm]?[jt]s|[jt]sx)$/.exec(name);
  const role = match?.[1] ?? (/^view-model\.(?:[cm]?[jt]s|[jt]sx)$/.test(name) ? "model" : null);
  return role ? { ...node, uiRole: role } : node;
}

/** Runtime dependencies are independent of type direction; layer policies still apply. */
export function modelRuntimeDependencyForbidden(source: ModelEndpoint, target?: ModelEndpoint | null): boolean {
  if (!isPresentationModel(source) || !target) return false;
  return Boolean(target.statePolicy || target.module === "transport" ||
    ["components", "hooks"].includes(target.uiRole ?? "") ||
    ["application", "infrastructure", "composition"].includes(target.role ?? ""));
}

/** Formatters consume mapper results; mapper-to-formatter composition stays valid. */
export function formatterMapperDependencyForbidden(source: ModelEndpoint, target?: ModelEndpoint | null): boolean {
  return isPresentationModel(source) && source.uiRole === "formatter" && target?.uiRole === "mapper";
}

/** Combined import projection used by callers that describe the whole former boundary. */
export function modelDependencyForbidden(source: ModelEndpoint, target?: ModelEndpoint | null): boolean {
  return modelRuntimeDependencyForbidden(source, target) || formatterMapperDependencyForbidden(source, target);
}

export function modelPlacementTarget(
  reference: { nodes: readonly PolicyModelBoundary[] }, parameters: PolicyEffectInstance["parameters"],
  node: PolicyModelBoundary,
): string | null {
  const model = parameters.placement === "directory"
    ? reference.nodes.find((entry) => entry.nodeId === "feature.ui-model")
    : reference.nodes.find((entry) => entry.owner === node.owner && entry.uiRole === "components");
  if (!model) return null;
  const choice = node.uiRole === "mapper" ? parameters.mappers : node.uiRole === "formatter" ? parameters.formatters : null;
  if (parameters.placement === "directory" && choice === "directory") {
    return `${model.path}/${node.uiRole === "mapper" ? "mappers" : "formatters"}`;
  }
  return model.path;
}
