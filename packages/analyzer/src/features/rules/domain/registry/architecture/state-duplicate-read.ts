import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const stateDuplicateRead = defineMessage({
  code: "STATE-024", subject: "state-operation", defaultSeverity: "warning", certainty: "heuristic",
  tags: ["architecture", "state", "ui", "heuristic"], capability: "architecture.state.duplicate-resource-read",
  summary: "A repeating UI read should share an existing subscription for the same client and resource.",
  diagnosticSummary: "A repeating read of {{client}}.{{method}} for {{key}} duplicates the rendered external-store snapshot.",
  reason: "Independent refreshing state for the same client, key and revision can diverge from the current subscribed snapshot.",
  fix: "Check the client, key and revision, then share the existing subscription and refresh mechanism.",
  details: ["Recognizes a rendered React useSyncExternalStore snapshot with a subscription on the same immutable client binding and an inline method call with a nonempty literal key and literal revision or scope. A second rendered useState value must be written only by a repeating global setInterval callback invoking the same method on the same binding with the same literal arguments. Other ownership, key, revision, refresh and client patterns are unresolved."],
  configuration: { architecture: { status: "declared", effects: ["client-state-binding", "ui-state-binding", "global-state-binding"], reason: "The resolved UI owner scopes the comparison of resource consumers." }, inputs: [
    { path: "architecture", role: "ownership-scope", description: "Resolves the UI owner in which resource consumers are compared." },
    { path: "recognized external-store snapshot and repeating client call", role: "checker-facts", description: "The immutable client binding, method and all literal resource arguments must match." },
  ] },
  templateDataSchema: { type: "object", additionalProperties: false, properties: { client: { type: "string" }, method: { type: "string" }, key: { type: "string" } }, required: ["client", "method", "key"] },
  executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/state-024", messageIds: ["duplicate"], file: "src/features/analysis/infrastructure/eslint/rules/architecture/state-duplicate-read.js" }],
});
