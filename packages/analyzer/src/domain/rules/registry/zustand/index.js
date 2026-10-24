import { defineMessage } from "#src/domain/rules/registry/define-message.js";

const zustandSelected = defineMessage({
  code: "ZUSTAND-001",
  summary: "Recognized Zustand subscriptions must select the state values their consumer needs.",
  reason: "A whole-store subscription rerenders for every store update. Static checks recognize imported Zustand APIs and local bound hooks, not arbitrary wrappers or re-exported hook semantics.",
  fix: "Pass a selector that returns the required state value. For vanilla useStore, pass the store API first and the selector second.",
  capability: "architecture.state.zustand.selected",
  certainty: "static-approximation",
  tags: ["architecture", "state", "zustand"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/zustand-selected", file: "src/infrastructure/eslint/rules/architecture/zustand-selected.js" }],
});

const zustandStableSelector = defineMessage({
  code: "ZUSTAND-002",
  summary: "Recognized Zustand selectors must not return an unstabilized object or array literal.",
  reason: "A new object or array reference can make a Zustand subscription report a changed selection on each store update. The check recognizes inline selector literals and named or namespace imports of Zustand useShallow; re-exported aliases and arbitrary wrappers are not analyzed.",
  fix: "Select a primitive or stable reference, or wrap an intentional composite selector with Zustand useShallow.",
  capability: "architecture.state.zustand.stable-selector",
  certainty: "static-approximation",
  tags: ["architecture", "state", "zustand"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/zustand-stable-selector", file: "src/infrastructure/eslint/rules/architecture/zustand-stable-selector.js" }],
});

const zustandAtomicSelector = defineMessage({
  code: "ZUSTAND-003",
  summary: "Atomic subscription policy requires recognized Zustand reads to select individual state values.",
  reason: "Object destructuring can subscribe a component to a broader state value than it consumes. This check covers direct recognized selector calls and does not infer the meaning of imported selector functions.",
  fix: "Select the specific state properties used by this component. Keep a grouped result only when the selected policy allows an intentional stabilized composite.",
  capability: "architecture.state.zustand.atomic-selector",
  certainty: "static-approximation",
  tags: ["architecture", "state", "zustand"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/zustand-atomic-selector", file: "src/infrastructure/eslint/rules/architecture/zustand-atomic-selector.js" }],
});

export const zustandMessages = {
  zustandSelected,
  zustandStableSelector,
  zustandAtomicSelector,
};
