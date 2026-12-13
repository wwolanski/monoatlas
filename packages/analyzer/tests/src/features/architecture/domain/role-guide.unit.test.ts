import { describe, expect, it } from "vitest";

import { architectureDecisionCatalog, createReferenceArchitecture, getRoleGuide } from "@monoatlas/analyzer/architecture";

describe("architecture role guides", () => {
  it("provides a plain-language guide for every React reference role", () => {
    const extensions = Object.fromEntries(Object.keys(architectureDecisionCatalog.extensions).map((id) => [id, true]));
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: { extensions } });
    const roles = new Set(reference.nodes.map(({ role }) => role));
    for (const role of roles) {
      const guide = getRoleGuide(role);
      expect(guide.label).not.toBe("Other");
      expect(Object.keys(guide)).toEqual(["label", "purpose", "example", "avoid"]);
      expect(Object.values(guide).every((value) => typeof value === "string" && value.length > 0)).toBe(true);
    }
  });

  it("explains domain work with a concrete order example", () => {
    expect(getRoleGuide("domain")).toMatchObject({
      label: "Domain",
      example: "Check if an order can be cancelled.",
    });
  });

  it("returns a safe guide for unknown role values", () => {
    expect(getRoleGuide("custom-role")).toMatchObject({ label: "Other" });
    expect((getRoleGuide as (role: string | null) => ReturnType<typeof getRoleGuide>)(null)).toMatchObject({ label: "Other" });
  });
});
