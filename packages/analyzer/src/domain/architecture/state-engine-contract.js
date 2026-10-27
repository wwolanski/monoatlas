/** State API classification uses catalog descriptors supplied by the adapter. */
export function stateApiDefinitions(origin, apis) {
  if (!origin.package) return [];
  const candidates = apis.filter((api) => origin.package === api.package || origin.package.startsWith(`${api.package}/`));
  if (!candidates.length) return [];
  const longest = Math.max(...candidates.map((api) => api.package.length));
  const matches = candidates.filter((api) => api.package.length === longest);
  if (["*", "default"].includes(origin.name)) return matches;
  const named = matches.filter((api) => api.names?.includes(origin.name));
  return named.length ? named : matches.filter((api) => !api.names);
}

export function stateEngineApiConflicts(policy, api) {
  return policy.responsibility === "binding"
    ? ["remote", "lifecycle", "definition"].includes(api.kind) || api.engine !== "react" && policy.engine !== "custom" && api.engine !== policy.engine
    : api.kind !== "definition" || policy.engine !== "custom" && api.engine !== policy.engine;
}

export function stateRuntimeConflicts(source, dependencies, apis) {
  const same = (target) => target?.owner === source.owner && target.statePolicy?.module === source.statePolicy?.module;
  const resolved = dependencies.filter((origin) => !origin.transparentReexport);
  const local = resolved.filter(({ file, node }) => file || node);
  const forbidden = local.some(({ node }) => !node?.statePolicy || !same(node) ||
    !["store", "action", "runtime"].includes(node.statePolicy.responsibility));
  const packages = resolved.filter(({ package: name }) => name);
  if (packages.length) return forbidden || packages.some((origin) => {
    const definitions = stateApiDefinitions(origin, apis);
    return !definitions.length || definitions.some((api) => api.engine !== "react" || !["binding", "lifecycle"].includes(api.kind));
  });
  return forbidden || !local.some(({ node }) => same(node) && ["store", "action", "runtime"].includes(node.statePolicy?.responsibility));
}

export function globalStateDependencyConflicts(source, target) {
  return source?.statePolicy?.module === "global-state" && source.statePolicy.responsibility === "store" && target &&
    (target.owner !== "repository" || ["ui", "composition", "entrypoint", "infrastructure"].includes(target.role));
}
