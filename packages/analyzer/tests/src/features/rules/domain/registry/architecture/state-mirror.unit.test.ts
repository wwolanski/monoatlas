import { describe, expect, it } from "vitest";

import { stateMirror } from "#src/features/rules/domain/registry/architecture/state-mirror.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("STATE-023 local state mirror registry rule", () => {
  it("publishes one warning requirement with the owning state effects and local executor", () => {
    expectRegistryRule(stateMirror, {
      code: "STATE-023", provider: "monoatlas", certainty: "heuristic", defaultSeverity: "warning",
      executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/state-023", messageIds: ["mirror"],
        file: "src/features/analysis/infrastructure/eslint/rules/architecture/state-mirror.js" }],
    });
    expect(stateMirror.subject).toBe("state-operation");
    expect(stateMirror.parametersSchema).toEqual({ type: "object", additionalProperties: false, properties: {} });
    expect(stateMirror.templateDataSchema).toEqual({
      type: "object", additionalProperties: false,
      properties: { local: { type: "string" }, source: { type: "string" }, module: { type: "string" } },
      required: ["local", "source", "module"],
    });
    expect(stateMirror.configuration.architecture).toMatchObject({
      status: "declared", effects: ["client-state-binding", "ui-state-binding", "global-state-binding"],
    });
    expect(stateMirror.configuration.inputs).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "architecture", role: "ownership-scope" }),
      expect.objectContaining({ path: "recognized subscription and local state references", role: "checker-facts" }),
    ]));
  });
});
