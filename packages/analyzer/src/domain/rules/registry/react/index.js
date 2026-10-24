import { defineMessage } from "#src/domain/rules/registry/define-message.js";
import { withProjectionLimitation } from "#src/domain/rules/registry/architecture-metadata.js";

function defineReactRule(code, rule, capability, definition) {
  return defineMessage({
    code,
    capability: `code.quality.react.${capability}`,
    certainty: "static-approximation",
    provider: "eslint-plugin-react-hooks",
    tags: ["quality", "react", "state"],
    defaultSeverity: "error",
    ...definition,
    executors: [{ provider: "eslint-plugin-react-hooks", integration: "eslint-plugin", rule: `react-hooks/${rule}`, file: "src/infrastructure/eslint/base-eslint-config.js" }],
  });
}

// Keep this browser-safe catalog aligned with the pinned plugin's stable
// recommended preset. Experimental and deprecated no-op rules are not controls.
const reactRules = {
  rulesOfHooks: defineReactRule("REACT-001", "rules-of-hooks", "hooks", {
    summary: "Call React hooks from components and custom hooks in a valid order.",
    reason: "React associates state with hook calls. Conditional calls and calls from ordinary functions can break that association.",
    fix: "Keep hooks at the top level of a component or a custom hook. Move conditional behavior inside the hook or split the component; follow React's special rules for use where applicable.",
    certainty: "deterministic",
  }),
  exhaustiveDeps: defineReactRule("REACT-002", "exhaustive-deps", "dependencies", {
    summary: "Hook dependencies must include the reactive values used by the callback.",
    reason: "Missing dependencies can leave effects and memoized callbacks reading stale state or props.",
    fix: "Include the reactive dependencies. If that changes behavior unexpectedly, restructure the effect, derive values during render, or move user-triggered work into its event handler; do not suppress the dependency to freeze stale state.",
    certainty: "deterministic",
  }),
  staticComponents: defineReactRule("REACT-003", "static-components", "component-identity", {
    summary: "Keep component definitions stable across renders.",
    reason: "Creating a component during its parent's render changes its identity and can reset child state on each render.",
    fix: "Declare the component at module scope and pass changing values as props. Select among existing component definitions when the view varies.",
  }),
  useMemo: defineReactRule("REACT-004", "use-memo", "memoization", {
    summary: "Give useMemo an inline calculation with a supported callback signature.",
    reason: "React Compiler needs to analyze the memo calculation and its dependencies; unsupported callback forms prevent that analysis.",
    fix: "Pass an inline synchronous callback with no parameters, return its calculated value and declare the reactive dependencies. Keep side effects in their event handler or external-synchronization effect.",
  }),
  preserveManualMemoization: defineReactRule("REACT-005", "preserve-manual-memoization", "memoization", {
    summary: "Keep manual memoization consistent with its reactive dependencies.",
    reason: "The compiler analysis cannot preserve the existing memoization when inferred dependencies conflict with its declared dependency array.",
    fix: "Align the dependency array with the values actually read, or restructure the calculation while preserving its intended identity contract. Verify dependent consumers after the change.",
  }),
  incompatibleLibrary: defineReactRule("REACT-006", "incompatible-library", "memoization", {
    summary: "Review APIs whose mutable behavior is incompatible with memoization.",
    reason: "Some known library APIs expose changes without reactive inputs, so memoized consumers can read stale values.",
    fix: "Use the library's documented reactive subscriptions or immutable snapshots, or a compatible API. Verify that changes reach consumers across memoization boundaries.",
    defaultSeverity: "warning",
  }),
  immutability: defineReactRule("REACT-007", "immutability", "immutability", {
    summary: "Preserve immutable props, state snapshots and hook values.",
    reason: "Mutating these values bypasses React's update model and can leave consumers with inconsistent state.",
    fix: "Create updated objects or arrays and pass them through the owning state setter, reducer or action. Keep the previous snapshot unchanged.",
  }),
  globals: defineReactRule("REACT-008", "globals", "render-purity", {
    summary: "Keep render free of writes to global or shared mutable values.",
    reason: "React can repeat or discard render work; writes during render can leak between component instances and renders.",
    fix: "Keep instance data in its owning state boundary. Perform intentional external writes from an event handler or a lifecycle effect with appropriate cleanup.",
  }),
  refs: defineReactRule("REACT-009", "refs", "refs", {
    summary: "Access refs in phases that preserve predictable rendering.",
    reason: "Ref mutations do not trigger renders; reading or writing them during render can make the displayed result depend on untracked changes.",
    fix: "Use state for values that determine the UI. Access mutable refs from event handlers or effects, following React's documented initialization and DOM measurement patterns.",
  }),
  setStateInEffect: defineReactRule("REACT-010", "set-state-in-effect", "effects", {
    summary: "Avoid synchronous effect updates for values that can be derived during render.",
    reason: "Copying or transforming reactive values into state from an effect creates an extra render and can leave redundant state out of sync.",
    fix: "Derive values from props and state during render, initialize state at its owner, or update it in the originating event. Keep effects for external synchronization; DOM measurement from refs is a valid specialized case.",
  }),
  errorBoundaries: defineReactRule("REACT-011", "error-boundaries", "error-boundaries", {
    summary: "Use an error boundary to handle errors from rendering child components.",
    reason: "Creating JSX inside try/catch does not catch failures when React later renders the child.",
    fix: "Wrap the child with an error boundary that renders a recovery UI. Keep try/catch around operations whose errors occur in the current call, such as awaited event-handler work.",
  }),
  purity: defineReactRule("REACT-012", "purity", "render-purity", {
    summary: "Keep component and hook calculations pure during render.",
    reason: "Known impure calls can produce a different result for the same props and state when React repeats a render.",
    fix: "Obtain changing external values through events or subscriptions and store them at the appropriate owner. Use stable initialization for per-instance values and derive render output from reactive inputs.",
  }),
  setStateInRender: defineReactRule("REACT-013", "set-state-in-render", "render-updates", {
    summary: "Avoid unconditional state updates during render.",
    reason: "An unconditional update schedules another render before the current one finishes and can cause an infinite loop.",
    fix: "Derive display values during render and perform user-triggered updates in event handlers. Follow React's guarded previous-render adjustment pattern only when the state genuinely needs that adjustment.",
  }),
  unsupportedSyntax: defineReactRule("REACT-014", "unsupported-syntax", "compiler-analysis", {
    summary: "Review syntax that prevents React Compiler from analyzing a component or hook.",
    reason: "Unsupported constructs can make the compiler skip optimization; this diagnostic alone does not prove a runtime bug.",
    fix: "Refactor the reported construct into statically analyzable control flow while preserving behavior. Verify the affected component or hook after restructuring.",
    defaultSeverity: "warning",
  }),
  config: defineReactRule("REACT-015", "config", "compiler-configuration", {
    summary: "Use valid options for the React Compiler analysis.",
    reason: "Invalid analysis options prevent the configured checks from running as intended.",
    fix: "Correct the option named in the diagnostic against the installed compiler/plugin version. Configure it through the supported ESLint extension point and rerun the affected checks.",
    certainty: "deterministic",
  }),
  gating: defineReactRule("REACT-016", "gating", "compiler-configuration", {
    summary: "Provide valid configuration for React Compiler gating.",
    reason: "A configured gating mode must identify the predicate needed to choose the compiled implementation.",
    fix: "Correct the reported gating configuration and its referenced module/export to match the intended rollout. Verify both gated paths when the application uses the compiler transform.",
    certainty: "deterministic",
  }),
};

export const reactMessages = Object.fromEntries(Object.entries(reactRules).map(([name, definition]) => [name,
  withProjectionLimitation(definition,
    "React is the supported UI baseline, so this checker is not activated or parameterized by optional architecture decisions such as ui-hooks or ui-model. The shared projection does not map React code-quality diagnostics to spatial effects; this rule remains explicitly unmapped.")]));
