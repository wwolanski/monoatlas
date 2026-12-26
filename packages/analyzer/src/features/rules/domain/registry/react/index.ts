import { packageIntegrationInputs, withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleDefinition, RuleDefinitionInput } from "#src/features/rules/domain/registry/model.types.js";
import { sourceLintRule } from "#src/features/rules/domain/registry/source-lint.js";

const sharedExecutor = "monoatlas-react-hooks";
const subjects: Partial<Record<string, string>> = {
  "REACT-003": "source-code",
  "REACT-005": "source-code",
  "REACT-008": "source-code",
  "REACT-011": "source-code",
  "REACT-014": "source-code",
  "REACT-007": "input-write",
  "REACT-010": "state-operation",
  "REACT-013": "state-operation",
  "REACT-015": "project",
  "REACT-016": "project",
  "REACT-037": "state-operation",
  "REACT-038": "state-operation",
};

type ReactRule = [code: string, upstream: string, capability: string, summary: string, reason: string, fix: string];
type ReactDetails = Pick<RuleDefinitionInput, "summary" | "reason" | "fix" | "certainty" | "defaultSeverity"> & {
  providerMessageIds: string[];
};

function defineReactRule(code: string, upstreamRule: string, capability: string, definition: ReactDetails) {
  return defineMessage({
    code,
    subject: subjects[code] ?? "api-call",
    capability: `code.quality.react.${capability}`,
    certainty: Number(code.slice("REACT-".length)) >= 17 && Number(code.slice("REACT-".length)) <= 31
      ? "deterministic"
      : "static-approximation",
    provider: "eslint-plugin-react-hooks",
    tags: ["quality", "react"],
    defaultSeverity: "error",
    configuration: {
      inputs: [{
        path: ["REACT-015", "REACT-016"].includes(code) ? "eslint React Compiler configuration" : "React AST and scope facts",
        role: ["REACT-015", "REACT-016"].includes(code) ? "provider-configuration" : "checker-facts",
        description: ["REACT-015", "REACT-016"].includes(code)
          ? "The installed React provider validates compiler options and referenced gating configuration."
          : `The installed React provider evaluates ${upstreamRule} from parsed calls, declarations, references and control flow; the adapter maps only the declared message IDs to ${code}.`,
      }],
    },
    ...definition,
    executors: [{
      provider: "eslint-plugin-react-hooks",
      integration: "eslint-plugin",
      rule: `${sharedExecutor}/${upstreamRule}`,
      messageIds: definition.providerMessageIds ?? [code],
      file: "src/features/analysis/infrastructure/eslint/react-provider-adapter.js",
    }],
  });
}

