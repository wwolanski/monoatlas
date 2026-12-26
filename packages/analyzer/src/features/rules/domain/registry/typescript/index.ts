import { withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleDefinition } from "#src/features/rules/domain/registry/model.types.js";
import { sourceLintRule } from "#src/features/rules/domain/registry/source-lint.js";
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
  unsafeAdapterAssertion: sourceLintRule({
    code: "TYPESCRIPT-011", rule: "typescript/no-unsafe-type-assertion",
    summary: "Validate data before narrowing its type in a boundary adapter.",
    reason: "An unchecked assertion can pass malformed data to the application as a trusted value.",
    fix: "Assign the input to an unknown variable and validate it with a guard or schema. Return the narrowed value without chaining assertions (TYPESCRIPT-003).",
    input: "architecture.extensions.ports-and-adapters",
    limit: "Requires an active adapter boundary and an unambiguous owner TypeScript project. Widening and assertions to any are outside this narrowing check.",
  }),
  returnAwait: sourceLintRule({
    code: "TYPESCRIPT-009", rule: "typescript/return-await",
    summary: "Await a returned promise when local error handling depends on its settlement.",
    reason: "A later rejection can bypass the local catch or settle after finally releases a resource.",
    fix: "Await the returned promise inside the protected region. In a conditional return, await only the promise branch. Verify rejection and cleanup paths.",
    limit: "Checks missing awaits in error-handling contexts with an unambiguous owner TypeScript project. Ordinary returns and redundant awaits on non-promises are outside scope.",
    input: "typescript.projects",
  }),
  unknownRejection: sourceLintRule({
    code: "TYPESCRIPT-010", rule: "typescript/use-unknown-in-catch-callback-variable",
    summary: "Treat a promise rejection argument as unknown.",
    reason: "A promise can reject with any value, including values without an error message.",
    fix: "Annotate the rejection callback parameter as unknown and narrow it before reading properties.",
    limit: "Requires a recognized promise in the owner TypeScript project. Ordinary catch blocks and unrelated methods named catch are outside scope.",
    input: "typescript.projects",
  }),
  doubleAssertion: configured(doubleAssertion),
  noFloatingPromises: configured(noFloatingPromises),
  switchExhaustiveness: withConfigurationInputs(switchExhaustiveness, typescriptInputs),
  ...Object.fromEntries(Object.entries(misusedPromiseMessages).map(([key, definition]) => [key, configured(definition)])),
};
