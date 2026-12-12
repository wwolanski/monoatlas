import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { closedParametersSchema } from "#src/features/rules/domain/registry/parameter-schemas.js";

const parametersSchema = closedParametersSchema({
  canonicalAlias: { type: "string", minLength: 1 },
  files: {
    type: "array",
    items: {
      type: "string",
      minLength: 1,
      pattern: "^(?![!/]|[A-Za-z]:/)(?!.*(?:^|/)\\.\\.(?:/|$)).+",
    },
  },
  relativePolicy: {
    type: "string",
    enum: ["forbid-all", "allow-within-module"],
  },
}, ["relativePolicy"]);

export const noRelativeInternalImports = defineMessage({
  code: "IMPORT-002",
  parametersSchema,
  summary:
    "Internal imports in the configured scope must use the canonical alias, except where same-module relative imports are allowed.",
  reason:
    'Specifier "{{specifier}}" addresses a configured internal source file relatively; the canonical "{{canonicalAlias}}" alias keeps internal paths stable across file moves.',
  fix:
    'Replace the relative specifier with the equivalent "{{canonicalAlias}}..." path.',
  capability: "code.imports.canonical-internal-alias",
  certainty: "deterministic",
  provider: "monoatlas",
  tags: ["imports", "architecture"],
  defaultSeverity: "error",
  configuration: {
    optionsSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        canonicalAlias: {
          type: "string",
          minLength: 1,
          pattern: "^(?!\\s*$)(?!\\.{1,2}(?:/|$))(?!/).+",
          "x-defaultFrom": "alias",
          description:
            'Non-relative alias used in diagnostics, for example "@" or "#src".',
        },
        files: {
          type: "array",
          minItems: 1,
          uniqueItems: true,
          items: {
            type: "string",
            minLength: 1,
            pattern:
              "^(?![!/]|[A-Za-z]:/)(?!.*(?:^|/)\\.\\.(?:/|$)).+",
          },
          "x-defaultFrom": "paths.source",
          description:
            "Repository-relative globs defining files addressable through the canonical alias.",
        },
        relativePolicy: {
          type: "string",
          enum: ["forbid-all", "allow-within-module"],
          default: "forbid-all",
          description:
            "Whether relative imports are forbidden throughout the configured scope or allowed when source and target belong to the same configured module.",
        },
      },
    },
    examples: [
      {
        description: "Check two alias-backed source roots",
        config: {
          enabled: true,
          severity: "error",
          options: {
            canonicalAlias: "@",
            relativePolicy: "allow-within-module",
            files: [
              "apps/web/src/**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}",
              "packages/ui/src/**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}",
            ],
          },
          exceptions: ["apps/web/src/generated/**"],
        },
      },
    ],
  },
  executors: [
    {
      provider: "monoatlas",
      integration: "custom-eslint-rule",
      rule: "internal-import-alias/no-relative-imports",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/relative-imports/no-relative-internal-imports.js",
    },
  ],
});
