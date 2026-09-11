import { defineMessage } from "../define-message.js";

export const missingExtension = defineMessage({
  summary: "Relative import must include its emitted file extension.",
  executors: [
    {
      kind: "custom-eslint-rule",
      rule: "relative-import-extension/require-extension",
      file: "src/eslint-rules/relative-import-extension.js",
    },
  ],
});
