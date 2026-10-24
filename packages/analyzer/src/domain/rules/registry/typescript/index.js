import { doubleAssertion } from "#src/domain/rules/registry/typescript/double-assertion.js";
import { noFloatingPromises } from "#src/domain/rules/registry/typescript/no-floating-promises.js";
import { noMisusedPromises } from "#src/domain/rules/registry/typescript/no-misused-promises.js";
import { withConfigurationInputs } from "#src/domain/rules/registry/define-message.js";

const typescriptInputs = [
  {
    path: "typescript.manifest",
    role: "scope",
    description: "Globs selecting files for TypeScript ESLint rules.",
  },
  {
    path: "paths.tsconfig",
    role: "analysis-project",
    description: "TypeScript project used for type-aware rules when configured.",
  },
];

const configured = (definition) =>
  withConfigurationInputs(definition, typescriptInputs);

export const typescriptMessages = {
  doubleAssertion: configured(doubleAssertion),
  noFloatingPromises: configured(noFloatingPromises),
  noMisusedPromises: configured(noMisusedPromises),
};
