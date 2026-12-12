import { describe, expect, it } from "vitest";

import { reactPlatformRules } from "#src/features/rules/domain/registry/project/react-platform.js";

describe("DEPS-013 React runtime version rule", () => {
  it("declares exact React and React DOM version equality as a native manifest check", () => {
    expect(reactPlatformRules.matchingRuntimeVersions).toMatchObject({
      code: "DEPS-013", family: "DEPS", subject: "package-manifest",
      capability: "project.ui.react-runtime", certainty: "deterministic", defaultSeverity: "error",
      executors: [{ provider: "monoatlas", integration: "native", rule: "react-platform" }],
    });
  });
});
