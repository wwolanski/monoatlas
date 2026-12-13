import { describe, it } from "vitest";

import { misusedPromiseMessages } from "#src/features/rules/domain/registry/typescript/no-misused-promises.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("split noMisusedPromises registry requirements", () => {
  it.each([
    ["conditional", "TYPESCRIPT-004", ["conditional"]],
    ["predicate", "TYPESCRIPT-005", ["predicate"]],
    ["spread", "TYPESCRIPT-006", ["spread"]],
    ["voidReturn", "TYPESCRIPT-007", ["voidReturnArgument", "voidReturnAttribute", "voidReturnInheritedMethod", "voidReturnProperty", "voidReturnReturnValue", "voidReturnVariable"]],
  ] as const)("maps %s diagnostics to %s structurally", (key, code, providerMessageIds) => {
    expectRegistryRule(misusedPromiseMessages[key], {
      code,
      provider: "typescript-eslint",
      certainty: "static-approximation",
      defaultSeverity: "error",
      executors: [{
        provider: "typescript-eslint",
        integration: "eslint-plugin",
        rule: "@typescript-eslint/no-misused-promises",
        messageIds: providerMessageIds.map((messageId) => `${code}::${messageId}`),
      }],
    });
  });
});
