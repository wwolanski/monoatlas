import type { detectRepositoryLayout } from "#src/features/configuration/workspace.js";
import type { discoverPackageSourceEntrypoints } from "#src/features/repository/typescript.js";

export type Layout = ReturnType<typeof detectRepositoryLayout> & {
  packagePolicy?: NonNullable<Parameters<typeof discoverPackageSourceEntrypoints>[1]>["packagePolicy"];
  excludedKnipWorkspaces?: readonly string[];
};
