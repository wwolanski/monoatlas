import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import type { BoundOperation } from "#src/features/repository/composition/operations/operation.types.js";
import { collectTestingInventory } from "#src/features/repository/composition/operations/typescript-observations.js";
import { cachedWorkspaceResolverWith } from "#src/features/repository/infrastructure/observation/cached-workspace-resolver.js";
import { createImportFactsCache } from "#src/features/repository/infrastructure/observation/import-facts-cache.js";
import { createRuntimeFiles, describePackageToolWith, toolchainPathWith } from "#src/features/repository/infrastructure/observation/package-toolchain.js";
import { typeScriptProjectMembership } from "#src/features/repository/infrastructure/observation/typescript-project-membership.js";
import { observeWorkspaceImportsWith } from "#src/features/repository/infrastructure/observation/workspace-imports.js";
import { discoverWorkspaceInventoryWith, workspaceInputFingerprintWith } from "#src/features/repository/infrastructure/observation/workspace-inventory.js";
import { resolveWorkspacePatternsWith } from "#src/features/repository/infrastructure/observation/workspace-patterns.js";
import { createWorkspaceResolverWith } from "#src/features/repository/infrastructure/observation/workspace-resolver.js";

export const createWorkspaceResolver: BoundOperation<typeof createWorkspaceResolverWith> = createWorkspaceResolverWith.bind(undefined, typeScriptProjectMembership);
export const cachedWorkspaceResolver: BoundOperation<typeof cachedWorkspaceResolverWith> = cachedWorkspaceResolverWith.bind(undefined, createWorkspaceResolver);
export const describePackageTool: BoundOperation<typeof describePackageToolWith> = describePackageToolWith.bind(undefined, createRequire);
export const runtimeFiles = createRuntimeFiles(fs);
export const toolchainPath = toolchainPathWith.bind(undefined, path);
export const observeWorkspaceImports: BoundOperation<typeof observeWorkspaceImportsWith> = observeWorkspaceImportsWith.bind(undefined, createImportFactsCache);
export const discoverWorkspaceInventory: BoundOperation<typeof discoverWorkspaceInventoryWith> = discoverWorkspaceInventoryWith.bind(undefined, collectTestingInventory);
export const workspaceInputFingerprint: BoundOperation<typeof workspaceInputFingerprintWith> = workspaceInputFingerprintWith.bind(undefined, createHash);
export const resolveWorkspacePatterns: BoundOperation<typeof resolveWorkspacePatternsWith> = resolveWorkspacePatternsWith.bind(undefined, fs);
