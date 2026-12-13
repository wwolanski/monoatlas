import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { closedParametersSchema } from "#src/features/rules/domain/registry/parameter-schemas.js";

const parametersSchema = closedParametersSchema({
  entrypoints: {
    type: "array",
    items: { type: "string", minLength: 1 },
  },
}, []);

export const crossModuleDeepImport = defineMessage({
  code: "BOUNDARY-007",
  parametersSchema,
  subject: "dependency-edge",
  summary: "Modules must import other modules only through their public entrypoints.",
  diagnosticSummary: "Cross-module deep import is forbidden.",
  reason: "Other modules may access this module only through its public API.",
  fix: "Import the required symbol from the target module's configured public entrypoint ({{entrypoint}}). If it is not exported there, decide whether it should become part of the module's public API.",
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
            "Concrete module-relative public entrypoint file paths. Defaults to supported index source files.",
        },
      },
    },
  },
  executors: [
    {
      provider: "monoatlas",
      integration: "custom-eslint-rule",
      rule: "local/public-entrypoint-only",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/public-entrypoint-only.js",
    },
  ],
});
