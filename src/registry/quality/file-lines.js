import { defineMessage } from "../define-message.js";

export const fileLines = defineMessage({
  code: "QUALITY-001",
  summary: "Assess whether the file should be split or explicitly excepted.",
  reason:
    "A large file may contain multiple responsibilities; if it is cohesive, document a QUALITY-001 exception instead of splitting it artificially.",
  capability: "code.file.lines",
  certainty: "heuristic",
  provider: "repoatlas-native",
  tags: ["quality"],
  defaultSeverity: "warning",
  executors: [
    {
      kind: "provider-adapter",
      provider: "repoatlas-native",
      rule: "file-lines",
    },
  ],
});
