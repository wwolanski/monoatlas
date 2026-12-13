import { lintMessageRegistry } from "#src/features/rules/index.js";

/** Shared selector for production TypeScript in every ESLint profile. */
export const doubleAssertionRule = Object.freeze([
  "error",
  Object.freeze({
    selector: "TSAsExpression > TSAsExpression",
    message: lintMessageRegistry.typescript.doubleAssertion.message,
  }),
]);
