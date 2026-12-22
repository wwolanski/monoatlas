import { withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleDefinition } from "#src/features/rules/domain/registry/model.types.js";
import { doubleAssertion } from "#src/features/rules/domain/registry/typescript/double-assertion.js";
import { noFloatingPromises } from "#src/features/rules/domain/registry/typescript/no-floating-promises.js";
import { misusedPromiseMessages } from "#src/features/rules/domain/registry/typescript/no-misused-promises.js";
import { switchExhaustiveness } from "#src/features/rules/domain/registry/typescript/switch-exhaustiveness.js";

const typescriptInputs = [
  {
    path: "typescript.manifest",
    role: "scope",
    description: "Globs selecting files for TypeScript ESLint rules.",
  },
  {
    path: "typescript.lintProject",
    role: "analysis-project",
    description: "Selects the TypeScript project that provides parser services for type-aware ESLint rules.",
  },
  {
    path: "typescript.projects",
    role: "analysis-project",
    description: "Provides the configured project set from which the lint project is derived when no explicit lintProject is set.",
  },
  {
    path: "paths.tsconfig",
    role: "analysis-project",
    description: "Provides the fallback TypeScript project when no TypeScript projects or lintProject override is configured.",
  },
];

const configured = (definition: RuleDefinition) =>
  withProjectionLimitation(withConfigurationInputs(definition, typescriptInputs),
    "This rule checks a specific TypeScript assertion or Promise operation in the configured source and type-aware project scope. It is independent of optional architecture decisions and has no spatial policy projection.");

export const typescriptMessages = {
  doubleAssertion: configured(doubleAssertion),
  noFloatingPromises: configured(noFloatingPromises),
  switchExhaustiveness: withConfigurationInputs(switchExhaustiveness, typescriptInputs),
  ...Object.fromEntries(Object.entries(misusedPromiseMessages).map(([key, definition]) => [key, configured(definition)])),
};