const rules: [...ReactRule, messageIds: string[]][] = [
  ["REACT-017", "rules-of-hooks", "hook-order", "Ordinary hooks run in the same order on each component or custom-hook render.", "React associates hook state with call order. A conditional, looped or early-return path can make one render call a different sequence.", "Move ordinary hook calls to the top level of the component or custom hook. Put conditions inside the hook or split the component; React's special `use` API follows its documented exceptions.", ["REACT-017::loopOrder", "REACT-017::conditionalOrder"]],
  ["REACT-018", "rules-of-hooks", "hook-owner", "Call hooks from React function components or custom hooks.", "Hooks called from ordinary functions, callbacks, class methods or module scope do not belong to a React render owner.", "Move the call into a function component or custom hook and call that hook unconditionally from its owner.", ["REACT-018::classOwner", "REACT-018::ordinaryFunctionOwner", "REACT-018::moduleOwner", "REACT-018::callbackOwner"]],
  ["REACT-019", "rules-of-hooks", "async-hook-owner", "Do not call hooks from async component or hook functions.", "React does not support asynchronous render owners, so hook state cannot follow the intended render lifecycle.", "Keep the component or custom hook synchronous. Start asynchronous work in an effect or event handler and represent its result with state.", ["REACT-019::asyncOwner"]],
  ["REACT-020", "rules-of-hooks", "use-outside-try", "Call React `use` outside try/catch blocks.", "Suspense and error boundaries handle the result of `use`; a local try/catch cannot reliably replace those React control paths.", "Move the `use` call outside try/catch and handle loading or errors with the appropriate React boundary.", ["REACT-020::useInTry"]],
  ["REACT-021", "rules-of-hooks", "effect-event-boundary", "Keep Effect Event calls inside effects and within their creating component.", "Effect Events are tied to the component that creates them and to effect execution; passing or invoking them elsewhere breaks that boundary.", "Invoke the Effect Event from an effect in the same component. Do not return it, pass it to another component, or call it from render or an event handler.", ["REACT-021::effectEventCallBoundary", "REACT-021::effectEventEscape"]],
  ["REACT-022", "exhaustive-deps", "required-dependencies", "Include reactive values used by a hook callback in its dependency list.", "A missing dependency can leave an effect or memoized callback reading an outdated value.", "Add the missing reactive value, or restructure the callback so it no longer captures that value. Do not suppress the finding to keep stale behavior.", ["REACT-022::missingDependencies", "REACT-022::missingCallbackDependency"]],
  ["REACT-023", "exhaustive-deps", "redundant-dependencies", "Omit duplicate, invariant and disallowed Effect Event values from dependency lists.", "Values that cannot change or do not belong in the dependency contract can make dependencies misleading or cause unnecessary re-execution.", "Remove the reported duplicate, invariant or Effect Event entry. Keep dependencies that the callback actually reads and that can change.", ["REACT-023::unnecessaryDependencies", "REACT-023::duplicateDependencies", "REACT-023::invariantDependency", "REACT-023::effectEventDependency", "REACT-023::dependencySets"]],
  ["REACT-024", "exhaustive-deps", "static-dependency-list", "Use a statically analyzable array literal with simple dependency entries.", "The checker cannot verify dependencies hidden in a variable, spread or complex expression.", "Write the dependency list as an array literal with individually analyzable entries. Extract complex expressions into named values first.", ["REACT-024::nonArrayDependencies", "REACT-024::spreadDependency", "REACT-024::complexDependency"]],
  ["REACT-025", "exhaustive-deps", "sync-effect", "Effect callbacks must be synchronous functions.", "React does not await an async effect callback, so its returned promise cannot serve as the effect cleanup.", "Keep the effect callback synchronous and define or invoke an async function inside it. Return a cleanup function when needed.", ["REACT-025::asyncEffect"]],
  ["REACT-026", "exhaustive-deps", "captured-cleanup-ref", "Capture a ref value inside an effect before using it in cleanup.", "The ref may point to a different value by the time cleanup runs.", "Read the ref into a local variable when the effect starts, then use that captured value in the cleanup function.", ["REACT-026::cleanupRef"]],
  ["REACT-027", "exhaustive-deps", "persistent-hook-value", "Do not store persistent values in render-local variables from hook callbacks.", "A value assigned during an effect or memo callback is lost when the component renders again.", "Use a ref for mutable values that persist without rendering, or move the value into state when it affects the UI.", ["REACT-027::staleAssignment"]],
  ["REACT-028", "exhaustive-deps", "hook-call-arguments", "Provide the callback and required dependency argument to recognized dependency-bearing hooks.", "Without these arguments, the checker cannot validate the callback contract and the hook may not run as intended.", "Pass a callback to the hook and provide its required dependency array where the hook requires one.", ["REACT-028::missingCallback", "REACT-028::missingDependenciesArgument"]],
  ["REACT-029", "exhaustive-deps", "analyzable-callback", "Pass a callback form that dependency analysis can inspect.", "The checker cannot verify captured values when the callback is unknown, unresolved or supplied through an unsupported form.", "Pass an inline function or a locally declared function with a resolvable definition.", ["REACT-029::unknownCallback"]],
  ["REACT-030", "exhaustive-deps", "stable-dependencies", "Keep dependency values stable when their identity does not need to change on every render.", "Fresh function or object dependencies can trigger effects or memoized callbacks on each render.", "Move stable values outside the component or memoize the value from its actual reactive inputs.", ["REACT-030::unstableConstruction"]],
  ["REACT-031", "exhaustive-deps", "terminating-effect-dependencies", "Declare the dependencies needed for an effect that updates state to terminate its update chain.", "An effect that updates state without a dependency contract can run repeatedly and create an update loop.", "Pass the dependencies used by the effect, or derive the value during render when it does not need separate state.", ["REACT-031::setStateWithoutDependencies"]],
  ["REACT-003", "static-components", "component-identity", "Keep component definitions stable across renders.", "Creating a component during its parent's render changes its identity and can reset child state on each render.", "Declare the component at module scope and pass changing values as props. Select among existing component definitions when the view varies.", ["REACT-003"]],
  ["REACT-032", "use-memo", "inline-memo-callback", "Pass an inline callback to `useMemo` and `useCallback`.", "The compiler cannot analyze a callback whose function definition is missing or unavailable.", "Pass an inline function expression or arrow function as the memo callback.", ["REACT-032::missingMemoCallback"]],
  ["REACT-033", "use-memo", "memo-dependencies", "Use an array literal of simple expressions for memo dependencies.", "The compiler cannot verify dependencies hidden behind a variable or complex expression.", "Pass an explicit array literal and extract complex dependency expressions into named values.", ["REACT-033::invalidMemoDependencies"]],
  ["REACT-034", "use-memo", "memo-callback-parameters", "Memo calculation callbacks must not declare parameters.", "React calls memo calculations without arguments, so declared parameters have no supported input.", "Read reactive values from the component scope and list them in the dependency array.", ["REACT-034::memoCallbackParameters"]],
  ["REACT-035", "use-memo", "sync-memo-callback", "Memo calculation callbacks must be synchronous non-generator functions.", "React expects a memo calculation to return its value during the current render.", "Remove `async` and generator syntax. Keep asynchronous work in an effect or event handler.", ["REACT-035::asyncMemoCallback"]],
  ["REACT-036", "use-memo", "memo-outer-assignment", "Memo callbacks must not reassign variables outside the callback.", "A render-time memo calculation that changes an outer variable creates an untracked side effect.", "Return the calculated value instead of assigning to an outer variable.", ["REACT-036::outerAssignment"]],
  ["REACT-037", "refs", "render-ref-read", "Do not read mutable ref values during render.", "Ref changes do not trigger renders, so reading them can make output depend on untracked state.", "Use state when a value affects rendered output. Read refs from effects or event handlers.", ["REACT-037::refRead"]],
  ["REACT-038", "refs", "render-ref-write", "Do not write mutable ref values during render outside recognized initialization.", "Render-time ref writes can leak across repeated or discarded renders.", "Initialize the ref once using React's supported pattern; perform later writes from effects or event handlers.", ["REACT-038::refWrite"]],
];

