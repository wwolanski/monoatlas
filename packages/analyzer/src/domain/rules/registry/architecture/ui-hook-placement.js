import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const uiHookPlacement = defineMessage({
  code: "ARCH-031",
  summary: "Recognized presentation hooks must follow the selected UI hook placement.",
  reason: "A predictable hook boundary keeps presentation-specific state and subscriptions close to their owning components or in the declared UI hook area.",
  configuration: { architecture: { status: "declared", effects: ["ui-hook-placement"], reason: "This rule enforces the selected location for presentation hooks." } },
  fix: "Move this custom hook beside its owning UI component or into the selected feature UI hooks directory. Keep shared state bindings in their named state folders.",
  capability: "architecture.ui.hook-placement",
  certainty: "deterministic",
  tags: ["architecture", "ui", "hooks"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/ui-hook-placement", file: "src/infrastructure/eslint/rules/architecture/ui-hook-placement.js" }],
});
