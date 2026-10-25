import { doubleAssertion } from "#src/domain/rules/registry/typescript/double-assertion.js";
import { noFloatingPromises } from "#src/domain/rules/registry/typescript/no-floating-promises.js";
import { misusedPromiseMessages } from "#src/domain/rules/registry/typescript/no-misused-promises.js";
import { withConfigurationInputs } from "#src/domain/rules/registry/define-message.js";
import { withProjectionLimitation } from "#src/domain/rules/registry/architecture-metadata.js";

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
  withProjectionLimitation(withConfigurationInputs(definition, typescriptInputs),
    "This rule checks a specific TypeScript assertion or Promise operation in the configured source and type-aware project scope. It is independent of optional architecture decisions and has no spatial policy projection.");

export const typescriptMessages = {
  doubleAssertion: configured(doubleAssertion),
  noFloatingPromises: configured(noFloatingPromises),
  ...Object.fromEntries(Object.entries(misusedPromiseMessages).map(([key, definition]) => [key, configured(definition)])),
};
