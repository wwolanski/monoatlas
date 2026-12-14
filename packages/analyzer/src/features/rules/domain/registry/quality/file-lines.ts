import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { closedParametersSchema } from "#src/features/rules/domain/registry/parameter-schemas.js";

const parametersSchema = closedParametersSchema({
  maxLines: { type: "integer", minimum: 1 },
}, ["maxLines"]);

export const fileLines = defineMessage({
  code: "QUALITY-001",
  parametersSchema,
  summary: "Code files above the configured line threshold require a responsibility review.",
  diagnosticSummary: "Review the responsibilities in this file because it exceeds the configured line threshold.",
  reason:
    "The configured threshold is a review trigger, not proof that the file has multiple responsibilities. A file with unrelated concerns may be harder to navigate and change safely.",
  fix: "Split the file only if separating independent responsibilities improves cohesion or maintainability. If the file has one cohesive responsibility, keep it together and document a QUALITY-001 exception for this path.",
  capability: "code.file.lines",
  certainty: "heuristic",
  provider: "monoatlas",
  tags: ["quality"],
  defaultSeverity: "warning",
  configuration: {
    architecture: {
      status: "unmapped", effects: [],
      reason: "This heuristic reviews file size using the configured line threshold and traversal exclusions; it does not depend on an architecture decision or spatial policy effect.",
    },
    optionsSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        maxLines: {
          type: "integer",
          minimum: 1,
          default: 999,
          description: "Physical line count above which a code file is reported for responsibility review.",
        },
      },
    },
    examples: [
      {
        description: "Use a stricter warning threshold",
        config: { enabled: true, severity: "warning", exceptions: [], options: { maxLines: 500 } },
      },
    ],
  },
  executors: [
    {
      provider: "monoatlas",
      integration: "native",
      rule: "file-lines",
    },
  ],
});
