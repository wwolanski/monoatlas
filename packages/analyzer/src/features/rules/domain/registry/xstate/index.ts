import { workflowIntegrationInputs, withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

function rule(code: string, name: string, summary: string, reason: string, fix: string, messageIds?: readonly string[]) {
  return defineMessage({
    code, summary, reason, fix,
    capability: `architecture.workflow.xstate.${name}`,
    certainty: "static-approximation",
    tags: ["architecture", "workflow", "xstate"],
    details: ["Checks direct inline machine configurations from imported XState APIs, including setup().createMachine, named aliases and namespaces. Dynamic configuration, cross-file wrappers and whole-program behavior require separate review."],
    executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: `monoatlas-xstate/${name}`, ...(messageIds ? { messageIds: messageIds.map((id) => `${code}::${id}`) } : {}), file: "src/features/analysis/infrastructure/eslint/rules/xstate/index.js" }],
  });
}

const xstateInputs = [
  ...workflowIntegrationInputs,
  { path: "architecture.features.<feature>.decisions.workflow-engine", role: "integration-selection", description: "Selects the workflow engine for the owning feature; XState checks are available for the XState integration." },
  { path: "package.json#dependencies.xstate", role: "integration-package", description: "Declares XState in the owning workspace package." },
  { path: "node_modules/xstate", role: "installed-integration", description: "Resolves the installed XState package recognized by the checker." },
];
const projectionReason = "This checker validates direct, statically recognized XState machine configuration. The shared projection does not evaluate workflow transitions or dynamic/cross-file machine behavior, so the rule remains explicitly unmapped.";

export const xstateMessages = Object.fromEntries(Object.entries({
  initialState: rule("XSTATE-001", "initial-state", "Compound states need a declared initial child.", "A compound state cannot initialize without a valid initial child.", "Choose the intended direct child as initial; parallel states initialize each region independently."),
  transitionTarget: rule("XSTATE-002", "transition-target", "Literal transition targets must resolve in the declared machine.", "An unresolved target prevents the machine from being constructed.", "Correct the sibling, .child or #stateId target against the declared state tree; use .child or #stateId from the root."),
  uniqueStateId: rule("XSTATE-003", "unique-state-id", "State IDs must be unique within a machine.", "Duplicate IDs make actor transitions resolve to the wrong state node.", "Assign distinct IDs and update the associated #id targets, including collisions with automatically generated IDs."),
  finalStateTransitions: rule("XSTATE-009", "valid-state-config", "Final states must not declare outgoing transitions.", "A final state completes its region and cannot handle later events or transitions.", "Move follow-up behavior to the parent state's onDone handler; use a non-final state when retry or cancellation remains possible.", ["final"]),
  completionHandlerOwner: rule("XSTATE-010", "valid-state-config", "A state's onDone handler must belong to a compound or parallel state.", "Atomic, history, and final states cannot own child-completion handlers.", "Handle invoked actor completion in invoke.onDone, or place child-state completion on the compound or parallel parent.", ["onDone"]),
  synchronousGuard: rule("XSTATE-005", "synchronous-guard", "Recognized guard implementations must be synchronous.", "XState does not await guard promises; an async guard does not supply the intended boolean decision.", "Invoke asynchronous work as an actor, handle onDone/onError, and evaluate a synchronous guard against its result."),
  actionOrderFlags: rule("XSTATE-011", "v5-config", "Do not use removed XState action-order flags.", "XState v5 executes actions in their declared order and has predictable action arguments by default.", "Remove `preserveActionOrder` and `predictableActionArguments`; review action ordering against v5 behavior.", ["obsolete.predictableActionArguments", "obsolete.preserveActionOrder"]),
  transitionGuardField: rule("XSTATE-012", "v5-config", "Use `guard` for transition predicates.", "The `cond` field was removed in XState v5, and predicates must follow the v5 guard contract.", "Replace `cond` with `guard` and update the predicate to the v5 object argument signature.", ["obsolete.cond"]),
  transitionReentryField: rule("XSTATE-013", "v5-config", "Use the XState v5 `reenter` field for transition re-entry.", "The `internal` field was replaced by `reenter`; changing it affects exit, entry, and actor restart behavior.", "Replace `internal` with `reenter` after reviewing the transition's exit, entry, and actor lifecycle.", ["obsolete.internal"]),
  eventlessTransitionField: rule("XSTATE-014", "v5-config", "Use `always` for eventless transitions.", "XState v5 uses `always` rather than an empty event name for eventless transitions.", "Move the transition to `always` and preserve its guard, actions, and target.", ["eventless"]),
  actorEventForwarding: rule("XSTATE-015", "v5-config", "Forward required events to actors explicitly.", "XState v5 removed `autoForward`, so actors receive events only through declared forwarding behavior.", "Remove `autoForward` and use `sendTo` or another explicit event-forwarding action for each intended event.", ["obsolete.autoForward"]),
  noDiscardedAction: rule("XSTATE-007", "no-discarded-action", "Do not discard built-in XState action descriptions.", "Built-in action creators return instructions for the actor runtime; calling them as statements does not execute those instructions.", "Declare built-in actions in entry, exit or transition actions, or use enqueueActions and its enqueue API for imperative composition."),
  noEventlessLoop: rule("XSTATE-008", "no-eventless-loop", "Avoid a first unconditional eventless transition that retains the same atomic state.", "An always transition is reevaluated without waiting for another event and can prevent the actor from making progress.", "Use a terminating guard, transition to a different state or place one-time work in entry; test progress and termination with the actor runtime."),
}).map(([name, definition]) => [name,
  withProjectionLimitation(definition, projectionReason, xstateInputs)]));
