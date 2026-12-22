import { describe, expect, it } from "vitest";

import { switchExhaustiveness } from "#src/features/rules/domain/registry/typescript/switch-exhaustiveness.js";

describe("typed switch contract", () => {
  it("publishes one optional independently controlled requirement on both type-aware executors", () => {
    expect(switchExhaustiveness).toMatchObject({
      code: "TYPESCRIPT-008", kind: "rule", defaultSeverity: "error",
      configuration: { architecture: { status: "declared", effects: ["typed-switch-exhaustiveness"] } },
    });
    expect(switchExhaustiveness.executors).toContainEqual(expect.objectContaining({ provider: "oxlint", integration: "native", rule: "typescript/switch-exhaustiveness-check" }));
    expect(switchExhaustiveness.executors).toContainEqual(expect.objectContaining({ provider: "typescript-eslint", integration: "eslint-plugin", rule: "@typescript-eslint/switch-exhaustiveness-check" }));
  });
});
