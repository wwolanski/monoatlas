import { fileLines } from "#src/registry/quality/file-lines.js";
import { withConfigurationInputs } from "#src/registry/define-message.js";

export const qualityMessages = {
  fileLines: withConfigurationInputs(fileLines, [
    {
      path: "ignores",
      role: "exclusion",
      description: "Repository-wide glob patterns skipped during file traversal.",
    },
  ]),
};
