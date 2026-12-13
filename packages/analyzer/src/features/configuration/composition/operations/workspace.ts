import type { BoundOperation } from "#src/features/configuration/composition/operations/operation.types.js";
import { detectRepositoryLayoutWith, workspacePackageDirectories } from "#src/features/configuration/infrastructure/files/repository-layout.js";

export const detectRepositoryLayout: BoundOperation<typeof detectRepositoryLayoutWith> = detectRepositoryLayoutWith.bind(undefined, workspacePackageDirectories);
