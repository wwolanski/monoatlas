import { defineMessage } from "#src/domain/rules/registry/define-message.js";
import { withProjectionLimitation } from "#src/domain/rules/registry/architecture-metadata.js";

function rule(code, name, summary, reason, fix) {
  return defineMessage({
    code, summary, reason, fix,
    capability: `architecture.workflow.xstate.${name}`,
    certainty: "static-approximation",
    tags: ["architecture", "workflow", "xstate"],
    details: ["Checks direct inline machine configurations from imported XState APIs, including setup().createMachine, named aliases and namespaces. Dynamic configuration, cross-file wrappers and whole-program behavior require separate review."],
    executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: `repoatlas-xstate/${name}`, file: "src/infrastructure/eslint/rules/xstate/index.js" }],
  });
}

const xstateInputs = [
  { path: "architecture.features.<feature>.decisions.workflow-engine", role: "integration-selection", description: "Selects the workflow engine for the owning feature; XState checks are available for the XState integration." },
  { path: "package.json#dependencies.xstate", role: "integration-package", description: "Declares XState in the owning workspace package." },
  { path: "node_modules/xstate", role: "installed-integration", description: "Resolves the installed XState package recognized by the checker." },
];
const projectionReason = "This checker validates direct, statically recognized XState machine configuration. The shared projection does not evaluate workflow transitions or dynamic/cross-file machine behavior, so the rule remains explicitly unmapped.";

export const xstateMessages = Object.fromEntries(Object.entries({
  initialState: rule("XSTATE-001", "initial-state", "Compound states need a declared initial child.", "A compound state cannot initialize without a valid initial child.", "Choose the intended direct child as initial; parallel states initialize each region independently."),
  transitionTarget: rule("XSTATE-002", "transition-target", "Literal transition targets must resolve in the declared machine.", "An unresolved target prevents the machine from being constructed.", "Correct the sibling, .child or #stateId target against the declared state tree; use .child or #stateId from the root."),
  uniqueStateId: rule("XSTATE-003", "unique-state-id", "State IDs must be unique within a machine.", "Duplicate IDs make actor transitions resolve to the wrong state node.", "Assign distinct IDs and update the associated #id targets, including collisions with automatically generated IDs."),
  validStateConfig: rule("XSTATE-004", "valid-state-config", "Place completion and outgoing transitions on states that can handle them.", "Final states finish their region, while state onDone handles completion of compound or parallel states.", "Move child completion handling to the parent's onDone and invoked actor completion to invoke.onDone. Keep retryable states non-final."),
  synchronousGuard: rule("XSTATE-005", "synchronous-guard", "Recognized guard implementations must be synchronous.", "XState does not await guard promises; an async guard does not supply the intended boolean decision.", "Invoke asynchronous work as an actor, handle onDone/onError, and evaluate a synchronous guard against its result."),
  v5Config: rule("XSTATE-006", "v5-config", "Use XState v5 configuration semantics.", "Removed v4 options can silently change transition, action and actor behavior in v5.", "Use guard, always and explicit event forwarding. Review reenter semantics and remove the obsolete action-order flags."),
  noDiscardedAction: rule("XSTATE-007", "no-discarded-action", "Do not discard built-in XState action descriptions.", "Built-in action creators return instructions for the actor runtime; calling them as statements does not execute those instructions.", "Declare built-in actions in entry, exit or transition actions, or use enqueueActions and its enqueue API for imperative composition."),
  noEventlessLoop: rule("XSTATE-008", "no-eventless-loop", "Avoid a first unconditional eventless transition that retains the same atomic state.", "An always transition is reevaluated without waiting for another event and can prevent the actor from making progress.", "Use a terminating guard, transition to a different state or place one-time work in entry; test progress and termination with the actor runtime."),
}).map(([name, definition]) => [name,
  withProjectionLimitation(definition, projectionReason, xstateInputs)]));
