import { defineMessage } from "#src/registry/define-message.js";

export const crossModuleDeepImport = defineMessage({
  code: "ARCH-007",
  summary: "Cross-module deep import is forbidden.",
  reason: "Other modules may access this module only through its public API.",
  fix: "Import the required symbol from the target module root entry point (index.ts). If it is not exported there, decide whether it should become part of the module's public API.",
  capability: "code.architecture.public-entrypoint-only",
  certainty: "deterministic",
  tags: ["architecture", "boundaries", "imports", "public-api"],
  defaultSeverity: "error",
  configuration: {
    optionsSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        entrypoints: {
          type: "array",
          minItems: 1,
          uniqueItems: true,
          items: { type: "string", minLength: 1 },
          description:
            "Module-relative public entrypoint paths. Defaults to supported index source files.",
        },
        allowMirroredTestInternals: {
          type: "boolean",
          description:
            "Treat <paths.tests>/<feature>/** as internal to the matching feature while preserving boundaries to every other feature.",
        },
      },
    },
    examples: [
      {
        description:
          "Allow white-box tests in directories that mirror feature names",
        config: {
          options: { allowMirroredTestInternals: true },
        },
      },
    ],
  },
  executors: [
    {
      provider: "repoatlas",
      integration: "custom-eslint-rule",
      rule: "local/public-entrypoint-only",
      file: "src/eslint-rules/public-entrypoint-only.js",
    },
  ],
});
