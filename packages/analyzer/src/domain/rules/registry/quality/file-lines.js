import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const fileLines = defineMessage({
  code: "QUALITY-001",
  summary: "Assess whether the file should be split or explicitly excepted.",
  reason:
    "A large file may contain multiple responsibilities; if it is cohesive, document a QUALITY-001 exception instead of splitting it artificially.",
  capability: "code.file.lines",
  certainty: "heuristic",
  provider: "repoatlas",
  tags: ["quality"],
  defaultSeverity: "warning",
  configuration: {
    optionsSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        maxLines: {
          type: "integer",
          minimum: 1,
          default: 999,
          description: "Maximum allowed number of physical lines in a code file.",
        },
      },
    },
    examples: [
      {
        description: "Use a stricter warning threshold",
        config: { severity: "warning", options: { maxLines: 500 } },
      },
    ],
  },
  executors: [
    {
      provider: "repoatlas",
      integration: "native",
      rule: "file-lines",
    },
  ],
});
