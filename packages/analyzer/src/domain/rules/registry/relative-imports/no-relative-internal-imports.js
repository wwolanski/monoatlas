import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const noRelativeInternalImports = defineMessage({
  code: "IMPORT-002",
  summary:
    "Internal imports in the configured source scope must not use relative module specifiers.",
  reason:
    'Specifier "{{specifier}}" must use the canonical "{{canonicalAlias}}" alias.',
  fix:
    'Replace the relative specifier with the equivalent "{{canonicalAlias}}..." path.',
  capability: "code.imports.canonical-internal-alias",
  certainty: "deterministic",
  provider: "repoatlas",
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
            "Whether relative imports are forbidden everywhere in scope or allowed inside one configured feature module.",
        },
      },
    },
    examples: [
      {
        description: "Check two alias-backed source roots",
        config: {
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
      provider: "repoatlas",
      integration: "custom-eslint-rule",
      rule: "internal-import-alias/no-relative-imports",
      file: "src/infrastructure/eslint/rules/relative-imports/no-relative-internal-imports.js",
    },
  ],
});
