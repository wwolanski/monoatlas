import { describe, expect, it } from "vitest";

import {
  architectureDecisionCatalog,
  createReferenceArchitecture,
  type DecisionReferenceArchitecture,
  type ReferenceArchitecture,
} from "@repoatlas/analyzer/architecture";
import { architectureRequirementsEnabled } from "@web/features/structure/domain/architecture-requirements.js";

describe("shared architecture API types", () => {
  it("accepts both single and multiple extension requirements in decision definitions", () => {
    const single = architectureDecisionCatalog.decisions["api-operations"].requires;
    const multiple = architectureDecisionCatalog.extensions["server-cache"].requires;

    expect(single).toBe("backend-integration");
    expect(multiple).toEqual(["backend-integration"]);
    expect(architectureRequirementsEnabled(single, { "backend-integration": true })).toBe(true);
    expect(architectureRequirementsEnabled(multiple, { "backend-integration": false })).toBe(false);
    expect(architectureRequirementsEnabled(multiple, { "backend-integration": true })).toBe(true);
  });

  it("returns the declared v2 reference shape from the default resolver", () => {
    const reference: DecisionReferenceArchitecture = createReferenceArchitecture({ featureName: "orders" });

    expect(reference).toMatchObject({
      profile: "feature-layered",
      version: 2,
      architecture: { version: 2, blueprint: "feature-layered" },
    });
    expect(reference.decisionRecord).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "api-operations", value: "flat" }),
    ]));
    expect(reference.nodes.every(({ provenance, policyIds }) => Array.isArray(provenance) && Array.isArray(policyIds))).toBe(true);
  });

  it("types explicit legacy resolver output through the shared union", () => {
    const reference: ReferenceArchitecture = createReferenceArchitecture({
      architecture: { apiStyle: "dto" },
    });

    expect(reference.version).toBe(1);
    expect(reference.nodes.some(({ path }) => path.endsWith("/api/dto"))).toBe(true);
  });
});
