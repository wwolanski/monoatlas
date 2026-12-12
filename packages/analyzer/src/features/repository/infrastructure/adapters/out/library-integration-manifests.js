import fs from "node:fs";
import path from "node:path";

import { repositoryLibraryIntegrations } from "#src/features/repository/infrastructure/adapters/out/library-integration-observation.js";

function inside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === "" ||
    (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function packageManifestPath(root, directory) {
  let current = path.resolve(directory);
  while (inside(root, current)) {
    const candidate = path.join(current, "package.json");
    try {
      const stats = fs.lstatSync(candidate);
      if (stats.isSymbolicLink()) throw new TypeError(`Package manifest is a symbolic link: ${candidate}`);
      if (!stats.isFile()) throw new TypeError(`Package manifest is not a file: ${candidate}`);
      return candidate;
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    if (current === root) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return path.join(root, "package.json");
}

/** Active integration requirements grouped by the package manifest that owns each scope. */
export function libraryIntegrationManifestScopes({ root, architecture, paths }) {
  const absoluteRoot = path.resolve(root);
  const scopes = [];
  const integrations = repositoryLibraryIntegrations({ root: absoluteRoot, architecture, paths });
  for (const { integration, activeFeatures, repositoryActive, repositoryNodes } of integrations) {
    if (activeFeatures.length === 0 && !repositoryActive) continue;
    const packageScopes = new Map();
    const addScope = (directory, featureName) => {
      const manifestPath = packageManifestPath(absoluteRoot, directory);
      const features = packageScopes.get(manifestPath) ?? new Set();
      if (featureName) features.add(featureName);
      packageScopes.set(manifestPath, features);
    };
    for (const featureName of activeFeatures) {
      addScope(path.resolve(absoluteRoot, paths.features, featureName), featureName);
    }
    const repositoryNodeIds = new Set(integration.packages.flatMap((entry) => entry.repositoryNodes));
    for (const node of repositoryNodes.filter((entry) => repositoryNodeIds.has(entry.nodeId))) {
      addScope(path.resolve(absoluteRoot, node.kind === "file" ? path.posix.dirname(node.path) : node.path), null);
    }
    for (const [manifestPath, features] of packageScopes) {
      scopes.push({ manifestPath, features: [...features].sort(), integration });
    }
  }
  return scopes;
}

/** Runtime packages an active integration requires in each owning manifest. */
export function requiredIntegrationDependencies(options) {
  const dependencies = new Map();
  for (const { manifestPath, integration } of libraryIntegrationManifestScopes(options)) {
    const required = dependencies.get(manifestPath) ?? new Set();
    for (const packageDefinition of integration.packages) {
      if (packageDefinition.manifestFields.includes("dependencies")) required.add(packageDefinition.name);
    }
    dependencies.set(manifestPath, required);
  }
  return dependencies;
}
