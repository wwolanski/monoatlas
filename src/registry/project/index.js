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
import { withConfigurationInputs } from "#src/registry/define-message.js";

const knipInputs = [
  {
    path: "tools.knip.config",
    role: "provider-config",
    description: "Knip configuration defining entry points and project analysis.",
  },
  {
    path: "tools.knip.project",
    role: "analysis-project",
    description: "TypeScript project passed explicitly to Knip.",
  },
  {
    path: "tools.knip.directory",
    role: "working-directory",
    description: "Optional package directory from which Knip resolves dependencies.",
  },
];
const typecheckInputs = [
  {
    path: "tools.typecheck.enabled",
    role: "provider-toggle",
    description: "Enables the TypeScript typecheck provider.",
  },
  {
    path: "tools.typecheck.project",
    role: "analysis-project",
    description: "TypeScript project checked by this rule.",
  },
  {
    path: "paths.tsconfig",
    role: "default-source",
    description: "Default value inherited by tools.typecheck.project.",
  },
];
const sourceDirectoryInputs = [
  {
    path: "paths.source",
    role: "default-source",
    description: "Default directory checked when options.directory is omitted.",
  },
];
const knipConfigured = (definition) =>
  withConfigurationInputs(definition, knipInputs);

export const projectMessages = {
  typeCheck: withConfigurationInputs(typeCheck, typecheckInputs),
  unusedFiles: knipConfigured(unusedFiles),
  unusedExports: knipConfigured(unusedExports),
  unusedTypes: knipConfigured(unusedTypes),
  unusedEnumMembers: knipConfigured(unusedEnumMembers),
  duplicateExports: knipConfigured(duplicateExports),
  unusedDependencies: knipConfigured(unusedDependencies),
  unusedDevDependencies: knipConfigured(unusedDevDependencies),
  unlistedDependencies: knipConfigured(unlistedDependencies),
  unresolvedImports: knipConfigured(unresolvedImports),
  circularDependencies: knipConfigured(circularDependencies),
  sourceDirectory: withConfigurationInputs(
    sourceDirectory,
    sourceDirectoryInputs,
  ),
};
