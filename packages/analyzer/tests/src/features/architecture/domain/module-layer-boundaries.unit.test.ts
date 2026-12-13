import { describe, expect, it } from "vitest";

import { moduleLayerBoundaryRule } from "#src/features/architecture/domain/module-layer-boundaries.js";
import { packageLayerBoundaries } from "#src/features/architecture/domain/package-layers.js";

describe("module layer boundary requirements", () => {
  it("keeps shared role pairings and their public IDs in one domain predicate", () => {
    expect(moduleLayerBoundaryRule("domain", "application")).toBe("BOUNDARY-001");
    expect(moduleLayerBoundaryRule("domain", "infrastructure")).toBe("BOUNDARY-002");
    expect(moduleLayerBoundaryRule("domain", "ui")).toBe("BOUNDARY-003");
    expect(moduleLayerBoundaryRule("application", "infrastructure")).toBe("BOUNDARY-004");
    expect(moduleLayerBoundaryRule("application", "ui")).toBe("BOUNDARY-005");
    expect(moduleLayerBoundaryRule("ui", "infrastructure")).toBe("BOUNDARY-006");
    expect(moduleLayerBoundaryRule("infrastructure", "ui")).toBe("BOUNDARY-009");
    expect(moduleLayerBoundaryRule("domain", "presentation")).toBe("BOUNDARY-054");
    expect(moduleLayerBoundaryRule("presentation", "infrastructure")).toBe("BOUNDARY-047");
    expect(moduleLayerBoundaryRule("infrastructure", "presentation")).toBe("BOUNDARY-048");
    expect(moduleLayerBoundaryRule("shared", "feature")).toBe("BOUNDARY-019");
    expect(moduleLayerBoundaryRule("shared", "composition")).toBe("BOUNDARY-020");
    expect(moduleLayerBoundaryRule("feature", "composition")).toBe("BOUNDARY-021");
    expect(moduleLayerBoundaryRule("domain", "shared-ui")).toBe("BOUNDARY-022");
    expect(moduleLayerBoundaryRule("application", "shared-transport")).toBe("BOUNDARY-023");
    expect(moduleLayerBoundaryRule("shared", "module")).toBe("BOUNDARY-052");
    expect(moduleLayerBoundaryRule("feature", "app-wiring")).toBe("BOUNDARY-053");
  });

  it("retains package layer edges without treating HTTP presentation as React UI", () => {
    expect(packageLayerBoundaries.domain).toMatchObject({
      application: "BOUNDARY-001", infrastructure: "BOUNDARY-002", ui: "BOUNDARY-003", composition: "BOUNDARY-013",
    });
    expect(moduleLayerBoundaryRule("domain", "ui")).toBe("BOUNDARY-003");
    expect(moduleLayerBoundaryRule("domain", "presentation")).toBe("BOUNDARY-054");
    expect(moduleLayerBoundaryRule("application", "ui")).toBe("BOUNDARY-005");
    expect(moduleLayerBoundaryRule("application", "presentation")).toBe("BOUNDARY-055");
    expect(moduleLayerBoundaryRule("unknown", "ui")).toBeNull();
  });
});
