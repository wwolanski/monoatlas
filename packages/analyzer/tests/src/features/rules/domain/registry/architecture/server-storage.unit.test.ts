import { describe, expect, it } from "vitest";

import { inspectRule } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

describe("SERVER-003 storage selection contract", () => {
  it("publishes a business-module storage parameter and native server executor", () => {
    const result = inspectRule(lintMessageRegistry, "SERVER-003");

    expect(result.rule.kind).toBe("rule");
    expect(result.rule.certainty).toBe("static-approximation");
    expect(result.rule.parametersSchema).toMatchObject({
      properties: { storage: { enum: ["memory", "postgres"] } },
      required: ["storage"],
      additionalProperties: false,
    });
    expect(result.rule.executors).toContainEqual(expect.objectContaining({ integration: "native", rule: "server-architecture" }));
    expect(result.configuration.inputs).toContainEqual(expect.objectContaining({
      path: "applications.<id>.architecture.modules.<module>.decisions.storage", role: "requirement-activation",
    }));
  });
});
