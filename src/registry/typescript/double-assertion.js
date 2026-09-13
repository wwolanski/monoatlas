import { defineMessage } from "../define-message.js";

export const doubleAssertion = defineMessage({
  code: "TYPE-005",
  summary: "Double TypeScript assertions bypass validated boundaries.",
  executors: [
    {
      kind: "eslint-core",
      rule: "no-restricted-syntax",
      file: "eslint.config.js",
    },
  ],
});
