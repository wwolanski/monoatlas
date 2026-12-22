import path from "node:path";

import { hasAuthoredArchitecture } from "#src/features/architecture/index.js";
import type { RepositoryModelConfig } from "#src/features/architecture/index.js";
import { readRepositoryConfig } from "#src/features/configuration/node.js";
import type {
  InspectPathPort, InspectTargetPort, PackageDirectoriesPort, PackageDirectoryConfig,
  InspectionRequest, PathObservation, InspectionTargetObservation
} from "#src/features/inspection/application/ports/out/types/inspection-port.js";
import { normalizeRepositoryTarget, observeRepositoryPath, resolveRepositoryRoot } from "#src/features/repository/index.js";

export const observeInspectionPath: InspectPathPort = ({ root, target }: InspectionRequest): PathObservation => {
  if (typeof target !== "string" || target.trim() === "") {
    throw Object.assign(new TypeError("inspectRepositoryPath requires a non-empty target path."), { stage: "inspection", code: "INVALID_PATH" });
  }
  const repositoryRoot = resolveRepositoryRoot(root);
  const absoluteTarget = normalizeRepositoryTarget(repositoryRoot, path.resolve(root, target));
  const existence = observeRepositoryPath(repositoryRoot, absoluteTarget);
  return { repositoryRoot, absoluteTarget, existence,
    relativePath: path.relative(repositoryRoot, absoluteTarget).split(path.sep).join("/") || "." };
};

export const observeInspectionTarget: InspectTargetPort = (input: InspectionRequest): InspectionTargetObservation => {
  const observed = observeInspectionPath(input);
  const { repositoryRoot } = observed;
  const configPath = path.join(repositoryRoot, ".monoatlas/config.yaml");
  const configExistence = observeRepositoryPath(repositoryRoot, configPath);
  if (configExistence.exists && configExistence.kind !== "file") {
    throw new TypeError(`Configuration path "${configPath}" must be a regular file.`);
  }
  const { directory, parsed, authored, configurationMounts } = readRepositoryConfig(repositoryRoot);
  return { ...observed, directory, parsed: parsed as RepositoryModelConfig, configurationMounts,
    ...(hasAuthoredArchitecture(authored) ? { ownerConfigurationVersion: authored.architectureVersion } : {}) };
};

/**
 * Only directory observations can establish auto layout.
 */
export const observePackageRoleDirectories: PackageDirectoriesPort = (repositoryRoot: string, config: PackageDirectoryConfig) => {
  return Object.values(config.packages).flatMap((pkg) => {
    if (pkg.policy.layout !== "auto") return [];
    const root = config.workspaces[pkg.workspaceId].root;
    return Object.values(pkg.policy.layers).map((directory) => `${root}/${directory}`)
      .filter((directory) => observeRepositoryPath(repositoryRoot, path.resolve(repositoryRoot, directory)).kind === "directory");
  });
};
