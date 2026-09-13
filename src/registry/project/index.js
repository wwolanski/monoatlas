import { circularDependencies } from "./circular-dependencies.js";
import { duplicateExports } from "./duplicate-exports.js";
import { typeCheck } from "./typecheck.js";
import { unresolvedImports } from "./unresolved-imports.js";
import { unlistedDependencies } from "./unlisted-dependencies.js";
import { unusedDependencies } from "./unused-dependencies.js";
import { unusedDevDependencies } from "./unused-dev-dependencies.js";
import { unusedEnumMembers } from "./unused-enum-members.js";
import { unusedExports } from "./unused-exports.js";
import { unusedFiles } from "./unused-files.js";
import { unusedTypes } from "./unused-types.js";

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
};
