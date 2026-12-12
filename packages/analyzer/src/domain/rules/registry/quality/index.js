import { withConfigurationInputs } from "#src/domain/rules/registry/define-message.js";
import { suppressionJustification } from "#src/domain/rules/registry/operation-contracts.js";
import { fileLines } from "#src/domain/rules/registry/quality/file-lines.js";
import { noControlRegex } from "#src/domain/rules/registry/quality/no-control-regex.js";

export const qualityMessages = {
  suppressionJustification,
  fileLines: withConfigurationInputs(fileLines, [
    {
      path: "ignores",
      role: "exclusion",
      description: "Repository-wide glob patterns skipped during file traversal.",
    },
  ]),
  noControlRegex,
};
