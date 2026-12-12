import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const singleConsumerType = defineMessage({
  code: "TYPE-004",
  summary: "Non-public single-consumer types must stay local to their owner.",
  diagnosticSummary:
    'Single-consumer type declaration "{{name}}" must stay local to its owner.',
  reason:
    "A non-public implementation type used by only one production file belongs beside that consumer, either in its source or its same-directory, matching <consumer>.types.ts companion. Named members of a shared or public contract stay with that contract in the same dedicated type file. Recognized application ports and named types in their signatures retain their architectural ownership within the declared ports boundary.",
  details: ["Consumer: {{consumer}}"],
  fix: 'Place "{{name}}" in its sole consumer file or its same-directory, matching <consumer>.types.ts companion. Keep named signature members with their shared/public contract in the same dedicated type file, and recognized ports and their signature types in the owning application ports boundary. Preserve named types without adding dummy consumers, annotations, or public exports.',
  executors: [
    {
      provider: "monoatlas",
      integration: "repository-check",
      rule: "type-locality",
      file: "src/features/repository/infrastructure/adapters/out/type-locality.mjs",
    },
  ],
});
