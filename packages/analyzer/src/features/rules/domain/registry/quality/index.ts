import { withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";
import { suppressionJustification } from "#src/features/rules/domain/registry/operation-contracts.js";
import { fileLines } from "#src/features/rules/domain/registry/quality/file-lines.js";
import { noControlRegex } from "#src/features/rules/domain/registry/quality/no-control-regex.js";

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
