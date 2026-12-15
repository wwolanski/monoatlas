import { describe, expect, it } from "vitest";

import {
  architectureDecisionCatalog,
  createReferenceArchitecture,
  getArchitectureOptions,
  type DecisionReferenceArchitecture,
} from "@monoatlas/analyzer/architecture";
import { architectureRequirementsEnabled } from "@web/shared/lib/architecture-requirements.js";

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

  it("keeps local React state available while shared UI state remains optional", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const featureNode = reference.nodes.find(({ role }) => role === "feature");
    const uiNode = reference.nodes.find(({ module }) => module === "ui");
    const options = getArchitectureOptions(reference, featureNode ?? uiNode ?? null, { featureName: "orders" });

    expect(architectureDecisionCatalog.blueprints["feature-layered"].extensions["ui-state"]).toBe(false);
    expect(architectureDecisionCatalog.blueprints["feature-layered"].decisions["ui-state-engine"]).toBe("react");
    expect(reference.nodes.some(({ module, stateRole }) => module === "ui-state" && stateRole === "runtime")).toBe(false);
    expect(options.decisions.find(({ id }) => id === "ui-hooks")?.current.value).toBe("directory");
    expect(options.decisions.find(({ id }) => id === "ui-model")?.current.value).toBe("colocated");
    expect(reference.decisionRecord.find(({ id }) => id === "ui-hooks"))
      .toMatchObject({ value: "directory", source: "blueprint", active: true });
  });

  it("reports incompatible native UI state choices before they can be selected", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "ui-state": true },
    } });
    const featureNode = reference.nodes.find(({ role }) => role === "feature");
    const options = getArchitectureOptions(reference, featureNode ?? null, { featureName: "orders" });
    const binding = options.decisions.find(({ id }) => id === "ui-state-binding")?.options.find(({ value }) => value === "direct");
    const access = options.decisions.find(({ id }) => id === "ui-state-access")?.options.find(({ value }) => value === "direct");
    const engine = options.decisions.find(({ id }) => id === "ui-state-engine")?.options.find(({ value }) => value === "react");

    expect(engine).toMatchObject({ available: true, requires: ["ui-state"] });
    expect(binding).toMatchObject({ available: false, reasons: [expect.objectContaining({ code: "invalid-composition" })] });
    expect(access).toMatchObject({ available: false, reasons: [expect.objectContaining({ code: "invalid-composition" })] });
  });

  it("resolves inherited state presets and canonical UI locations", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "ui-state": true },
      decisions: { "ui-hooks": "directory", "ui-model": "directory" },
      features: { orders: { presets: { "ui-state": { preset: "encapsulated", version: 2 } } } },
    } });
    const featureNode = reference.nodes.find(({ role }) => role === "feature");
    const options = getArchitectureOptions(reference, featureNode ?? null, { featureName: "orders" });

    expect(reference.presetRecord).toMatchObject([{ module: "ui-state", preset: "encapsulated", version: 2 }]);
    expect(reference.decisionRecord.find(({ id }) => id === "ui-state-selectors"))
      .toMatchObject({ value: "directory", source: "preset", active: true });
    expect(reference.decisionRecord.find(({ id }) => id === "ui-state-engine"))
      .toMatchObject({ value: "react", source: "blueprint", active: true });
    expect(reference.decisionRecord.find(({ id }) => id === "ui-hooks"))
      .toMatchObject({ value: "directory", source: "configuration", active: true });
    expect(reference.nodes.map(({ path }) => path)).toEqual(expect.arrayContaining([
      "src/features/orders/ui/hooks",
      "src/features/orders/ui/hooks/ui-state",
      "src/features/orders/ui/model",
      "src/features/orders/ui/state",
      "src/features/orders/ui/providers/ui-state",
      "src/features/orders/ui/state/selectors/selectors.ts",
    ]));
    expect(reference.nodes.find(({ path }) => path === "src/features/orders/ui/providers/ui-state")?.statePolicy)
      .toMatchObject({ responsibility: "runtime", engine: "react", status: "runtime" });
    expect(options.presets.find(({ module }) => module === "ui-state")?.current?.preset).toBe("encapsulated");
  });

  it("rejects legacy architecture fields through the shared API", () => {
    expect(() => createReferenceArchitecture({
      architecture: {
        // @ts-expect-error apiStyle is a removed v1 field.
        apiStyle: "dto",
      },
    })).toThrow('architecture has unknown key "apiStyle"');
  });
});
