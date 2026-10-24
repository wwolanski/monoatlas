import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const stateAccess = defineMessage({
  code: "ARCH-030",
  summary: "State consumers must respect owner, binding, selector, runtime and write boundaries.",
  reason: "Value imports in state bindings belong to one repository or feature scope and state owner; type-only dependencies remain outside these runtime controls. Separate selector layouts require recognized Zustand useStore subscriptions to use selectors from that owner's selector boundary; named actions keep recognized raw writes in the store. Arbitrary wrapper and React helper semantics require review.",
  fix: "Consume shared state through its owning UI binding and named actions. With separate selectors, pass the owner's named selector to useStore; React bindings should use that boundary for derived reads too. Keep context and type imports where they belong, without dummy imports. Mount providers from composition.",
  capability: "architecture.state.access",
  certainty: "deterministic",
  tags: ["architecture", "state"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/state-access", file: "src/infrastructure/eslint/rules/architecture/state-access.js" }],
});
