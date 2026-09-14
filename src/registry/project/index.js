import { circularDependencies } from "#src/registry/project/circular-dependencies.js";
import { duplicateExports } from "#src/registry/project/duplicate-exports.js";
import { typeCheck } from "#src/registry/project/typecheck.js";
import { unresolvedImports } from "#src/registry/project/unresolved-imports.js";
import { sourceDirectory } from "#src/registry/project/source-directory.js";
import { unlistedDependencies } from "#src/registry/project/unlisted-dependencies.js";
import { unusedDependencies } from "#src/registry/project/unused-dependencies.js";
import { unusedDevDependencies } from "#src/registry/project/unused-dev-dependencies.js";
import { unusedEnumMembers } from "#src/registry/project/unused-enum-members.js";
import { unusedExports } from "#src/registry/project/unused-exports.js";
import { unusedFiles } from "#src/registry/project/unused-files.js";
import { unusedTypes } from "#src/registry/project/unused-types.js";

export const projectMessages = {
  typeCheck,
  unusedFiles,
  unusedExports,
  unusedTypes,
  unusedEnumMembers,
  duplicateExports,
  unusedDependencies,
  unusedDevDependencies,
  unlistedDependencies,
  unresolvedImports,
  circularDependencies,
  sourceDirectory,
};
