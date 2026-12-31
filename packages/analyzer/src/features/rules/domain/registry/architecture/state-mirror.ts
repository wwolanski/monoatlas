import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const stateMirror = defineMessage({
  code: "STATE-023",
  subject: "state-operation",
  defaultSeverity: "warning",
  certainty: "heuristic",
  tags: ["architecture", "state", "ui", "heuristic"],
  capability: "architecture.state.local-mirror",
  summary: "A view should read a recognized state subscription directly when local state only mirrors it.",
  diagnosticSummary: 'Local state "{{local}}" only copies the {{module}} subscription "{{source}}".',
  reason: "An unconditional local copy introduces another state lifecycle without providing an independent edit or transformation.",
  fix: "Check that no independent edit is required, then remove the local copy and read the subscribed source directly in the view.",
  details: ["Recognizes a direct Zustand useStore subscription to a resolved state target or a proven selector-forwarding wrapper, a local useState pair, an unconditional effect with exactly the subscription as dependency and copy argument, JSX use of the copy, and no other setter use. Unknown bindings, editing, conditional retention, transformations and deferred writes are not reported."],
  configuration: { architecture: { status: "declared", effects: ["client-state-binding", "ui-state-binding", "global-state-binding"], reason: "State ownership and binding decisions establish the recognized subscription target." }, inputs: [
    { path: "architecture", role: "ownership-scope", description: "Resolves the owner and module of the subscribed state." },
    { path: "recognized subscription and local state references", role: "checker-facts", description: "Only an exact copy with no other setter use is recognized." },
  ] },
  templateDataSchema: { type: "object", additionalProperties: false, properties: { local: { type: "string" }, source: { type: "string" }, module: { type: "string" } }, required: ["local", "source", "module"] },
  executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/state-023", messageIds: ["mirror"], file: "src/features/analysis/infrastructure/eslint/rules/architecture/state-mirror.js" }],
});
