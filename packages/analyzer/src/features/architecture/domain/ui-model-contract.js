/** File conventions identify presentation helpers without classifying components as models. */
export const isPresentationModel = (node) => ["model", "mapper", "formatter"].includes(node?.uiRole);

export function classifyUiModelFile(node, path, kind) {
  if (!node || node.role !== "ui" || node.statePolicy || kind !== "file") return node;
  const name = path.split("/").at(-1);
  const match = /(?:^|\.)(model|mapper|formatter)\.(?:[cm]?[jt]s|[jt]sx)$/.exec(name);
  const role = match?.[1] ?? (/^view-model\.(?:[cm]?[jt]s|[jt]sx)$/.test(name) ? "model" : null);
  return role ? { ...node, uiRole: role } : node;
}

/** Runtime dependencies are independent of type direction; layer policies still apply. */
export function modelRuntimeDependencyForbidden(source, target) {
  if (!isPresentationModel(source) || !target) return false;
  return Boolean(target.statePolicy || target.module === "transport" ||
    ["components", "hooks"].includes(target.uiRole) ||
    ["application", "infrastructure", "composition"].includes(target.role));
}

/** Formatters consume mapper results; mapper-to-formatter composition stays valid. */
export function formatterMapperDependencyForbidden(source, target) {
  return isPresentationModel(source) && source.uiRole === "formatter" && target?.uiRole === "mapper";
}

/** Combined import projection used by callers that describe the whole former boundary. */
export function modelDependencyForbidden(source, target) {
  return modelRuntimeDependencyForbidden(source, target) || formatterMapperDependencyForbidden(source, target);
}

export function modelPlacementTarget(reference, parameters, node) {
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
