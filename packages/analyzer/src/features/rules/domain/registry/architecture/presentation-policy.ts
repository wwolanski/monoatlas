import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { closedParametersSchema } from "#src/features/rules/domain/registry/parameter-schemas.js";

const ownerScopeSchema = {
  type: "object",
  required: ["owner", "paths"],
  properties: {
    owner: { type: "string", minLength: 1 },
    paths: { type: "array", items: { type: "string", minLength: 1 } },
    excludedPaths: { type: "array", items: { type: "string", minLength: 1 } },
  },
  additionalProperties: false,
};
const parametersSchema = closedParametersSchema({
  decision: { type: "object" },
  scope: { type: "array", items: ownerScopeSchema },
});

const executor = (rule: string, messageId: string) => ({
  provider: "oxlint",
  integration: "native",
  rule,
  messageIds: [messageId],
  file: "src/features/analysis/infrastructure/eslint/rules/architecture/ui-presentation-policy.js",
});

const decisionInputs = [
  { path: "architecture.decisions.ui-presentation-policy", role: "presentation-policy", description: "Declares raw presentation signals, affected owner paths, and explicitly allowed locations that may read each signal." },
  { path: "resolved owner and source path", role: "checker-facts", description: "Binds each recognized signal operation to the owner and selected path that establish its applicability." },
];

export const presentationPolicyMessages = {
  behavioralSelectors: defineMessage({
    code: "STYLE-009",
    subject: "source-code",
    summary: "CSS Module exports must not serve as selectors for behavioral DOM operations.",
    reason: "Private style classes can change during visual refactoring and should not identify DOM elements for behavior.",
    fix: "Use an element ref or a stable, explicitly contracted DOM role marker for behavioral lookup.",
    details: ["Recognizes static CSS Module export values passed to supported DOM selector APIs. Dynamic flows, ambiguous aliases, and unsupported APIs remain unproven."],
    configuration: {
      architecture: { status: "declared", effects: ["style-behavioral-selectors"], reason: "This requirement separates private style identity from behavioral DOM identity." },
      inputs: [
        { path: "architecture.decisions.ui-style-integrity.behavioralSelectors", role: "requirement-activation", description: "Selects this independent source-level check for the owning UI scope." },
        { path: "resolved CSS Module bindings and DOM selector calls", role: "checker-facts", description: "Tracks only statically resolved exported class values and supported DOM selector operations." },
      ],
    },
    parametersSchema,
    capability: "repository.styles.behavioral-selectors",
    certainty: "static-approximation",
    defaultSeverity: "error",
    tags: ["architecture", "styles", "css", "ui"],
    executors: [executor("monoatlas-presentation/behavioral-selectors", "selector")],
  }),
  rawSignals: defineMessage({
    code: "BOUNDARY-074",
    subject: "dependency-edge",
    summary: "Raw presentation signals may be read only in their declared owner locations.",
    reason: "A designated owner should resolve host presentation signals and pass a presentation decision to other UI owners.",
    fix: "Move the signal read into an allowed owner location and pass its resolved presentation value across the UI boundary.",
    details: ["Recognizes configured global reads, calls, subscriptions, and statically traced wrappers. It does not claim that arbitrary dynamic wrappers read a particular signal."],
    configuration: {
      architecture: { status: "declared", effects: ["presentation-signals"], reason: "This requirement assigns raw presentation signal access to explicit owner locations." },
      inputs: decisionInputs,
    },
    parametersSchema,
    capability: "architecture.ui.presentation-signals",
    certainty: "static-approximation",
    defaultSeverity: "error",
    tags: ["architecture", "ui", "presentation", "boundaries"],
    executors: [executor("monoatlas-presentation/raw-signals", "signal")],
  }),
  hostPreferenceKeys: defineMessage({
    code: "BOUNDARY-075",
    subject: "dependency-edge",
    summary: "Reserved host preference keys may be selected only in allowed owner locations.",
    reason: "A host owns the identity of its persisted preference keys, while shared UI consumers should receive the selected key as an input.",
    fix: "Select the reserved key in an allowed host location and pass it to the shared component or helper as a required option.",
    details: ["Recognizes reserved static key values only when they reach a declared storage or component option sink. Dynamic and unresolved values remain unknown."],
    configuration: {
      architecture: { status: "declared", effects: ["host-preference-keys"], reason: "This requirement assigns reserved preference key selection to explicit host locations." },
      inputs: [
        { path: "architecture.decisions.ui-host-preferences", role: "host-preference-policy", description: "Declares reserved preference keys, owner scopes, allowed selection locations, and recognized sinks." },
        { path: "resolved owner, source path, key origin, and sink", role: "checker-facts", description: "Connects statically selected key values to configured sinks and their owning source paths." },
      ],
    },
    parametersSchema,
    capability: "architecture.ui.host-preference-keys",
    certainty: "static-approximation",
    defaultSeverity: "error",
    tags: ["architecture", "ui", "preferences", "boundaries"],
    executors: [executor("monoatlas-presentation/host-preference-keys", "preference")],
  }),
};
