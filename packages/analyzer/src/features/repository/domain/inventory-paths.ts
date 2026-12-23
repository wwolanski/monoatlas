import type { RepositoryModel } from "#src/features/architecture/index.js";
import { featurePublicEntryPaths, packageFeatureEntries, repositorySystemInputPaths } from "#src/features/architecture/index.js";
import type { InventoryPathConfig, InventoryPathDependencies } from "#src/features/repository/domain/inventory-paths.types.js";

const lockfileNames = ["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock"];

function declaredInputs(deps: InventoryPathDependencies, model: RepositoryModel): string[] {
  return [
    ...repositorySystemInputPaths(model.system),
    ...Object.values(model.workspaces).flatMap((workspace) => [
      ...(workspace.manifest ? [workspace.manifest] : []),
      ...(workspace.toolingEntries ?? []).map((entry) => deps.join(workspace.root, entry)),
    ]),
    ...model.packages.flatMap((pkg) => [
      ...pkg.policy.sourceEntrypoints,
      ...Object.values(pkg.contract?.entries ?? {}).map(({ source }) => source),
      ...Object.keys(pkg.policy.features ?? {}).flatMap((feature) => packageFeatureEntries(pkg.policy, feature)),
    ].map((entry) => deps.join(pkg.root, entry))),
    ...model.applications.flatMap((app) => {
      if (app.support !== "architecture") return [];
      const entries = app.architecture?.profile === "module-layered" ? [app.architecture.entries.public] :
        deps.getRuleControl({ ...(model.tooling.rules as Record<string, unknown>), ...app.rules }, "BOUNDARY-007").options.entrypoints as string[] | undefined;
      return app.units.flatMap((unit) => featurePublicEntryPaths(unit.path, entries));
    }),
  ];
}

/** Exact inputs are required even when automatic discovery excludes their parents. */
export function requiredInventoryPathsWith(deps: InventoryPathDependencies, _root: string, config: InventoryPathConfig | null): string[] {
  const required = new Set(["package.json", deps.configFile, `${deps.configDirectory}/index.js`, `${deps.configDirectory}/package.json`]);
  if (config?.model) for (const filename of declaredInputs(deps, config.model)) required.add(filename);
  for (const workspace of Object.values(config?.workspaces ?? {})) {
    if (workspace.manifest !== null) required.add(workspace.manifest);
    for (const filename of lockfileNames) required.add(`${workspace.root}/${filename}`);
  }
  for (const filename of lockfileNames) required.add(filename);
  const tooling = config?.tooling;
  if (typeof tooling?.tools?.knip?.config === "string") required.add(tooling.tools.knip.config);
  const projects = [...(tooling?.typescript?.projects ?? []), tooling?.typescript?.lintProject,
    ...(tooling?.tools?.typecheck?.projects ?? []), tooling?.tools?.typecheck?.project];
  for (const project of projects) if (typeof project === "string" && project.length > 0 && !/[*!?[]/.test(project)) required.add(project);
  return [...required];
}
