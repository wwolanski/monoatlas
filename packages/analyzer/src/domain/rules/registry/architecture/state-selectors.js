import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const stateSelectors = defineMessage({
  code: "ARCH-029",
  summary: "Separated selectors must project snapshots without recognized input writes or state runtime dependencies.",
  reason: "A selector receives data; subscriptions and transitions belong to bindings and store actions. Static checks cover recognized imports and direct mutations, not arbitrary helper semantics.",
  fix: "Accept a snapshot parameter, import store types only, and return derived values. Move transitions to named store actions and effects to application operations.",
  capability: "architecture.state.selectors",
  certainty: "deterministic",
  tags: ["architecture", "state"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/state-selectors", file: "src/infrastructure/eslint/rules/architecture/state-selectors.js" }],
});
