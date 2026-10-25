import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const singleConsumerType = defineMessage({
  code: "TYPE-004",
  summary: 'Type declaration "{{name}}" has only one concrete consumer file.',
  reason:
    "A non-public contract used by only one production file has no cross-file sharing need. Keeping it beside its sole consumer makes its ownership and change boundary clear.",
  details: ["Consumer: {{consumer}}"],
  fix: 'Move "{{name}}" into its sole consumer file and keep it local there; retain a dedicated shared type file when the contract has multiple real consumers or is intentionally public.',
  executors: [
    {
      provider: "repoatlas",
      integration: "repository-check",
      rule: "type-locality",
      file: "src/infrastructure/repository/check-type-locality.mjs",
    },
  ],
});
