import { describe, expect, it } from "vitest";

import { architectureMessages } from "#src/features/rules/domain/registry/architecture/index.js";

describe("CSS ownership rule registry", () => {
  it("publishes each stylesheet obligation as an independent architecture rule", () => {
    for (const [ruleId, effectId] of [
      ["STYLE-001", "style-placement"],
      ["STYLE-002", "style-local-module"],
      ["STYLE-003", "style-local-scope"],
      ["STYLE-004", "style-owner-import"],
      ["STYLE-005", "style-bootstrap-global"],
      ["STYLE-006", "style-global-import"],
    ]) {
      const definition = Object.values(architectureMessages).find(({ code }) => code === ruleId);
      const parametersSchema = ruleId === "STYLE-001"
        ? {
            type: "object",
            required: ["activation", "organization"],
            properties: {
              activation: { type: "string", minLength: 1 },
              organization: { anyOf: [{ type: "string", minLength: 1 }, { type: "null" }] },
            },
            additionalProperties: false,
          }
        : {
            type: "object",
            required: ["activation"],
            properties: { activation: { type: "string", minLength: 1 } },
            additionalProperties: false,
          };
      expect(definition).toMatchObject({
        code: ruleId,
        kind: "rule",
        certainty: "deterministic",
        configuration: { architecture: { status: "declared", effects: [effectId] } },
        parametersSchema,
        executors: [{
          provider: "monoatlas",
          integration: "native",
          rule: "style-policy",
          file: "src/features/analysis/infrastructure/adapters/out/checks/styles.js",
        }],
      });
    }
  });

  it("adds native CSS-edge coverage to the existing boundary obligations", () => {
    for (const ruleId of ["BOUNDARY-003", "BOUNDARY-005", "BOUNDARY-007", "BOUNDARY-009", "BOUNDARY-019", "BOUNDARY-020", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023"]) {
      const definition = Object.values(architectureMessages).find(({ code }) => code === ruleId);
      expect(definition?.executors).toContainEqual(expect.objectContaining({
        provider: "monoatlas",
        integration: "native",
        rule: "style-policy",
      }));
    }
  });
});
