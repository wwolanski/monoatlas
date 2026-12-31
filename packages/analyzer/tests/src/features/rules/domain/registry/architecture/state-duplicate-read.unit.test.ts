import { describe, expect, it } from "vitest";

import { stateDuplicateRead } from "#src/features/rules/domain/registry/architecture/state-duplicate-read.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("STATE-024 duplicate resource read registry rule", () => {
  it("publishes a warning with resource identity facts and its local executor", () => {
    expectRegistryRule(stateDuplicateRead, {
      code: "STATE-024", provider: "monoatlas", certainty: "heuristic", defaultSeverity: "warning",
      executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/state-024", messageIds: ["duplicate"],
        file: "src/features/analysis/infrastructure/eslint/rules/architecture/state-duplicate-read.js" }],
    });
    expect(stateDuplicateRead.subject).toBe("state-operation");
    expect(stateDuplicateRead.parametersSchema).toEqual({ type: "object", additionalProperties: false, properties: {} });
    expect(stateDuplicateRead.templateDataSchema).toEqual({
      type: "object", additionalProperties: false,
      properties: { client: { type: "string" }, method: { type: "string" }, key: { type: "string" } },
      required: ["client", "method", "key"],
    });
    expect(stateDuplicateRead.configuration.architecture).toMatchObject({
      status: "declared", effects: ["client-state-binding", "ui-state-binding", "global-state-binding"],
    });
    expect(stateDuplicateRead.configuration.inputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "architecture", role: "ownership-scope" }),
      expect.objectContaining({ path: "recognized external-store snapshot and repeating client call", role: "checker-facts" }),
    ]));
  });
});
