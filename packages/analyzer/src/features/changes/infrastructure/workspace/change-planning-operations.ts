import fs from "node:fs";
import path from "node:path";

import { contentFingerprint, observeArchitectureChange, observeChangePath, dependencyLiterals } from "#src/features/changes/infrastructure/repository/change-observation.js";
import { planMigrationReferences } from "#src/features/changes/infrastructure/repository/migration-references.js";
import { planMonorepoMigrationReferences } from "#src/features/changes/infrastructure/repository/monorepo-migration-references.js";
import { addNpmWorkspaceTarget, addPnpmWorkspaceTarget, addTypeScriptReference } from "#src/features/changes/infrastructure/workspace/package-creation-documents.js";
import { loadConfigurationFiles, patchConfigurationFiles, readRepositoryConfig } from "#src/features/configuration/node.js";
import { resolveRepositoryRoot } from "#src/features/repository/index.js";
import {
  assertSafeWriteTargets, repositoryLibraryIntegrations, ruleApplicationReferences,
} from "#src/features/repository/observations.js";
import { createClientTestingSeed, projectFastifyOptions, projectServerRuntimeRegistration, renderGeneratedTestingGuide } from "#src/features/seed/generation.js";

const inside = (parent: string, target: string) => parent === target || target.startsWith(`${parent}/`);

function assertNoSymlinkPath(root: string, relative: string) {
  let current = root;
  for (const part of relative.split("/").filter(Boolean)) {
    current = path.join(current, part);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) {
        throw new TypeError(`Library integration planning does not follow symbolic links: ${path.relative(root, current).split(path.sep).join("/")}.`);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
  }
}

function hasMissingParent(root: string, relative: string) {
  let current = path.dirname(path.join(root, relative));
  let missing = false;
  while (inside(root, current)) {
    try {
      const state = fs.lstatSync(current);
      if (state.isSymbolicLink()) {
        throw new TypeError(`Library integration planning does not follow symbolic links: ${path.relative(root, current).split(path.sep).join("/")}.`);
      }
      return missing && state.isDirectory();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      missing = true;
      if (current === root) return false;
      current = path.dirname(current);
    }
  }
  return false;
}

function findNearestPackageManifest(root: string, fromDirectory: string) {
  let current = path.resolve(root, fromDirectory);
  const candidates = [];
  while (inside(root, current)) {
    const directory = path.relative(root, current).split(path.sep).join("/") || ".";
    const candidate = path.posix.join(directory === "." ? "" : directory, "package.json");
    assertNoSymlinkPath(root, candidate);
    const state = observeChangePath(root, candidate);
    candidates.push(state);
    if (state.kind === "file") return { path: candidate, state, candidates };
    if (state.kind !== "missing" && !(state.kind === "blocked" && hasMissingParent(root, candidate))) {
      throw new TypeError(`Package manifest path "${candidate}" is ${state.kind}; preserve it and resolve this path before planning a library change.`);
    }
    if (current === root) break;
    current = path.dirname(current);
  }
  return { path: null, state: null, candidates };
}

/** Node-backed operations used by the browser-safe change planning policy. */
export function createChangePlanningOperations(): ChangePlanningOperations {
  return {
    path: path.posix,
    resolveRepositoryRoot,
    readRepositoryConfig,
    loadConfigurationFiles,
    patchConfigurationFiles,
    architectureFeatureNames: (config: Parameters<typeof ruleApplicationReferences>[0]) => [...new Set(ruleApplicationReferences(config).flatMap(({ nodes }: { nodes: { role: string; owner: string }[] }) =>
      nodes.filter((node) => node.role === "feature" && node.owner !== "repository").map((node) => node.owner)))].sort(),
    observeChangePath,
    observeArchitectureChange,
    planMonorepoMigrationReferences,
    contentFingerprint,
    createClientTestingSeed,
    renderTestingGuide: renderGeneratedTestingGuide,
    projectFastifyOptions,
    projectServerRuntimeRegistration,
    planMigrationReferences,
    dependencyLiterals,
    repositoryLibraryIntegrations,
    addNpmWorkspaceTarget,
    addPnpmWorkspaceTarget,
    addTypeScriptReference: (source: string, file: string, packageRoot: string, repositoryRoot: string) =>
      addTypeScriptReference(source, file, packageRoot, repositoryRoot, path.posix),
    findNearestPackageManifest,
    listDirectory: (root: string, relative: string) => fs.readdirSync(path.join(root, relative), { withFileTypes: true }),
    readText: (root: string, relative: string) => fs.readFileSync(path.join(root, relative), "utf8"),
    assertSafeWriteTargets,
    planDestination(root: string | undefined, repositoryRoot: string, target: string) {
      const absolute = path.resolve(root ?? process.cwd(), target);
      const relative = path.relative(repositoryRoot, absolute).split(path.sep).join("/");
      return { absolute, relative };
    },
    writePlan(absolute: string, contents: string) {
      fs.writeFileSync(absolute, contents, { encoding: "utf8", flag: "wx" });
    },
  };
}

interface ChangePlanningOperations {
  path: typeof path.posix;
  architectureFeatureNames(config: Parameters<typeof ruleApplicationReferences>[0]): string[];
  addTypeScriptReference(source: string, file: string, packageRoot: string, repositoryRoot: string): ReturnType<typeof addTypeScriptReference>;
  listDirectory(root: string, relative: string): fs.Dirent[];
  readText(root: string, relative: string): string;
  planDestination(root: string | undefined, repositoryRoot: string, target: string): { absolute: string; relative: string };
  writePlan(absolute: string, contents: string): void;
  resolveRepositoryRoot: typeof resolveRepositoryRoot;
  readRepositoryConfig: typeof readRepositoryConfig;
  loadConfigurationFiles: typeof loadConfigurationFiles;
  patchConfigurationFiles: typeof patchConfigurationFiles;
  observeChangePath: typeof observeChangePath;
  observeArchitectureChange: typeof observeArchitectureChange;
  planMonorepoMigrationReferences: typeof planMonorepoMigrationReferences;
  contentFingerprint: typeof contentFingerprint;
  createClientTestingSeed: typeof createClientTestingSeed;
  renderTestingGuide: typeof renderGeneratedTestingGuide;
  projectFastifyOptions: typeof projectFastifyOptions;
  projectServerRuntimeRegistration: typeof projectServerRuntimeRegistration;
  planMigrationReferences: typeof planMigrationReferences;
  dependencyLiterals: typeof dependencyLiterals;
  repositoryLibraryIntegrations: typeof repositoryLibraryIntegrations;
  addNpmWorkspaceTarget: typeof addNpmWorkspaceTarget;
  addPnpmWorkspaceTarget: typeof addPnpmWorkspaceTarget;
  findNearestPackageManifest: typeof findNearestPackageManifest;
  assertSafeWriteTargets: typeof assertSafeWriteTargets;
}
