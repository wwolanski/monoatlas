import { describe, expect, it } from "vitest";

import { architectureMessages } from "@/domain/rules/registry/architecture/index.js";

describe("architectureMessages", () => {
  it("exports unique active successors for architecture requirements", () => {
    const values = Object.values(architectureMessages);
    expect(new Set(values.map(({ code }) => code)).size).toBe(values.length);
    expect(values.map(({ code }) => code)).not.toContain("ARCH-033");
    expect(values.map(({ code }) => code)).toEqual(expect.arrayContaining([
      "BOUNDARY-033", "BOUNDARY-034", "PURITY-001", "PURITY-002", "PLACEMENT-002",
      "BOUNDARY-014", "BOUNDARY-015", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023",
      "BOUNDARY-024", "BOUNDARY-025",
    ]));
  });
});
