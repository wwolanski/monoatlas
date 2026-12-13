import type { ArchitectureDecisionCatalog, ArchitectureStatePolicy, PolicyModelBoundary } from "#src/features/architecture/domain/model.js";

type StateApis = ArchitectureDecisionCatalog["stateApis"];
export interface StateDependency {
  name: string;
  package?: string | null;
  node?: PolicyModelBoundary | null;
  transparentReexport?: boolean;
  file?: string | null;
}

/** State API classification uses catalog descriptors supplied by the adapter. */
export function stateApiDefinitions(origin: StateDependency, apis: StateApis): StateApis[number][] {
  if (!origin.package) return [];
  const candidates = apis.filter((api) => origin.package === api.package || origin.package!.startsWith(`${api.package}/`));
  if (!candidates.length) return [];
  const longest = Math.max(...candidates.map((api) => api.package.length));
  const matches = candidates.filter((api) => api.package.length === longest);
  if (["*", "default"].includes(origin.name)) return matches;
  const named = matches.filter((api) => api.names?.includes(origin.name));
  return named.length ? named : matches.filter((api) => !api.names);
}

/** Headless workflow modules cannot consume the UI binding package, even
 * when a named import also has a more specific lifecycle classification. */
export function workflowBindingConflict(policy: ArchitectureStatePolicy, dependency: StateDependency, apis: StateApis): boolean {
  return policy.responsibility === "workflow" && apis.some((api) => api.kind === "binding" && !api.names &&
    (dependency.package === api.package || dependency.package?.startsWith(api.package + "/")));
}

export function stateEngineApiConflicts(policy: ArchitectureStatePolicy, api: StateApis[number]): boolean {
  return policy.responsibility === "binding"
    ? ["remote", "lifecycle", "definition"].includes(api.kind) || api.engine !== "react" && policy.engine !== "custom" && api.engine !== policy.engine
    : api.kind !== "definition" || policy.engine !== "custom" && api.engine !== policy.engine;
}

export function stateRuntimeConflicts(source: PolicyModelBoundary, dependencies: readonly StateDependency[], apis: StateApis): boolean {
  const same = (target?: PolicyModelBoundary | null) => target?.owner === source.owner && target.statePolicy?.module === source.statePolicy?.module;
  const resolved = dependencies.filter((origin) => !origin.transparentReexport);
  const local = resolved.filter(({ file, node }) => file || node);
  const forbidden = local.some(({ node }) => !node?.statePolicy || !same(node) ||
    !["store", "action", "runtime"].includes(node.statePolicy.responsibility));
  const packages = resolved.filter(({ package: name }) => name);
  if (packages.length) return forbidden || packages.some((origin) => {
    const definitions = stateApiDefinitions(origin, apis);
    return !definitions.length || definitions.some((api) => api.engine !== "react" || !["binding", "lifecycle"].includes(api.kind));
  });
  return forbidden || !local.some(({ node }) => same(node) && ["store", "action", "runtime"].includes(node?.statePolicy?.responsibility ?? ""));
}

export function globalStateDependencyConflicts(source: PolicyModelBoundary, target?: PolicyModelBoundary | null): boolean | null | undefined {
  return source?.statePolicy?.module === "global-state" && source.statePolicy.responsibility === "store" && target &&
    (target.owner !== "repository" || ["ui", "composition", "entrypoint", "infrastructure"].includes(target.role));
}
