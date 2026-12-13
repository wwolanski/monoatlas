import { describe, expect, it } from "vitest";

import { defineMessage, withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";

describe("defineMessage", () => {
  it("publishes a standalone summary while interpolating the diagnostic lead", () => {
    const definition = defineMessage({
      code: "TEST-001",
      summary: "Internal files must not re-export module symbols.",
      diagnosticSummary: "Internal file re-exports {{symbol}}.",
      executors: [],
    });
    expect(definition.summary).toBe("Internal files must not re-export module symbols.");
    expect(definition.message).toBe("TEST-001: Internal file re-exports {{symbol}}.");
    expect(definition.templateDataSchema.required).toEqual(["symbol"]);
  });

  it("provides safe metadata defaults without changing the message shape", () => {
    const definition = defineMessage({
      code: "TEST-001",
      summary: "A test message.",
      executors: [],
    });

    expect(definition).toMatchObject({
      code: "TEST-001",
      summary: "A test message.",
      message: "TEST-001: A test message.",
      executors: [],
      capability: null,
      certainty: "deterministic",
      provider: null,
      tags: ["deterministic"],
      defaultSeverity: "error",
      configuration: {
        architecture: {
          status: "unmapped",
          effects: [],
          reason: expect.stringContaining("missing metadata does not mean"),
        },
        optionsSchema: {
          type: "object",
          default: {},
          properties: {},
          additionalProperties: false,
        },
        examples: [],
      },
    });
  });

  it("validates architecture effect metadata and keeps it when inputs are added", () => {
    const mapping = {
      status: "declared" as const,
      effects: ["ui-hook-placement"],
      reason: "Enforces hook placement.",
    };
    const definition = defineMessage({
      code: "TEST-005", summary: "Mapped rule.", executors: [],
      configuration: { architecture: mapping },
    });
    expect(withConfigurationInputs(definition, [
      { path: "paths.source", role: "source-root", description: "Source root." },
    ]).configuration.architecture).toEqual(mapping);

    const invalidMappings = [
      null,
      { ...mapping, status: "unknown" },
      { ...mapping, effects: "ui-hook-placement" },
      { ...mapping, effects: ["ui-hook-placement", "ui-hook-placement"] },
      { ...mapping, effects: [" "] },
      { ...mapping, effects: [] },
      { status: "unmapped", effects: ["ui-hook-placement"], reason: "Mapped." },
      { status: "unmapped", effects: [], reason: "   " },
      { ...mapping, extra: true },
    ];
    for (const architecture of invalidMappings) {
      expect(() => {
        Reflect.apply(defineMessage, undefined, [{
          code: "TEST-006", summary: "Invalid mapping.", executors: [],
          configuration: { architecture },
        }]);
      }).toThrow(/configuration\.architecture/);
    }
  });

  it("publishes and validates a machine-readable options schema", () => {
    const definition = defineMessage({
      code: "TEST-007",
      summary: "Configurable rule.",
      executors: [],
      configuration: {
        optionsSchema: {
          type: "object",
          additionalProperties: false,
          properties: { limit: { type: "integer", minimum: 1 } },
        },
        examples: [
          { description: "Set a limit", config: { enabled: true, severity: "error", exceptions: [], options: { limit: 5 } } },
        ],
      },
    });

    expect(definition.configuration.optionsSchema).toMatchObject({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: { limit: { type: "integer", minimum: 1 } },
    });
    expect(() => {
      Reflect.apply(defineMessage, undefined, [{
        code: "TEST-006",
        summary: "Invalid schema.",
        executors: [],
        configuration: { optionsSchema: [] },
      }]);
    }).toThrow(/optionsSchema/);
  });

  it("rejects the legacy kind/plugin executor convention", () => {
    expect(() => {
      Reflect.apply(defineMessage, undefined, [{
        code: "TEST-002",
        summary: "Legacy executor.",
        executors: [
          {
            kind: "eslint-plugin",
            plugin: "example-plugin",
            rule: "example/rule",
          },
        ],
      }]);
    }).toThrow(/provider and integration/);
  });
});
