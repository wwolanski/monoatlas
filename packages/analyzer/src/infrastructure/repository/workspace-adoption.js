import path from "node:path";

import { detectRepositoryLayout } from "#src/infrastructure/configuration/repository-layout.js";
import { readPackageManifest, scanPackageInventory } from "#src/infrastructure/repository/package-inventory.js";
import { discoverWorkspaceInventory } from "#src/infrastructure/repository/workspace-inventory.js";
import { repositoryModelCatalog } from "#src/domain/architecture/repository-model.js";

/** Read existing package/workspace metadata without creating or changing files. */
export function inspectWorkspaceAdoption(repositoryRoot) {
  const root = path.resolve(repositoryRoot);
  const scanned = scanPackageInventory(root);
  const issues = [];
  const candidates = scanned.packages.filter(({ relative }) => relative !== ".").map((entry) => {
    try {
      return { root: entry.relative, manifest: `${entry.relative}/package.json`, value: readPackageManifest(entry) };
    } catch (error) {
      issues.push({ field: `${entry.relative}/package.json`, code: "manifest-error", message: error.message });
      return { root: entry.relative, manifest: `${entry.relative}/package.json`, value: null };
    }
  });

  // Feed the discovered manifests through the existing workspace inventory so
  // membership, negated patterns, and symlink handling keep their established meaning.
  const workspaces = Object.fromEntries(candidates.map(({ root: workspaceRoot, manifest }) => [workspaceRoot, {
    root: workspaceRoot,
    manifest,
  }]));
  const observed = discoverWorkspaceInventory({
    root,
    config: {
      workspaces,
      model: {
        apiVersion: "repoatlas.repository-model/v1",
        configVersion: 2,
        catalogVersion: repositoryModelCatalog.version,
        applications: [],
        packages: [],
        unmanaged: [],
      },
      tooling: { ignores: [] },
    },
  });
  const membershipByRoot = new Map(candidates.map(({ root: workspaceRoot }) => [
    workspaceRoot,
    !observed.issues.some((issue) => issue.field === `${workspaceRoot}/package.json` && issue.code === "unregistered-workspace"),
  ]));
  const workspacePatternIssues = observed.issues.filter((issue) => [
    "unsupported-manager", "manager-conflict", "workspace-config", "source-symlink",
  ].includes(issue.code));
  const layout = detectRepositoryLayout(root);
  const rootManifest = scanned.packages.find(({ relative }) => relative === ".");

  return {
    root,
    manager: observed.manager,
    rootPackage: rootManifest ? readPackageManifest(rootManifest) : null,
    candidates: candidates.map(({ root: workspaceRoot, manifest, value }) => ({
      root: workspaceRoot,
      manifest,
      packageName: value?.name ?? null,
      dependencies: value ? Object.keys({
        ...value.dependencies,
        ...value.devDependencies,
        ...value.optionalDependencies,
        ...value.peerDependencies,
      }).sort() : [],
      workspacePatternMatch: membershipByRoot.get(workspaceRoot),
    })),
    customRoots: {
      source: layout.source,
      features: layout.features,
      packages: layout.packages,
      tests: layout.tests,
      unmanagedScopes: layout.unmanagedScopes,
    },
    issues: [...issues, ...workspacePatternIssues],
  };
}
