import { describe, expect, it } from "vitest";

import { defineMessage } from "@/domain/rules/registry/define-message.js";

describe("defineMessage", () => {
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

  it("publishes and validates a machine-readable options schema", () => {
    const definition = defineMessage({
      code: "TEST-003",
      summary: "Configurable rule.",
      executors: [],
      configuration: {
        optionsSchema: {
          type: "object",
          additionalProperties: false,
          properties: { limit: { type: "integer", minimum: 1 } },
        },
        examples: [
          { description: "Set a limit", config: { options: { limit: 5 } } },
        ],
      },
    });

    expect(definition.configuration.optionsSchema).toMatchObject({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: { limit: { type: "integer", minimum: 1 } },
    });
    expect(() =>
      defineMessage({
        code: "TEST-004",
        summary: "Invalid schema.",
        executors: [],
        configuration: { optionsSchema: [] },
      }),
    ).toThrow(/optionsSchema/);
  });

  it("rejects the legacy kind/plugin executor convention", () => {
    expect(() =>
      defineMessage({
        code: "TEST-002",
        summary: "Legacy executor.",
        executors: [
          {
            kind: "eslint-plugin",
            plugin: "example-plugin",
            rule: "example/rule",
          },
        ],
      }),
    ).toThrow(/provider and integration/);
  });
});
