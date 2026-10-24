import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const singleConsumerType = defineMessage({
  code: "TYPE-004",
  summary: 'Type declaration "{{name}}" has only one concrete consumer file.',
  reason:
    "A type owned by one implementation should stay beside that implementation instead of creating a remote contract.",
  details: ["Consumer: {{consumer}}"],
  fix: 'Move "{{name}}" next to its sole consumer and keep it non-exported.',
  executors: [
    {
      provider: "repoatlas",
      integration: "repository-check",
      rule: "type-locality",
      file: "src/infrastructure/repository/check-type-locality.mjs",
    },
  ],
});
