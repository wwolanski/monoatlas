import { createReferenceArchitecture, getArchitecturePolicyProjection, resolveArchitecturePolicyModel } from "@monoatlas/analyzer/architecture";
import { describe, expect, it } from "vitest";

import { policyTargetExplanation, policyTargetStatus } from "@explorer/features/architecture-explorer/ui/model/inspection-projection.js";

import type { PolicyTarget } from "@explorer/features/architecture-explorer/ui/model/inspection-projection.types.js";

function targetWithPermissions(permissions: PolicyTarget["subjects"][number]["permission"][]): PolicyTarget {
  return { path: "src", kind: "directory", effects: [], subjects: permissions.map((permission) => ({ subject: "test-activity", permission, presence: "out-of-scope" })) };
}

describe("inspection policy projection", () => {
  it("summarizes distinct permissions across all subjects as mixed", () => {
    expect(policyTargetStatus(targetWithPermissions(["allowed", "forbidden"]))).toBe("mixed");
  });

  it("summarizes an empty subject list as out of scope", () => {
    expect(policyTargetStatus(targetWithPermissions([]))).toBe("out-of-scope");
  });

  it("explains a model-derived mixed target with its conditions and permission differences", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: {
      decisions: { "ui-hooks": "directory", "ui-model": "directory", "ui-local-state": "components-and-hooks" },
    } });
    const model = resolveArchitecturePolicyModel({ references: [reference] });
    const projection = getArchitecturePolicyProjection(model, { effectId: "ui-local-state" });
    const target = projection.nodes.find(({ path }) => path === "src/features/orders/ui");

    expect(target).toBeDefined();
    if (!target) throw new Error("Missing mixed UI projection target");
    expect(policyTargetStatus(target)).toBe("mixed");

    const explanation = policyTargetExplanation(target, projection.effects);
    expect(explanation.conditions).toContain("Applies only to recognized React useState/useReducer calls and supported aliases or static re-exports.");
    expect(explanation.differences).toContain("Forbidden: This folder.");
    expect(explanation.differences.join(" ")).toContain("components");
    expect(explanation.differences).toContain("Out of scope: model, model/view-model.ts.");
  });
});
