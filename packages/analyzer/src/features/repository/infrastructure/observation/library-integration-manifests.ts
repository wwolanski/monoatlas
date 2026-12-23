import fs from "node:fs";
import path from "node:path";

import type { repositoryLibraryIntegrations } from "#src/features/repository/infrastructure/observation/library-integration-observation.js";

function inside(parent: string, candidate: string) {
  const relative = path.relative(parent, candidate);
  return relative === "" ||
    (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function packageManifestPath(root: string, directory: string) {
  let current = path.resolve(directory);
  while (inside(root, current)) {
    const candidate = path.join(current, "package.json");
    try {
      const stats = fs.lstatSync(candidate);
      if (stats.isSymbolicLink()) throw new TypeError(`Package manifest is a symbolic link: ${candidate}`);
      if (!stats.isFile()) throw new TypeError(`Package manifest is not a file: ${candidate}`);
      return candidate;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
    }
    if (current === root) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return path.join(root, "package.json");
}

/** Active integration requirements grouped by the package manifest that owns each scope. */
export function libraryIntegrationManifestScopesWith(useRepositoryLibraryIntegrations: typeof repositoryLibraryIntegrations, { root, architecture, paths, respectGitignore }: Parameters<typeof repositoryLibraryIntegrations>[0]): { manifestPath: string; features: string[]; integration: ReturnType<typeof repositoryLibraryIntegrations>[number]["integration"] }[] {
  const absoluteRoot = path.resolve(root);
  const scopes = [];
  const integrations = useRepositoryLibraryIntegrations({ root: absoluteRoot, architecture, paths, respectGitignore });
  for (const { integration, activeFeatures, repositoryActive, repositoryNodes } of integrations) {
    if (activeFeatures.length === 0 && !repositoryActive) continue;
    const packageScopes = new Map<string, Set<string>>();
    const addScope = (directory: string, featureName: string | null) => {
      const manifestPath = packageManifestPath(absoluteRoot, directory);
      const features = packageScopes.get(manifestPath) ?? new Set<string>();
      if (featureName) features.add(featureName);
      packageScopes.set(manifestPath, features);
    };
    for (const featureName of activeFeatures) {
      addScope(path.resolve(absoluteRoot, paths.features!, featureName), featureName);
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
export function requiredIntegrationDependenciesWith(useLibraryIntegrationManifestScopes: (options: Parameters<typeof repositoryLibraryIntegrations>[0]) => ReturnType<typeof libraryIntegrationManifestScopesWith>, options: Parameters<typeof repositoryLibraryIntegrations>[0]): Map<string, Set<string>> {
  const dependencies = new Map<string, Set<string>>();
  for (const { manifestPath, integration } of useLibraryIntegrationManifestScopes(options)) {
    const required = dependencies.get(manifestPath) ?? new Set<string>();
    for (const packageDefinition of integration.packages) {
      if (packageDefinition.manifestFields.includes("dependencies")) required.add(packageDefinition.name);
    }
    dependencies.set(manifestPath, required);
  }
  return dependencies;
}
