import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const singleConsumerType = defineMessage({
  code: "TYPE-004",
  summary: 'Type declaration "{{name}}" has only one concrete consumer file.',
  reason:
    "A non-public implementation type used by only one production file belongs beside that consumer. Recognized application ports and named types in their signatures retain their architectural ownership within the declared ports boundary.",
  details: ["Consumer: {{consumer}}"],
  fix: 'Move "{{name}}" into its sole consumer file and keep it local there. Keep recognized ports and their signature types in the owning application ports boundary; they do not require additional annotations or public exports to increase the consumer count.',
  executors: [
    {
      provider: "repoatlas",
      integration: "repository-check",
      rule: "type-locality",
      file: "src/infrastructure/repository/type-locality.mjs",
    },
  ],
});
