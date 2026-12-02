import type { RepositoryModelConfig } from "@repoatlas/analyzer/architecture";

/** Update declared repository paths. Public import names and HTTP route paths are independent of workspace location. */
export function relocateWorkspace(config: RepositoryModelConfig, workspaceId: string, root: string): RepositoryModelConfig {
  const previous = config.workspaces[workspaceId];
  if (previous.root === root) return config;
  const nested = Object.values(config.workspaces).filter((entry) => entry.root !== previous.root && (previous.root === "." || entry.root.startsWith(previous.root + "/")));
  const relocate = (path: string): string => {
    if (path === previous.root) return root;
    if (nested.some((entry) => path === entry.root || path.startsWith(entry.root + "/"))) return path;
    if (previous.root !== "." && !path.startsWith(previous.root + "/")) return path;
    const relative = previous.root === "." ? path : path.slice(previous.root.length + 1);
    return root === "." ? relative : root + "/" + relative;
  };
  // Tooling also contains command names, aliases and review notes. Only path fields move.
  const pathKeys = new Set(["source", "features", "packages", "tests", "tsconfig", "manifest", "defaultProjectFiles", "projects", "lintProject", "roots", "config", "directory", "project", "path"]);
  const mapTooling = (value: unknown, key = ""): unknown => {
    if (typeof value === "string" && pathKeys.has(key) && !(key === "project" && value === "auto")) return relocate(value);
    if (Array.isArray(value)) return value.map((entry: unknown) => mapTooling(entry, key));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([field, item]) => [field, mapTooling(item, field)]));
    return value;
  };
  const system = config.system;
  return { ...config,
    workspaces: { ...config.workspaces, [workspaceId]: { root, manifest: previous.manifest === null ? null : root === "." ? "package.json" : root + "/package.json" } },
    tooling: { ...config.tooling, ...Object.fromEntries(["paths", "typescript", "testing", "tools", "reviewedDynamicLoads"].filter((key) => key in config.tooling).map((key) => [key, mapTooling(config.tooling[key])])) },
    ...(system ? { system: { ...system,
      contracts: Object.fromEntries(Object.entries(system.contracts).map(([id, contract]) => [id, { ...contract,
        schemas: Object.fromEntries(Object.entries(contract.schemas).map(([key, schema]) => [key, { ...schema, source: relocate(schema.source) }])) }])),
      operations: Object.fromEntries(Object.entries(system.operations).map(([id, operation]) => [id, { ...operation, source: relocate(operation.source) }])),
      artifacts: Object.fromEntries(Object.entries(system.artifacts).map(([id, artifact]) => [id, { ...artifact, path: relocate(artifact.path), sources: artifact.sources.map(relocate) }])),
    } } : {}),
  };
}
