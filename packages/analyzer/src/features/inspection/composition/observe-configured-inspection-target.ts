import { resolveRepositoryConfig } from "#src/features/configuration/index.js";
import type { InspectionTargetRequest, InspectionTargetObservation } from "#src/features/inspection/application/ports/out/types/inspection-port.js";
import { observeInspectionConfiguration, observeInspectionTarget } from "#src/features/inspection/infrastructure/adapters/out/path-inspection-adapter.js";
import { requiredInventoryPaths } from "#src/features/repository/selection.js";

/** Prepare configuration dependent selection inputs in composition, then inject them into path observation. */
export function observeConfiguredInspectionTarget(input: Omit<InspectionTargetRequest,
  "selectionOptions" | "requiredPaths" | "roleDirectoryPaths">): InspectionTargetObservation & { config: ReturnType<typeof resolveRepositoryConfig> } {
  const configuration = observeInspectionConfiguration({ root: input.root });
  const config = resolveRepositoryConfig(configuration.parsed, configuration.directory, {
    ownerConfigurationVersion: configuration.ownerConfigurationVersion,
  });
  const { root, model, ...parsed } = config;
  const ignores = Array.isArray(config.tooling.ignores)
    ? config.tooling.ignores.filter((pattern): pattern is string => typeof pattern === "string") : [];
  const inventoryConfig = { ...parsed, root, model, tooling: { ...config.tooling, ignores } } as Parameters<typeof requiredInventoryPaths>[1];
  const roleDirectoryPaths = Object.values(config.packages).flatMap((pkg) => pkg.policy.layout === "auto"
    ? Object.values(pkg.policy.layers).map((layer) => `${config.workspaces[pkg.workspaceId].root}/${layer}`) : []);
  const target = observeInspectionTarget({
    ...input,
    selectionOptions: { respectGitignore: config.tooling.respectGitignore, ignores },
    requiredPaths: requiredInventoryPaths(configuration.directory, inventoryConfig),
    roleDirectoryPaths,
  });
  return { ...configuration, ...target, parsed, config };
}
