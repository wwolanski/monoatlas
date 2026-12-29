import path from "node:path";

import { hasAuthoredArchitecture, isArchitectureDefaultsConfig } from "#src/features/architecture/index.js";
import type { RepositoryModelConfig } from "#src/features/architecture/index.js";
import { matchesPathGlob } from "#src/features/architecture/primitives.js";
import { readRepositoryConfig } from "#src/features/configuration/node.js";
import type {
  InspectPathPort, InspectTargetPort, PackageDirectoriesPort, PackageDirectoryConfig,
  InspectConfigurationPort, InspectionConfigurationObservation, InspectionConfigurationRequest,
  InspectionRequest, InspectionTargetRequest, PathObservation, InspectionTargetObservation
} from "#src/features/inspection/application/ports/out/types/inspection-port.js";
import { normalizeRepositoryTarget, observeRepositoryPath, resolveRepositoryRoot } from "#src/features/repository/index.js";
import { observeRepositorySelection } from "#src/features/repository/selection.js";

function ignoredPath(relative: string, ignores: readonly string[] = []): boolean {
  const parts = relative.split("/");
  return parts.some((_, index) => {
    const ancestor = parts.slice(0, index + 1).join("/");
    const probe = `${ancestor}/__monoatlas_ignore_probe__`;
    return ignores.some((pattern) => matchesPathGlob(ancestor, pattern) || matchesPathGlob(probe, pattern));
  });
}

export const observeInspectionPath: InspectPathPort = ({ root, target, selectionOptions, selection: suppliedSelection }: InspectionRequest): PathObservation => {
  if (typeof target !== "string" || target.trim() === "") {
    throw Object.assign(new TypeError("inspectRepositoryPath requires a non-empty target path."), { stage: "inspection", code: "INVALID_PATH" });
  }
  const repositoryRoot = resolveRepositoryRoot(root);
  const absoluteTarget = normalizeRepositoryTarget(repositoryRoot, path.resolve(root, target));
  const existence = observeRepositoryPath(repositoryRoot, absoluteTarget);
  const relativePath = path.relative(repositoryRoot, absoluteTarget).split(path.sep).join("/") || ".";
  const selection = suppliedSelection ?? observeRepositorySelection(repositoryRoot, selectionOptions);
  const fileSelection = selection.classify(relativePath, { directory: existence.kind === "directory", ignores: selectionOptions?.ignores });
  const selectionLimitations = fileSelection.reason === "required-input" && ignoredPath(relativePath, selectionOptions?.ignores)
    ? [`The path is a required repository input but also matches tooling.ignores; required-input status does not establish that every provider includes it.`]
    : [];
  return { repositoryRoot, absoluteTarget, existence, fileSelection, relativePath,
    ...(selectionLimitations.length ? { selectionLimitations } : {}) };
};

export const observeInspectionConfiguration: InspectConfigurationPort = ({ root }: InspectionConfigurationRequest): InspectionConfigurationObservation => {
  const repositoryRoot = resolveRepositoryRoot(root);
  const configPath = path.join(repositoryRoot, ".monoatlas/config.yaml");
  const configExistence = observeRepositoryPath(repositoryRoot, configPath);
  if (configExistence.exists && configExistence.kind !== "file") {
    throw new TypeError(`Configuration path "${configPath}" must be a regular file.`);
  }
  const { directory, parsed, authored, configurationMounts } = readRepositoryConfig(repositoryRoot);
  return { directory, parsed: parsed as RepositoryModelConfig, configurationMounts, authoredConfiguration: authored,
    ...((hasAuthoredArchitecture(authored) || isArchitectureDefaultsConfig(authored)) ? { ownerConfigurationVersion: authored.architectureVersion } : {}) };
};

export const observeInspectionTarget: InspectTargetPort = (input: InspectionTargetRequest): InspectionTargetObservation => {
  const repositoryRoot = resolveRepositoryRoot(input.root);
  const configuration = input.configuration ?? observeInspectionConfiguration({ root: repositoryRoot });
  const absoluteTarget = normalizeRepositoryTarget(repositoryRoot, path.resolve(input.root, input.target));
  // Preserve inspection's path-safety refusal before focused selector queries
  // validate or touch any paths derived from the target.
  observeRepositoryPath(repositoryRoot, absoluteTarget);
  const targetPath = path.relative(repositoryRoot, absoluteTarget).split(path.sep).join("/") || ".";
  const selectionOptions = input.selectionOptions ?? {};
  // A full selection feeds the same inventory cache as check. The inventory walk
  // applies configured ignores after Git visibility. Inspection passes them explicitly.
  const selection = observeRepositorySelection(repositoryRoot, { respectGitignore: selectionOptions.respectGitignore,
    requiredPaths: input.requiredPaths,
    ...(!input.fullSelection ? { queryPaths: [targetPath, ...(input.roleDirectoryPaths ?? [])] } : {}) });
  const observed = observeInspectionPath({ ...input, selectionOptions, selection });
  return { ...observed, selection, directory: configuration.directory, parsed: configuration.parsed,
    configurationMounts: configuration.configurationMounts, authoredConfiguration: configuration.authoredConfiguration,
    ownerConfigurationVersion: configuration.ownerConfigurationVersion };
};

/**
 * Only directory observations can establish auto layout.
 */
export const observePackageRoleDirectories: PackageDirectoriesPort = (repositoryRoot: string, config: PackageDirectoryConfig, selection) => {
  const ignores = Array.isArray(config.tooling.ignores)
    ? config.tooling.ignores.filter((pattern): pattern is string => typeof pattern === "string") : [];
  return Object.values(config.packages).flatMap((pkg) => {
    if (pkg.policy.layout !== "auto") return [];
    const root = config.workspaces[pkg.workspaceId].root;
    return Object.values(pkg.policy.layers).map((directory) => `${root}/${directory}`)
      .filter((directory) => {
        if (observeRepositoryPath(repositoryRoot, path.resolve(repositoryRoot, directory)).kind !== "directory") return false;
        if (!selection) return true;
        const decision = selection.classify(directory, { directory: true, ignores });
        return decision.reason !== "configured-ignore" && decision.reason !== "technical-boundary" &&
          (decision.visible || selection.mayTraverse(directory));
      });
  });
};
