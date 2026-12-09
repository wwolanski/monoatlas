import fs from "node:fs";
import path from "node:path";

import { loadConfigurationFiles, patchConfigurationFiles } from "#src/infrastructure/configuration/configuration-files.js";
import { readRepositoryConfig } from "#src/infrastructure/configuration/load-config.js";
import { createClientTestingSeed } from "#src/infrastructure/generation/client-testing-seed.js";
import { projectFastifyOptions } from "#src/infrastructure/generation/fastify-option-projection.js";
import { projectServerRuntimeRegistration } from "#src/infrastructure/generation/server-runtime.js";
import { contentFingerprint, observeArchitectureChange, observeChangePath, dependencyLiterals } from "#src/infrastructure/repository/change-observation.js";
import { repositoryLibraryIntegrations } from "#src/infrastructure/repository/library-integration-observation.js";
import { planMigrationReferences } from "#src/infrastructure/repository/migration-references.js";
import { planMonorepoMigrationReferences } from "#src/infrastructure/repository/monorepo-migration-references.js";
import { resolveRepositoryRoot } from "#src/infrastructure/repository/repository-root.js";
import { ruleApplicationReferences } from "#src/infrastructure/repository/rule-application-context.js";
import { addNpmWorkspaceTarget, addPnpmWorkspaceTarget, addTypeScriptReference } from "#src/infrastructure/workspace/package-creation-documents.js";
import { assertSafeWriteTargets } from "#src/infrastructure/workspace/safe-write.js";

const inside = (parent, target) => parent === target || target.startsWith(`${parent}/`);

function assertNoSymlinkPath(root, relative) {
  let current = root;
  for (const part of relative.split("/").filter(Boolean)) {
    current = path.join(current, part);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) {
        throw new TypeError(`Library integration planning does not follow symbolic links: ${path.relative(root, current).split(path.sep).join("/")}.`);
      }
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
  }
}

function hasMissingParent(root, relative) {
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
      if (error.code !== "ENOENT") throw error;
      missing = true;
      if (current === root) return false;
      current = path.dirname(current);
    }
  }
  return false;
}

function findNearestPackageManifest(root, fromDirectory) {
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
export function createChangePlanningOperations() {
  return {
    path: path.posix,
    resolveRepositoryRoot,
    readRepositoryConfig,
    loadConfigurationFiles,
    patchConfigurationFiles,
    architectureFeatureNames: (config) => [...new Set(ruleApplicationReferences(config).flatMap(({ nodes }) =>
      nodes.filter((node) => node.role === "feature" && node.owner !== "repository").map((node) => node.owner)))].sort(),
    observeChangePath,
    observeArchitectureChange,
    planMonorepoMigrationReferences,
    contentFingerprint,
    createClientTestingSeed,
    projectFastifyOptions,
    projectServerRuntimeRegistration,
    planMigrationReferences,
    dependencyLiterals,
    repositoryLibraryIntegrations,
    addNpmWorkspaceTarget,
    addPnpmWorkspaceTarget,
    addTypeScriptReference: (source, file, packageRoot, repositoryRoot) =>
      addTypeScriptReference(source, file, packageRoot, repositoryRoot, path.posix),
    findNearestPackageManifest,
    listDirectory: (root, relative) => fs.readdirSync(path.join(root, relative), { withFileTypes: true }),
    readText: (root, relative) => fs.readFileSync(path.join(root, relative), "utf8"),
    assertSafeWriteTargets,
    planDestination(root, repositoryRoot, target) {
      const absolute = path.resolve(root ?? process.cwd(), target);
      const relative = path.relative(repositoryRoot, absolute).split(path.sep).join("/");
      return { absolute, relative };
    },
    writePlan(absolute, contents) {
      fs.writeFileSync(absolute, contents, { encoding: "utf8", flag: "wx" });
    },
  };
}
