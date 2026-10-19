import { defineMessage } from "#src/registry/define-message.js";

export const selfPublicEntrypointImport = defineMessage({
  code: "ARCH-020",
  summary: "Module code must not import through its own public entrypoint.",
  reason:
    "Public entrypoints are boundaries for external consumers; internal self-imports add indirection and increase cycle risk.",
  fix:
    "Import the symbol directly from its internal source using the active canonical import-path policy.",
  capability: "code.architecture.no-self-public-entrypoint-import",
  certainty: "deterministic",
  provider: "repoatlas",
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
      },
    },
    examples: [
      {
        description: "Recognize runtime, test, and server public entrypoints",
        config: {
          options: {
            entrypoints: ["index.ts", "testing.ts", "server.ts"],
          },
          exceptions: ["src/features/*/__contract__/public-api.test.ts"],
        },
      },
    ],
  },
  executors: [
    {
      provider: "repoatlas",
      integration: "custom-eslint-rule",
      rule: "local/no-self-public-entrypoint-import",
      file: "src/eslint-rules/architecture/no-self-public-entrypoint-import.js",
    },
  ],
});
