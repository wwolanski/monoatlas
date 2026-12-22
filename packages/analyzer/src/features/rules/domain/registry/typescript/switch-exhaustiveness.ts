import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { closedParametersSchema } from "#src/features/rules/domain/registry/parameter-schemas.js";

const parametersSchema = closedParametersSchema({
  decision: { type: "object" },
  scope: {
    type: "array",
    items: {
      type: "object",
      required: ["owner", "paths"],
      properties: {
        owner: { type: "string", minLength: 1 },
        paths: { type: "array", items: { type: "string", minLength: 1 } },
        excludedPaths: { type: "array", items: { type: "string", minLength: 1 } },
      },
      additionalProperties: false,
    },
  },
});

export const switchExhaustiveness = defineMessage({
  code: "TYPESCRIPT-008",
  subject: "source-code",
  summary: "Typed switches over finite unions must handle every union member explicitly.",
  reason: "An unhandled union member can silently select a generic default branch after the type gains a new variant.",
  fix: "Add an explicit case for each missing union member; a default branch may remain after the union is exhaustive.",
  details: ["Uses the upstream type-aware switch exhaustiveness rule with default treated as non-exhaustive for unions. Files without a resolved owner TypeScript project have no typed coverage."],
  parametersSchema,
  configuration: {
    architecture: {
      status: "declared",
      effects: ["typed-switch-exhaustiveness"],
      reason: "This optional typed lint requirement is selected independently by the TypeScript owner.",
    },
    inputs: [
      { path: "architecture.decisions.typed-switch-exhaustiveness", role: "requirement-activation", description: "Selects this TypeScript rule for the owning production source scope." },
      { path: "typescript.manifest", role: "scope", description: "Selects TypeScript source files where the rule is evaluated." },
      { path: "typescript.lintProject / typescript.projects / paths.tsconfig", role: "analysis-project", description: "Must resolve an unambiguous TypeScript project providing type-aware parser services." },
    ],
  },
  capability: "code.typescript.switch-exhaustiveness",
  certainty: "static-approximation",
  defaultSeverity: "error",
  tags: ["typescript", "type-aware", "switch"],
  executors: [{
    provider: "oxlint",
    integration: "native",
    rule: "typescript/switch-exhaustiveness-check",
    file: "src/features/analysis/infrastructure/eslint/workspace-client-lint.js",
  }, {
    provider: "typescript-eslint",
    integration: "eslint-plugin",
    rule: "@typescript-eslint/switch-exhaustiveness-check",
    file: "src/features/analysis/infrastructure/eslint/workspace-client-lint.js",
  }],
});
