import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { createReferenceArchitecture } from "#src/features/architecture/index.js";
import type { BoundOperation } from "#src/features/repository/composition/operations/operation.types.js";
import type { WorkspaceOwnerLookup } from "#src/features/repository/domain/workspace-owner-contract.types.js";
import { readCodeGraphGitignoreWith } from "#src/features/repository/infrastructure/observation/checks/codegraph-source-index.js";
import { collectFastifyKnipEntriesWith } from "#src/features/repository/infrastructure/observation/fastify-knip-facts.js";
import { libraryIntegrationManifestScopesWith, requiredIntegrationDependenciesWith } from "#src/features/repository/infrastructure/observation/library-integration-manifests.js";
import { repositoryLibraryIntegrationsWith } from "#src/features/repository/infrastructure/observation/library-integration-observation.js";
import { layerForFile, packageForFileWith, packageForSpecifierWith, packageInventory, packageLayerForFileWith, packageRoleContextWith } from "#src/features/repository/infrastructure/observation/package-context.js";
import { readPackageManifestWith, scanPackageInventoryWith } from "#src/features/repository/infrastructure/observation/package-inventory.js";
import { ruleApplicationReferencesWith } from "#src/features/repository/infrastructure/observation/rule-application-context.js";
import { assertSafeWriteTargetsWith, inspectTarget, writeExclusiveFile, writeFilesAtomicallyWith } from "#src/features/repository/infrastructure/observation/safe-write.js";
import { selectServerSourceFilesWith } from "#src/features/repository/infrastructure/observation/server-source-files.js";
import { classifyTestFileWith, effectiveTestRoots, isDirectory, testFilePatternsWith } from "#src/features/repository/infrastructure/observation/test-policy.js";
import { absoluteWorkspaceNodeRootWith, createWalkWorkspaceSourceFiles, createWorkspaceOwnerForPath, invokeWorkspaceToolWith, relativeWorkspacePathWith } from "#src/features/repository/infrastructure/observation/workspace-tool-support.js";

export const readCodeGraphGitignore = readCodeGraphGitignoreWith.bind(undefined, fs);
export const collectFastifyKnipEntries: BoundOperation<typeof collectFastifyKnipEntriesWith> = collectFastifyKnipEntriesWith.bind(undefined, fs);
export const repositoryLibraryIntegrations: BoundOperation<typeof repositoryLibraryIntegrationsWith> = repositoryLibraryIntegrationsWith.bind(undefined, fs);
export const libraryIntegrationManifestScopes: BoundOperation<typeof libraryIntegrationManifestScopesWith> = libraryIntegrationManifestScopesWith.bind(undefined, repositoryLibraryIntegrations);
export const requiredIntegrationDependencies: BoundOperation<typeof requiredIntegrationDependenciesWith> = requiredIntegrationDependenciesWith.bind(undefined, libraryIntegrationManifestScopes);
export const packageForFile: BoundOperation<typeof packageForFileWith> = packageForFileWith.bind(undefined, packageInventory);
export const packageForSpecifier: BoundOperation<typeof packageForSpecifierWith> = packageForSpecifierWith.bind(undefined, packageInventory);
export const packageLayerForFile: BoundOperation<typeof packageLayerForFileWith> = packageLayerForFileWith.bind(undefined, layerForFile);
export const packageRoleContext: BoundOperation<typeof packageRoleContextWith> = packageRoleContextWith.bind(undefined, packageForFile);
export const readPackageManifest: BoundOperation<typeof readPackageManifestWith> = readPackageManifestWith.bind(undefined, fs);
export const scanPackageInventory: BoundOperation<typeof scanPackageInventoryWith> = scanPackageInventoryWith.bind(undefined, fs);
export const ruleApplicationReferences = ruleApplicationReferencesWith.bind(undefined, createReferenceArchitecture);
export const assertSafeWriteTargets = assertSafeWriteTargetsWith.bind(undefined, inspectTarget);
export const writeFilesAtomically: BoundOperation<typeof writeFilesAtomicallyWith> = writeFilesAtomicallyWith.bind(undefined, writeExclusiveFile);
export const classifyTestFile: BoundOperation<typeof classifyTestFileWith> = classifyTestFileWith.bind(undefined, isDirectory);
export const selectServerSourceFiles: BoundOperation<typeof selectServerSourceFilesWith> = selectServerSourceFilesWith.bind(undefined, classifyTestFile);
export const testFilePatterns: BoundOperation<typeof testFilePatternsWith> = testFilePatternsWith.bind(undefined, effectiveTestRoots);
export const absoluteWorkspaceNodeRoot: BoundOperation<typeof absoluteWorkspaceNodeRootWith> = absoluteWorkspaceNodeRootWith.bind(undefined, path);
export const invokeWorkspaceTool = invokeWorkspaceToolWith.bind(undefined, spawnSync);
export const relativeWorkspacePath = relativeWorkspacePathWith.bind(undefined, path);
export const walkWorkspaceSourceFiles = createWalkWorkspaceSourceFiles(fs);
export const workspaceOwnerForPath: WorkspaceOwnerLookup = createWorkspaceOwnerForPath(absoluteWorkspaceNodeRoot);
/** Resolve workspace tools from the calling adapter's file or import.meta.url. */
export function workspaceToolRequireFrom(filename: string): NodeJS.Require {
  return createRequire(filename.startsWith("file:") ? new URL(filename) : filename);
}
