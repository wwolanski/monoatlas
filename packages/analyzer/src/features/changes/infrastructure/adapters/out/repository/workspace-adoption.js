import { spawnSync } from "node:child_process";
import path from "node:path";

import { repositoryModelCatalog } from "#src/features/architecture/domain/repository-model.js";
import { detectRepositoryLayout } from "#src/features/configuration/infrastructure/adapters/out/repository-layout.js";
import { readPackageManifest, scanPackageInventory } from "#src/features/repository/infrastructure/adapters/out/package-inventory.js";
import { discoverWorkspaceInventory } from "#src/features/repository/infrastructure/adapters/out/workspace-inventory.js";

function gitWorktreePaths(root) {
  const git = spawnSync("git", ["--no-optional-locks", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  if (git.status !== 0) return undefined;
  const visible = new Set(["."]);
  for (const filename of git.stdout.split("\0").filter(Boolean)) {
    let current = filename;
    while (!visible.has(current)) {
      visible.add(current);
      current = path.posix.dirname(current);
    }
  }
  return (relative) => visible.has(relative);
}

/** Read existing package/workspace metadata without creating or changing files. */
export function inspectWorkspaceAdoption(repositoryRoot) {
  const root = path.resolve(repositoryRoot);
  const visiblePath = gitWorktreePaths(root);
  const scanned = scanPackageInventory(root, { visiblePath });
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
    visiblePath,
    config: {
      workspaces,
      model: {
        apiVersion: "monoatlas.repository-model/v1",
        catalogVersion: repositoryModelCatalog.version,
        workspaces,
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
  const layout = detectRepositoryLayout(root, {
    visiblePath,
    ...(workspacePatternIssues.some(({ code }) => code === "workspace-config") ? { workspacePatterns: [] } : {}),
  });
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
