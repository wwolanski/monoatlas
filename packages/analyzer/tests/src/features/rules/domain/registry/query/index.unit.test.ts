import { describe, expect, it } from "vitest";

import { validateRuleConfiguration } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { queryMessages } from "#src/features/rules/domain/registry/query/index.js";

describe("queryMessages", () => {
  it("registers the recommended TanStack Query checks with repair guidance", () => {
    expect(
      Object.values(queryMessages).map(({ code }) => code),
    ).toEqual([
      "QUERY-001",
      "QUERY-002",
      "QUERY-003",
      "QUERY-004",
      "QUERY-005",
      "QUERY-006",
      "QUERY-007",
    ]);

    for (const definition of Object.values(queryMessages)) {
      expect(definition.provider).toBe("@tanstack/eslint-plugin-query");
      expect(definition.summary).not.toMatch(/disable|ignore|suppress|exception/i);
      expect(definition.fix).toEqual(expect.any(String));
      expect(definition.configuration.optionsSchema).toMatchObject({
        type: "object",
        additionalProperties: false,
      });
      expect(definition.executors).toEqual([
        expect.objectContaining({
          provider: "@tanstack/eslint-plugin-query",
          integration: "eslint-plugin",
          rule: expect.stringMatching(/^@tanstack\/query\//),
        }),
      ]);
    }
  });

  it("does not expose provider allowlists as MonoAtlas configuration", () => {
    expect(() =>
      validateRuleConfiguration(lintMessageRegistry, {
        "QUERY-001": { options: { allowlist: { variables: ["user"] } } },
      }),
    ).toThrow(/QUERY-001/);
  });
});
