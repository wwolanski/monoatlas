import { describe, expect, it } from "vitest";

import { getRuleArchitectureMetadata } from "#src/features/architecture/composition/policy-effects.js";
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
          file: "src/features/analysis/infrastructure/checks/styles.js",
        }],
      });
    }
  });

  it("registers the ten new native CSS requirements as independent owner-scoped rules", () => {
    const effects = [
      ["STYLE-007", "style-module-exports"],
      ["STYLE-008", "style-custom-properties"],
      ["STYLE-010", "style-contract-read-attributes"],
      ["STYLE-011", "style-contract-read-custom-properties"],
      ["STYLE-012", "style-contract-read-containers"],
      ["STYLE-013", "style-contract-write-attributes"],
      ["STYLE-014", "style-contract-write-custom-properties"],
      ["STYLE-015", "style-contract-write-containers"],
      ["STYLE-016", "style-unused-private-exports"],
      ["STYLE-017", "style-cascade-conflicts"],
    ] as const;
    for (const [ruleId, effect] of effects) {
      const definition = Object.values(architectureMessages).find(({ code }) => code === ruleId);
      expect(definition).toMatchObject({
        code: ruleId,
        kind: "rule",
        parametersSchema: {
          type: "object",
          required: ["decision", "scope"],
          properties: {
            decision: { type: "object" },
            scope: { type: "array", items: { type: "object", required: ["owner", "paths"] } },
          },
          additionalProperties: false,
        },
        configuration: { architecture: { status: "declared", effects: [effect] } },
        executors: [{ provider: "monoatlas", integration: "native", rule: "style-policy" }],
      });
      expect(getRuleArchitectureMetadata(ruleId).effects).toContainEqual(expect.objectContaining({
        id: effect,
        rule: ruleId,
        projection: expect.objectContaining({ support: "spatial" }),
      }));
    }
    expect(Object.values(architectureMessages).find(({ code }) => code === "STYLE-016")?.defaultSeverity).toBe("warning");
    expect(Object.values(architectureMessages).find(({ code }) => code === "STYLE-017")?.defaultSeverity).toBe("warning");
    expect(Object.values(architectureMessages).filter(({ code }) => ["STYLE-016", "STYLE-017"].includes(code)).map(({ certainty }) => certainty))
      .toEqual(["static-approximation", "static-approximation"]);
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
