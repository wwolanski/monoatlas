import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { closedParametersSchema } from "#src/features/rules/domain/registry/parameter-schemas.js";

const parametersSchema = closedParametersSchema({
  extensionMap: {
    type: "object",
    additionalProperties: { type: "string", pattern: "^\\.[A-Za-z0-9]+$" },
  },
  assetExtensions: { const: "preserve" },
}, []);

export const missingExtension = defineMessage({
  code: "IMPORT-001",
  parametersSchema,
  summary: "A local code specifier must include its emitted extension unless its TypeScript project allows source extensions.",
  reason:
    "The source extension can differ from the emitted runtime extension. Naming the emitted extension lets runtime module resolution follow the actual output file, including explicit index entrypoints. A selected TypeScript program with allowImportingTsExtensions explicitly enabled may instead use the resolved TypeScript source extension.",
  fix:
    "Use the configured emitted extension for the resolved local source file unless the selected TypeScript project enables allowImportingTsExtensions; if the target is an index file, include its index path explicitly. Keep an explicit extension on an unresolved local specifier while correcting its target.",
  capability: "code.imports.explicit-local-module-extension",
  certainty: "deterministic",
  provider: "monoatlas",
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
      provider: "monoatlas",
      integration: "custom-eslint-rule",
      rule: "relative-import-extension/require-extension",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/relative-imports/relative-import-extension.js",
    },
  ],
});
