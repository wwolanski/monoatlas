import { describe, expect, it } from "vitest";

import { reactPlatform } from "@/domain/rules/registry/project/react-platform.js";

describe("DEPS-007 React platform", () => {
  it("publishes deterministic native-provider metadata", () => {
    expect(reactPlatform).toMatchObject({
      code: "DEPS-007",
      capability: "project.ui.react-runtime",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "repoatlas",
          integration: "native",
          rule: "react-platform",
        },
      ],
    });
  });
});
