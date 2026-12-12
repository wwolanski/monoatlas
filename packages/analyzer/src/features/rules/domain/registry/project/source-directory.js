import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { closedParametersSchema } from "#src/features/rules/domain/registry/parameter-schemas.js";

const parametersSchema = closedParametersSchema({
  directory: { type: "string", minLength: 1 },
}, []);

export const sourceDirectory = defineMessage({
  code: "STRUCTURE-001",
  parametersSchema,
  summary: "The configured source directory must exist.",
  reason:
    "A stable source root makes repository layout and tool scopes predictable.",
  fix: "Create the directory or configure rules.STRUCTURE-001.options.directory.",
  capability: "repository.structure.source-directory",
  certainty: "deterministic",
  provider: "monoatlas",
  tags: ["repository-structure"],
  defaultSeverity: "error",
  configuration: {
    optionsSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        directory: {
          type: "string",
          minLength: 1,
          pattern:
            "^(?![!/]|[A-Za-z]:/)(?!.*(?:^|/)\\.\\.(?:/|$))[^?*\\[\\]{}]+$",
          "x-defaultFrom": "paths.source",
          description:
            "Repository-relative directory that must exist; glob patterns are not accepted.",
        },
      },
    },
    examples: [
      {
        description: "Require a root-level src directory",
        config: { enabled: true, severity: "error", exceptions: [], options: { directory: "src" } },
      },
    ],
  },
  executors: [
    {
      provider: "monoatlas",
      integration: "native",
      rule: "source-directory",
      file: "src/features/analysis/infrastructure/adapters/out/checks/source-directory.js",
    },
  ],
});
