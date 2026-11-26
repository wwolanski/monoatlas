import { ruleApplicationReferences } from "#src/infrastructure/repository/rule-application-context.js";
import fs from "node:fs";
import path from "node:path";

import { canonicalJson } from "#src/domain/architecture/canonical-json.js";
import { contentFingerprint, observeArchitectureChange, observeChangePath, dependencyLiterals } from "#src/infrastructure/repository/change-observation.js";
import { planMigrationReferences } from "#src/infrastructure/repository/migration-references.js";
import { readRepositoryConfig } from "#src/infrastructure/configuration/load-config.js";
import { loadConfigurationFiles, patchConfigurationFiles } from "#src/infrastructure/configuration/configuration-files.js";
import { createClientTestingSeed } from "#src/infrastructure/generation/client-testing-seed.js";
import { repositoryLibraryIntegrations, resolveLibraryIntegrationNode } from "#src/infrastructure/eslint/library-integration-settings.js";
import { resolveRepositoryRoot } from "#src/infrastructure/repository/repository-root.js";
import { assertSafeWriteTargets } from "#src/infrastructure/workspace/safe-write.js";
import { addNpmWorkspaceTarget, addPnpmWorkspaceTarget, addTypeScriptReference } from "#src/infrastructure/workspace/package-creation-documents.js";
import { planMonorepoMigrationReferences } from "#src/infrastructure/repository/monorepo-migration-references.js";

const catalogFiles = [
  "decision-catalog.json",
  "decision-skeleton.json",
  "seed-templates.json",
  "library-integration-catalog.json",
  "client-testing-catalog.json",
  "application-catalog.json",
  "repository-config-catalog.json",
];

// Keep this fingerprint inventory in sync with the planner's architectural
// inputs. The paths are relative to this adapter's infrastructure/workspace
// location after the planner split.
const sourceFiles = [
  "domain/architecture/explicit-architecture.js",
  "domain/architecture/repository-configuration.js",
  "domain/architecture/decisions.js",
  "domain/architecture/change-comparison.js",
  "domain/architecture/change-capabilities.js",
  "application/changes/change-comparison.js",
  "application/changes/contract-transition.js",
  "application/changes/compare-architecture-contracts.js",
  "domain/architecture/decision-preview.js",
  "domain/rules/rule-applications.js",
  "composition/rule-applications.js",
];

function readSourceFiles(files) {
  return files.map((file) => fs.readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"));
}

function readRuleContracts(directory = new URL("../../domain/rules/", import.meta.url)) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const location = new URL(entry.name, directory);
      if (entry.isDirectory()) return readRuleContracts(new URL(`${entry.name}/`, directory));
      return /\.(js|json)$/.test(entry.name)
        ? [[location.pathname, fs.readFileSync(location, "utf8")]] : [];
    });
}

function catalogFingerprint() {
  const catalogs = catalogFiles.map((file) => JSON.parse(fs.readFileSync(new URL(
    `../../${file === "seed-templates.json" ? "infrastructure/generation" : "domain/architecture"}/${file}`,
    import.meta.url,
  ), "utf8")));
  const sources = readSourceFiles(sourceFiles);
  // Rule definitions, schemas and evaluators are part of the reviewed contract,
  // even when a metadata change leaves the selected applications unchanged.
  const rules = readRuleContracts().map(([file, source]) => [file.split("/domain/rules/").at(-1), source]);
  return contentFingerprint(canonicalJson({ catalogs, sources, rules }));
}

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
    catalogFingerprint,
    createClientTestingSeed,
    planMigrationReferences,
    dependencyLiterals,
    repositoryLibraryIntegrations,
    resolveLibraryIntegrationNode,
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