const preserved: [
  ...ReactRule, certainty: "deterministic" | "static-approximation", severity: "warning" | "error",
][] = [
  ["REACT-005", "preserve-manual-memoization", "memoization", "Keep manual memoization consistent with its reactive dependencies.", "The compiler cannot preserve the existing memoization when inferred dependencies conflict with its declared dependency array.", "Align the dependency array with the values actually read, or restructure the calculation while preserving its intended identity contract. Verify dependent consumers after the change.", "static-approximation", "error"],
  ["REACT-006", "incompatible-library", "memoization", "Review APIs whose mutable behavior is incompatible with memoization.", "Some known library APIs expose changes without reactive inputs, so memoized consumers can read stale values.", "Use the library's documented reactive subscriptions or immutable snapshots, or a compatible API. Verify that changes reach consumers across memoization boundaries.", "static-approximation", "warning"],
  ["REACT-007", "immutability", "immutability", "Preserve immutable props, state snapshots and hook values.", "Mutating these values bypasses React's update model and can leave consumers with inconsistent state.", "Create updated objects or arrays and pass them through the owning state setter, reducer or action. Keep the previous snapshot unchanged.", "static-approximation", "error"],
  ["REACT-008", "globals", "render-purity", "Keep render free of writes to global or shared mutable values.", "React can repeat or discard render work; writes during render can leak between component instances and renders.", "Keep instance data in its owning state boundary. Perform intentional external writes from an event handler or a lifecycle effect with appropriate cleanup.", "static-approximation", "error"],
  ["REACT-010", "set-state-in-effect", "effects", "Effects must not synchronously update React state through recognized state setters.", "Copying or transforming reactive values into state from an effect creates an extra render and can leave redundant state out of sync.", "Derive values from props and state during render, initialize state at its owner, or update it in the originating event. Keep effects for external synchronization; DOM measurement from refs is a valid specialized case.", "static-approximation", "error"],
  ["REACT-011", "error-boundaries", "error-boundaries", "Use an error boundary to handle errors from rendering child components.", "Creating JSX inside try/catch does not catch failures when React later renders the child.", "Wrap the child with an error boundary that renders a recovery UI. Keep try/catch around operations whose errors occur in the current call, such as awaited event-handler work.", "static-approximation", "error"],
  ["REACT-012", "purity", "render-purity", "Rendering must not call recognized impure functions.", "Known impure calls can produce a different result for the same props and state when React repeats a render.", "Obtain changing external values through events or subscriptions and store them at the appropriate owner. Use stable initialization for per-instance values and derive render output from reactive inputs.", "static-approximation", "error"],
  ["REACT-013", "set-state-in-render", "render-updates", "Avoid unconditional state updates during render.", "An unconditional update schedules another render before the current one finishes and can cause an infinite loop.", "Derive display values during render and perform user-triggered updates in event handlers. Follow React's guarded previous-render adjustment pattern only when the state genuinely needs that adjustment.", "static-approximation", "error"],
  ["REACT-014", "unsupported-syntax", "compiler-analysis", "Review syntax that prevents React Compiler from analyzing a component or hook.", "Unsupported constructs can make the compiler skip optimization; this diagnostic alone does not prove a runtime bug.", "Refactor the reported construct into statically analyzable control flow while preserving behavior. Verify the affected component or hook after restructuring.", "static-approximation", "warning"],
  ["REACT-015", "config", "compiler-configuration", "Use valid options for the React Compiler analysis.", "Invalid analysis options prevent the configured checks from running as intended.", "Correct the option named in the diagnostic against the installed compiler/plugin version. Configure it through the supported ESLint extension point and rerun the affected checks.", "deterministic", "error"],
  ["REACT-016", "gating", "compiler-configuration", "Provide valid configuration for React Compiler gating.", "A configured gating mode must identify the predicate needed to choose the compiled implementation.", "Correct the reported gating configuration and its referenced module/export to match the intended rollout. Verify both gated paths when the application uses the compiler transform.", "deterministic", "error"],
];

