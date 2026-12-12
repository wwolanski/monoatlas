import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { decisionParameters } from "#src/features/rules/domain/registry/parameter-schemas.js";

export const uiModelPlacement = defineMessage({
  code: "PLACEMENT-002",
  parametersSchema: decisionParameters("placement", "mappers", "formatters"),
  subject: "responsibility-location",
  summary: "Presentation models, mappers and formatters must be placed in their selected locations.",
  diagnosticSummary: "Presentation models, mappers and formatters must follow their selected locations.",
  reason: "Dedicated directories and conventional .model, .mapper and .formatter files identify presentation responsibilities independently of seed examples. Arbitrary helper semantics require review.",
  configuration: { architecture: { status: "declared", effects: ["ui-model-placement"], reason: "Resolved model, mapper and formatter decisions select the owning presentation boundaries." } },
  fix: "Move this helper to the location selected for its responsibility. Keep presentation data and transformations in model code, and React integration in the UI hooks boundary.",
  capability: "architecture.ui.model-placement",
  certainty: "static-approximation",
  tags: ["architecture", "ui"],
  executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/ui-model-placement", file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/ui-model-placement.js" }],
});
