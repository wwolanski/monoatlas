import { describe, expect, it } from "vitest";

import {
  architectureDecisionCatalog,
  createReferenceArchitecture,
  getArchitectureOptions,
  type DecisionReferenceArchitecture,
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

  it("keeps feature profiles local and reports their effective decisions and deviations", () => {
    const withoutExtension = createReferenceArchitecture({ featureName: "orders" });
    const featureNode = withoutExtension.nodes.find(({ role }) => role === "feature");
    const unavailable = getArchitectureOptions(withoutExtension, featureNode ?? null, { featureName: "orders" });
    expect(unavailable.presets.find(({ module }) => module === "backend-integration")?.options.find(({ value }) => value === "advanced"))
      .toMatchObject({ available: false, requires: ["backend-integration"] });

    const reference = createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "backend-integration": true },
      features: { orders: {
        presets: { "backend-integration": { preset: "advanced", version: 1 } },
        decisions: { "api-operations": "flat" },
      } },
    } });
    expect(reference.extensionRecord.find(({ id }) => id === "backend-integration")?.enabled).toBe(true);
    expect(reference.presetRecord).toMatchObject([{ module: "backend-integration", preset: "advanced", status: "modified" }]);
    expect(reference.decisionRecord.find(({ id }) => id === "api-operations"))
      .toMatchObject({ value: "flat", source: "feature", deviation: true, preset: { value: "read-write" } });
    expect(reference.architecture.decisions["http-client"]).toBeUndefined();
  });

  it("rejects legacy architecture fields through the shared API", () => {
    expect(() => createReferenceArchitecture({
      architecture: {
        // @ts-expect-error apiStyle is a removed v1 field.
        apiStyle: "dto",
      },
    })).toThrow();
  });
});
