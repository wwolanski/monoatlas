import { describe, expect, it } from "vitest";

import { noControlRegex } from "#src/features/rules/domain/registry/quality/no-control-regex.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("QUALITY-002 noControlRegex", () => {
  it("keeps the stable registry identity and ESLint core message mapping", () => {
    expectRegistryRule(noControlRegex, {
      code: "QUALITY-002",
      provider: "eslint",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [{
        provider: "eslint",
        integration: "core-rule",
        rule: "no-control-regex",
        messageIds: ["unexpected"],
        file: "src/features/analysis/infrastructure/adapters/out/eslint/base-eslint-config.js",
      }],
    });
    expect(noControlRegex.configuration.inputs.map(({ path }) => path)).toEqual([
      "ESLint base recommended rules",
      "ESLint file selection",
    ]);
    expect(noControlRegex.configuration.architecture).toMatchObject({ status: "unmapped", effects: [] });
    expect(noControlRegex.summary).toBe("Regular expressions must not contain literal or escaped ASCII control characters.");
    expect(noControlRegex.configuration.architecture.reason).toContain("does not infer whether a control character is intentional");
  });
});
