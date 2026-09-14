import { defineMessage } from "#src/registry/define-message.js";

export const missingExtension = defineMessage({
  code: "IMPORT-001",
  summary: "Relative import must include its emitted file extension.",
  executors: [
    {
      provider: "repoatlas",
      integration: "custom-eslint-rule",
      rule: "relative-import-extension/require-extension",
      file: "src/eslint-rules/relative-import-extension.js",
    },
  ],
});