const definitions = Object.fromEntries([
  ...rules.map(([code, upstream, capability, summary, reason, fix, providerMessageIds]) => [code,
    defineReactRule(code, upstream, capability, { summary, reason, fix, providerMessageIds })] as const),
  ...preserved.map(([code, upstream, capability, summary, reason, fix, certainty, defaultSeverity]) => [code,
    defineReactRule(code, upstream, capability, { summary, reason, fix, certainty, defaultSeverity, providerMessageIds: [code] })] as const),
].map(([code, definition]) => [code,
  withProjectionLimitation(definition,
    "React checks apply to the client baseline and declared package React sources. Spatial projection cannot determine React code quality.", packageIntegrationInputs) ]));

export const reactMessages: Readonly<Record<string, RuleDefinition>> = Object.freeze({
  ...definitions,
  "REACT-039": sourceLintRule({
    code: "REACT-039", rule: "react/no-array-index-key",
    summary: "Use stable record keys for rendered list items.",
    reason: "Reordering items with positional keys can associate a row's local state with a different record.",
    fix: "Use a unique record ID that survives edits and sorting. For new rows, assign the ID when creating the row, outside render. Keys derived from editable values can reset focus on every keystroke.",
    limit: "Recognizes index keys in JSX list callbacks. Review static lists and composite keys separately.",
  }),
  "REACT-040": sourceLintRule({
    code: "REACT-040", rule: "react/button-has-type",
    summary: "Declare the intended button action.",
    reason: "A button without an explicit type can submit its containing form unexpectedly.",
    fix: "Set type to button, submit or reset according to the intended action.",
    limit: "Checks native JSX buttons for missing or unrecognized types. Values forwarded through an identifier or property access are outside scope. Verify computed values and custom wrappers separately.",
  }),
  "REACT-041": sourceLintRule({
    code: "REACT-041", rule: "react/jsx-no-constructed-context-values",
    summary: "Review context values constructed during rendering.",
    reason: "A fresh provider value can cause consumers to render when the underlying data is unchanged.",
    fix: "Reuse a stable value when inputs are unchanged. Stabilize default props first (REACT-042). If memoizing, call the hook unconditionally with every reactive dependency.",
    limit: "Detects recognized JSX provider constructions. It cannot determine business identity or measure render cost.",
  }),
  "REACT-042": sourceLintRule({
    code: "REACT-042", rule: "react/no-object-type-as-default-prop",
    summary: "Review object and array defaults created on each render.",
    reason: "An omitted prop can create a new reference and invalidate memoization.",
    fix: "Consider a read-only constant for invariant defaults. Keep mutable state local to each instance.",
    limit: "Checks recognized JSX components and default prop expressions. Measure the effect, including compiler optimizations.",
  }),
});
