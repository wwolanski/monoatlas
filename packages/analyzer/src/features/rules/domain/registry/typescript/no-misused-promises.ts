import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import type { RuleDefinitionInput, RuleExecutor } from "#src/features/rules/domain/registry/model.types.js";

type PromiseRule = Pick<RuleDefinitionInput, "code" | "summary" | "reason" | "fix"> & { messageIds: readonly string[] };

const executor = (code: string, messageIds: readonly string[]): RuleExecutor => ({
  provider: "typescript-eslint",
  integration: "eslint-plugin",
  rule: "@typescript-eslint/no-misused-promises",
  messageIds: messageIds.map((messageId) => `${code}::${messageId}`),
});

const definition = ({ code, summary, reason, fix, messageIds }: PromiseRule) => defineMessage({
  code,
  summary,
  reason,
  fix,
  capability: `code.async.no-misused-promises.${code.toLowerCase()}`,
  certainty: "static-approximation",
  provider: "typescript-eslint",
  tags: ["typescript", "type-aware"],
  defaultSeverity: "error",
  executors: [executor(code, messageIds)],
});

export const misusedPromiseMessages = {
  conditional: definition({
    code: "TYPESCRIPT-004",
    summary: "Do not use a Promise as a boolean condition.",
    reason: "A Promise object is truthy before its asynchronous result is known, so a conditional can take the wrong branch.",
    fix: "Await the Promise before checking its result, or use an explicit state that already contains the resolved value.",
    messageIds: ["conditional"],
  }),
  predicate: definition({
    code: "TYPESCRIPT-005",
    summary: "A synchronous predicate must not return a Promise.",
    reason: "Predicate consumers expect an immediate boolean and do not wait for a Promise result.",
    fix: "Keep the predicate synchronous, or move the asynchronous check into a caller that awaits it.",
    messageIds: ["predicate"],
  }),
  spread: definition({
    code: "TYPESCRIPT-006",
    summary: "Do not spread a Promise as an object value.",
    reason: "Spreading a Promise reads the Promise object rather than the value produced when it resolves.",
    fix: "Await the Promise first, then spread the resolved object value.",
    messageIds: ["spread"],
  }),
  voidReturn: definition({
    code: "TYPESCRIPT-007",
    summary: "Do not pass a Promise-returning callback to a contract that ignores its result.",
    reason: "A void callback contract does not await the returned Promise, so asynchronous failures can go unobserved.",
    fix: "Handle the asynchronous result explicitly, or pass a synchronous callback that starts work through an API designed to observe it.",
    messageIds: ["voidReturnArgument", "voidReturnAttribute", "voidReturnInheritedMethod", "voidReturnProperty", "voidReturnReturnValue", "voidReturnVariable"],
  }),
};
