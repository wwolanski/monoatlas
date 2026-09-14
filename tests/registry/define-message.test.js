import { describe, expect, it } from "vitest";

import { defineMessage } from "@/registry/define-message.js";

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
    });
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
