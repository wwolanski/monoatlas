import { defineMessage } from "#src/registry/define-message.js";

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
  executors: [
    {
      provider: "repoatlas",
      integration: "native",
      rule: "file-lines",
    },
  ],
});
