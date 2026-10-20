import { defineMessage } from "#src/registry/define-message.js";

export const reactMessages = {
  rulesOfHooks: defineMessage({
    code: "REACT-001",
    summary: "Call React hooks from components and custom hooks in a valid order.",
    reason: "React associates state with hook calls. Conditional calls and calls from ordinary functions can break that association.",
    fix: "Keep hooks at the top level of a component or a custom hook. Move conditional behavior inside the hook or split the component; follow React's special rules for use where applicable.",
    capability: "code.quality.react.hooks",
    certainty: "deterministic",
    provider: "eslint-plugin-react-hooks",
    tags: ["quality", "react", "state"],
    defaultSeverity: "error",
    executors: [{ provider: "eslint-plugin-react-hooks", integration: "eslint-plugin", rule: "react-hooks/rules-of-hooks", file: "src/config/base-eslint-config.js" }],
  }),
  exhaustiveDeps: defineMessage({
    code: "REACT-002",
    summary: "Hook dependencies must include the reactive values used by the callback.",
    reason: "Missing dependencies can leave effects and memoized callbacks reading stale state or props.",
    fix: "Include the reactive dependencies. If that changes behavior unexpectedly, restructure the effect, derive values during render, or move user-triggered work into its event handler; do not suppress the dependency to freeze stale state.",
    capability: "code.quality.react.dependencies",
    certainty: "deterministic",
    provider: "eslint-plugin-react-hooks",
    tags: ["quality", "react", "state"],
    defaultSeverity: "error",
    executors: [{ provider: "eslint-plugin-react-hooks", integration: "eslint-plugin", rule: "react-hooks/exhaustive-deps", file: "src/config/base-eslint-config.js" }],
  }),
};
