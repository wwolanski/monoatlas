import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const missingExtension = defineMessage({
  code: "IMPORT-001",
  summary: "Local module specifier must include its emitted file extension.",
  reason:
    "Explicit local module addresses make runtime resolution and dependency graphs predictable.",
  fix:
    "Use the configured runtime extension for the resolved local source file and name an index entrypoint explicitly.",
  capability: "code.imports.explicit-local-module-extension",
  certainty: "deterministic",
  provider: "repoatlas",
  tags: ["imports", "resolution"],
  defaultSeverity: "error",
  configuration: {
    optionsSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        extensionMap: {
          type: "object",
          minProperties: 1,
          additionalProperties: { type: "string", pattern: "^\\.[A-Za-z0-9]+$" },
          propertyNames: { pattern: "^\\.[A-Za-z0-9]+$" },
          description:
            "Mapping from source-file extensions to extensions used in module specifiers.",
        },
        assetExtensions: {
          const: "preserve",
          description: "Keep explicit non-code asset extensions unchanged.",
        },
      },
    },
  },
  executors: [
    {
      provider: "repoatlas",
      integration: "custom-eslint-rule",
      rule: "relative-import-extension/require-extension",
      file: "src/infrastructure/eslint/rules/relative-imports/relative-import-extension.js",
    },
  ],
});
