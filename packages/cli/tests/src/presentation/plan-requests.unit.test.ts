import { describe, expect, it } from "vitest";

import { planRequestTopics } from "#cli/presentation/plan-requests.js";

describe("package plan request examples", () => {
  it("shows the complete feature-layered package architecture shape", async () => {
    const examples = planRequestTopics["configure-package"].examples;
    const generated = typeof examples === "function" ? await examples() : examples;
    expect(generated).toHaveLength(2);
    expect(generated[1]).toMatchObject({
      architecture: {
        decisions: {
          layout: "feature-layered",
          layers: { application: "src/features/{feature}/application" },
        },
        features: {
          orders: {
            extensions: { "ports-and-adapters": false },
            decisions: { "ports-and-adapters-layout": null, "public-entries": ["api.ts"] },
          },
        },
      },
    });
  });
});
