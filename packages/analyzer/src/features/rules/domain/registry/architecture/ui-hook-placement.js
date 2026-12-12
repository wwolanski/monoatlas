import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { decisionParameters } from "#src/features/rules/domain/registry/parameter-schemas.js";

export const uiHookPlacement = defineMessage({
  code: "PLACEMENT-001",
  parametersSchema: decisionParameters("placement", "model"),
  subject: "responsibility-location",
  summary: "Recognized presentation hooks must be placed in the feature's ui/hooks directory.",
  diagnosticSummary: "Recognized presentation hooks belong in the feature's ui/hooks directory.",
  reason: "A dedicated hook directory gives presentation hooks a predictable home while keeping state bindings in their named state folders.",
  configuration: { architecture: { status: "declared", effects: ["ui-hook-placement"], reason: "This rule enforces the feature UI hooks directory for presentation hooks." } },
  fix: "Move this custom presentation hook into the feature's ui/hooks directory. Keep shared state bindings in their named state folders.",
  capability: "architecture.ui.hook-placement",
  certainty: "deterministic",
  tags: ["architecture", "ui", "hooks"],
  executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/ui-hook-placement", file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/ui-hook-placement.js" }],
});
