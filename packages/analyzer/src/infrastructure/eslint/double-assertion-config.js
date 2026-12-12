import { lintMessageRegistry } from "#src/domain/rules/registry/message-registry.js";

/** Shared selector for production TypeScript in every ESLint profile. */
export const doubleAssertionRule = Object.freeze([
  "error",
  Object.freeze({
    selector: "TSAsExpression > TSAsExpression",
    message: lintMessageRegistry.typescript.doubleAssertion.message,
  }),
]);
