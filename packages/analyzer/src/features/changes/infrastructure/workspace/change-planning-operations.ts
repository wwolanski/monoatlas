import fs from "node:fs";
import path from "node:path";

import type { RepositoryModelConfig } from "#src/features/architecture/index.js";
import type { ChangeOperation } from "#src/features/changes/domain/change-plan-operations.types.js";
import type { ChangePlanSelectionObservation } from "#src/features/changes/domain/change-plan.types.js";
import { contentFingerprint, observeArchitectureChange, observeChangePath, dependencyLiterals } from "#src/features/changes/infrastructure/repository/change-observation.js";
import { planMigrationReferences } from "#src/features/changes/infrastructure/repository/migration-references.js";
import { planMonorepoMigrationReferences } from "#src/features/changes/infrastructure/repository/monorepo-migration-references.js";
import { addNpmWorkspaceTarget, addPnpmWorkspaceTarget, addTypeScriptReference } from "#src/features/changes/infrastructure/workspace/package-creation-documents.js";
import { loadConfigurationFiles, patchConfigurationFiles, readRepositoryConfig } from "#src/features/configuration/node.js";
import { resolveRepositoryRoot } from "#src/features/repository/index.js";
import {
  assertSafeWriteTargets, repositoryLibraryIntegrations, ruleApplicationReferences,
} from "#src/features/repository/observations.js";
import { observeRepositorySelection } from "#src/features/repository/selection.js";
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
    observePlanSelection(root, currentConfig, targetConfig, operations) {
      const ruleOverrides: Record<string, string | null> = {};
      const isRuleFile = (file: string) => file === ".gitignore" || file.endsWith("/.gitignore");
      for (const operation of operations) {
        if ((operation.kind === "create-file" || operation.kind === "update-file") && isRuleFile(operation.path) && operation.contents !== undefined) {
          ruleOverrides[operation.path] = operation.contents;
        }
        if (operation.kind === "move-file") {
          if (isRuleFile(operation.path)) ruleOverrides[operation.path] = null;
          if (operation.to && isRuleFile(operation.to)) {
            try { ruleOverrides[operation.to] = fs.readFileSync(path.join(root, operation.path), "utf8"); }
            catch { ruleOverrides[operation.to] = null; }
          }
        }
      }
      const optionsFor = (config: RepositoryModelConfig) => ({
        respectGitignore: config.tooling.respectGitignore,
        ignores: Array.isArray(config.tooling.ignores) ? config.tooling.ignores : [],
        ruleOverrides,
      });
      const policyChanges = currentConfig.tooling.respectGitignore !== targetConfig.tooling.respectGitignore ||
        JSON.stringify(currentConfig.tooling.ignores) !== JSON.stringify(targetConfig.tooling.ignores);
      const current = observeRepositorySelection(root, { ...optionsFor(currentConfig), ruleOverrides: {} });
      const selection = Object.keys(ruleOverrides).length || policyChanges
        ? observeRepositorySelection(root, optionsFor(targetConfig))
        : current;
      const physicalRoot = fs.realpathSync(root);
      const relativeSelectionPath = (filename: string) => {
        if (!path.isAbsolute(filename)) return filename.split(path.sep).join("/");
        const relative = path.relative(physicalRoot, filename);
        return relative ? relative.split(path.sep).join("/") : ".";
      };
      const targets: ChangePlanSelectionObservation["targets"] = [];
      const addTarget = (operation: ChangeOperation, target: string, role: string = operation.kind) => {
        if (["update-config"].includes(operation.kind) || target === ".") return;
        if (targets.some((entry) => entry.path === target && entry.operation === role)) return;
        const state = observeChangePath(root, target);
        const directory = operation.kind === "create-directory" || state.kind === "directory";
        const decision = selection.classify(target, { directory });
        const required = operation.automatic && ["create-directory", "create-file", "move-target"].includes(role);
        const portableDecision = decision.rule
          ? { ...decision, rule: { ...decision.rule, path: relativeSelectionPath(decision.rule.path) } }
          : decision;
        targets.push({ operation: role, path: target, automatic: operation.automatic, existence: state.kind,
          exists: state.kind !== "missing", required, decision: portableDecision });
      };
      for (const operation of operations) {
        if (operation.kind === "move-file") {
          if (operation.to) addTarget(operation, operation.to, "move-target");
        } else if (operation.kind === "reorganize-file") {
          for (const target of operation.destinations ?? []) addTarget(operation, target, "reorganize-target");
        } else if (operation.kind !== "update-config") addTarget(operation, operation.path);
      }
      targets.sort((left, right) => left.path.localeCompare(right.path) || left.operation.localeCompare(right.operation));
      return { digest: selection.digest, currentDigest: current.digest, currentStatus: current.status, status: selection.status,
        ruleFiles: selection.ruleFiles.map(relativeSelectionPath).sort(),
        indexPaths: selection.indexPaths.map(relativeSelectionPath).sort(), limitations: [...selection.limitations], targets };
    },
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
  observePlanSelection(root: string, currentConfig: RepositoryModelConfig,
    targetConfig: RepositoryModelConfig, operations: readonly ChangeOperation[]): ChangePlanSelectionObservation;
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
