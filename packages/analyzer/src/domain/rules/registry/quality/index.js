import { withConfigurationInputs } from "#src/domain/rules/registry/define-message.js";
import { fileLines } from "#src/domain/rules/registry/quality/file-lines.js";
import { noControlRegex } from "#src/domain/rules/registry/quality/no-control-regex.js";

export const qualityMessages = {
  fileLines: withConfigurationInputs(fileLines, [
    {
      path: "ignores",
      role: "exclusion",
      description: "Repository-wide glob patterns skipped during file traversal.",
    },
  ]),
  noControlRegex,
};
