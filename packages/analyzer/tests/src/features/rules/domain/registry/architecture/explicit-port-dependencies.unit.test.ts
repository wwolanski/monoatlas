import { describe, expect, it } from "vitest";

import { explicitPortDependencies } from "#src/features/rules/domain/registry/architecture/explicit-port-dependencies.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("BOUNDARY-039 explicit port dependencies", () => {
  it("publishes one fixed application-owned contract dependency requirement", () => {
    expectRegistryRule(explicitPortDependencies, {
      code: "BOUNDARY-039",
      provider: "monoatlas",
      certainty: "static-approximation",
      defaultSeverity: "error",
      executors: [expect.objectContaining({
        provider: "monoatlas",
        integration: "custom-eslint-rule",
        rule: "local/explicit-port-dependencies",
      })],
    });
    expect(explicitPortDependencies.subject).toBe("dependency-edge");
    expect(explicitPortDependencies.fix).toMatch(/application\/ports/);
  });
});
