import path from "node:path";

import { hasAuthoredArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { readRepositoryConfig } from "#src/features/configuration/infrastructure/adapters/out/load-config.js";
import { normalizeRepositoryTarget, observeRepositoryPath } from "#src/features/repository/infrastructure/adapters/out/inspect-path.js";
import { resolveRepositoryRoot } from "#src/features/repository/infrastructure/adapters/out/repository-root.js";

/** @type {import("#src/features/inspection/application/ports/out/inspection-port.js").InspectPathPort} */
export function observeInspectionPath({ root, target }) {
  if (typeof target !== "string" || target.trim() === "") {
    throw Object.assign(new TypeError("inspectRepositoryPath requires a non-empty target path."), { stage: "inspection", code: "INVALID_PATH" });
  }
  const repositoryRoot = resolveRepositoryRoot(root);
  const absoluteTarget = normalizeRepositoryTarget(repositoryRoot, path.resolve(root, target));
  const existence = observeRepositoryPath(repositoryRoot, absoluteTarget);
  return { repositoryRoot, absoluteTarget, existence,
    relativePath: path.relative(repositoryRoot, absoluteTarget).split(path.sep).join("/") || "." };
}

/** @type {import("#src/features/inspection/application/ports/out/inspection-port.js").InspectTargetPort} */
export function observeInspectionTarget(input) {
  const observed = observeInspectionPath(input);
  const { repositoryRoot } = observed;
  const configPath = path.join(repositoryRoot, ".monoatlas/config.yaml");
  const configExistence = observeRepositoryPath(repositoryRoot, configPath);
  if (configExistence.exists && configExistence.kind !== "file") {
    throw new TypeError(`Configuration path "${configPath}" must be a regular file.`);
  }
  const { directory, parsed, authored } = readRepositoryConfig(repositoryRoot);
  return { ...observed, directory, parsed,
    ...(hasAuthoredArchitecture(authored) ? { ownerConfigurationVersion: authored.architectureVersion } : {}) };
}

/**
 * Only directory observations can establish auto layout.
 * @type {import("#src/features/inspection/application/ports/out/inspection-port.js").PackageDirectoriesPort}
 */
export function observePackageRoleDirectories(repositoryRoot, config) {
  return Object.values(config.packages).flatMap((pkg) => {
    if (pkg.policy.layout !== "auto") return [];
    const root = config.workspaces[pkg.workspaceId].root;
    return Object.values(pkg.policy.layers).map((directory) => `${root}/${directory}`)
      .filter((directory) => observeRepositoryPath(repositoryRoot, path.resolve(repositoryRoot, directory)).kind === "directory");
  });
}
