import path from "node:path";
import { createResolverContext } from "#src/infrastructure/repository/resolver-context.js";
import { readRepositoryConfig } from "#src/infrastructure/configuration/load-config.js";
import { featureForFile } from "#src/infrastructure/repository/module-specifier-resolver.js";
import { normalizeRepositoryTarget, observeRepositoryPath } from "#src/infrastructure/repository/inspect-path.js";
import { resolveRepositoryRoot } from "#src/infrastructure/repository/repository-root.js";

export function observeInspectionTarget({ root, target }) {
  if (typeof target !== "string" || target.trim() === "") {
    throw Object.assign(new TypeError("inspectRepositoryPath requires a non-empty target path."), { stage: "inspection", code: "INVALID_PATH" });
  }
  const repositoryRoot = resolveRepositoryRoot(root);
  const absoluteTarget = normalizeRepositoryTarget(repositoryRoot, path.resolve(root, target));
  const existence = observeRepositoryPath(repositoryRoot, absoluteTarget);
  const configPath = path.join(repositoryRoot, ".repoatlas/config.yaml");
  const configExistence = observeRepositoryPath(repositoryRoot, configPath);
  if (configExistence.exists && configExistence.kind !== "file") {
    throw new TypeError(`Configuration path "${configPath}" must be a regular file.`);
  }
  const { directory, parsed } = readRepositoryConfig(repositoryRoot);
  return { repositoryRoot, absoluteTarget, existence, directory, parsed, relativePath: path.relative(repositoryRoot, absoluteTarget).split(path.sep).join("/") || "." };
}

export function locateInspectionFeature({ absoluteTarget, repositoryRoot, existence, config }) {
  const resolverContext = createResolverContext();
  const feature = featureForFile(absoluteTarget, config, repositoryRoot, resolverContext);
  // Unrecognized names are not feature instances and must not enter the resolver.
  const validFeature = feature && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(feature.name) &&
    !(absoluteTarget === feature.root && existence.exists && existence.kind !== "directory");
  return { feature, validFeature, path: validFeature ? path.relative(repositoryRoot, feature.root).split(path.sep).join("/") : null };
}
