import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const uiLocalState = defineMessage({
  code: "ARCH-032",
  summary: "React local state must follow the selected UI component and presentation hook policy.",
  reason: "Local component state, presentation hook state and shared state runtimes have different owners. Static checks follow React imports, aliases and static ESM re-exports; arbitrary wrappers and the size or meaning of state require review.",
  configuration: { architecture: { status: "declared", effects: ["ui-local-state"], reason: "This rule enforces the selected ownership boundary for React local state." } },
  fix: "Keep local interaction state in its owning UI component, or in a presentation hook when that policy allows it. Shared React state belongs to its declared runtime; Zustand providers may retain a lazily initialized store from their own store boundary without a React setter.",
  capability: "architecture.ui.local-state",
  certainty: "static-approximation",
  tags: ["architecture", "ui", "state", "react"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/ui-local-state", file: "src/infrastructure/eslint/rules/architecture/ui-local-state.js" }],
});
