import { describe, expect, it } from "vitest";

import { architectureMessages } from "#src/features/rules/domain/registry/architecture/index.js";

describe("architectureMessages", () => {
  it("exports unique active successors for architecture requirements", () => {
    const values = Object.values(architectureMessages);
    expect(new Set(values.map(({ code }) => code)).size).toBe(values.length);
    expect(values.map(({ code }) => code)).not.toContain("ARCH-033");
    expect(values.map(({ code }) => code)).toEqual(expect.arrayContaining([
      "BOUNDARY-033", "BOUNDARY-034", "PURITY-001", "PURITY-002", "PLACEMENT-002",
      "BOUNDARY-014", "BOUNDARY-015", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023",
      "BOUNDARY-024", "BOUNDARY-025",
      "BOUNDARY-045", "BOUNDARY-046", "API-007",
    ]));
  });

  it("keeps package contract requirements atomic and native", () => {
    expect(architectureMessages.browserPackageBoundary).toMatchObject({
      code: "BOUNDARY-045", subject: "dependency-edge",
      executors: expect.arrayContaining([expect.objectContaining({ provider: "monoatlas", integration: "native", rule: "workspace-graph" })]),
    });
    expect(architectureMessages.productionToolingPackageBoundary.code).toBe("BOUNDARY-046");
    expect(architectureMessages.publicContractTypeBoundary).toMatchObject({ code: "API-007", subject: "export-declaration" });
  });
});
