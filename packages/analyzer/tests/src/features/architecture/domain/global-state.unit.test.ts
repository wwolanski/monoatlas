import { describe, expect, it } from "vitest";

import { getArchitectureOptions } from "#src/features/architecture/domain/decision-options.js";
import { resolveLibraryIntegrations } from "#src/features/architecture/domain/library-integrations.js";
import { createReferenceArchitecture, normalizeArchitecture } from "#src/features/architecture/domain/reference.js";
import { architectureConfigSchema } from "#src/features/architecture/domain/schema.js";
import { getSeedExclusionReason } from "#src/features/architecture/domain/seed-selection.js";
import { repositoryLibraryIntegrations } from "#src/features/repository/infrastructure/observation/library-integration-observation.js";

const paths = { source: "client", features: "client/features", packages: null, tests: null };
const reference = (decisions = {}, featureName = "orders") => createReferenceArchitecture({
  paths, featureName, architecture: { extensions: { "global-state": true }, decisions },
});

describe("global state architecture", () => {
  it("is optional and has no empty legacy starter when disabled", () => {
    const result = createReferenceArchitecture({ paths });
    expect(result.nodes.some((node) => node.path.startsWith("client/app/state"))).toBe(false);
  });
  it.each(["react", "zustand", "custom"])("resolves %s under the repository owner with two selector layouts", (engine) => {
    for (const selectors of ["colocated", "directory"]) {
      const result = reference({ "global-state-engine": engine, "global-state-selectors": selectors });
      const store = result.nodes.find((node) => node.nodeId === "repository.global-state");
      expect(store).toMatchObject({ owner: "repository", path: "client/app/state/store", statePolicy: { module: "global-state", engine } });
      expect(result.nodes.some((node) => node.path === "client/app/state/selectors")).toBe(selectors === "directory");
      expect(result.decisionRecord.find((decision) => decision.id === "global-state-engine")).toMatchObject({ scope: "repository", owner: "repository" });
      expect(store!.rules).toEqual(expect.arrayContaining(["STATE-001", "STATE-003", "STATE-006", "STATE-007", "STATE-008"]));
    }
  });
  it("has identical global nodes for independent feature configurations", () => {
    const architecture = { extensions: { "global-state": true }, features: {
      orders: { extensions: { "ui-state": true }, decisions: { "ui-state-engine": "zustand" } },
      billing: { extensions: { "client-state": true }, decisions: { "state-selectors": "directory" } },
    } };
    const nodes = (featureName: string) => createReferenceArchitecture({ paths, architecture, featureName }).nodes
      .filter((node) => node.module === "global-state");
    expect(nodes("orders")).toEqual(nodes("billing"));
  });
  it("does not advertise repository extension changes as available inside a feature", () => {
    const result = reference();
    const choices = getArchitectureOptions(result, result.nodes.find((node) => node.role === "feature")!, { featureName: "orders" });
    const global = choices.extensions.find((entry) => entry.id === "global-state");
    expect(global!.options.every((entry) => !entry.available && entry.reasons.some((reason) => reason.code === "repository-scope"))).toBe(true);
  });
  it("rejects both decision and extension overrides in a feature", () => {
    for (const selections of [{ decisions: { "global-state-engine": "zustand" } }, { extensions: { "global-state": true } }]) {
      expect(() => normalizeArchitecture({ features: { orders: selections } })).toThrow(/repository-scoped/);
    }
  });
  it("publishes global choices only at repository scope in the schema", () => {
    expect(architectureConfigSchema.properties.extensions.properties).toHaveProperty("global-state");
    for (const feature of Object.values(architectureConfigSchema.properties.features.patternProperties)) {
      expect(feature.properties.extensions.properties).not.toHaveProperty("global-state");
      expect(feature.properties.decisions.properties).not.toHaveProperty("global-state-engine");
    }
  });
  it("rejects removed selector-file choice and incompatible React access", () => {
    expect(() => reference({ "global-state-selectors": "file" })).toThrow(/colocated, directory/);
    expect(() => reference({ "global-state-binding": "direct" })).toThrow(/requires global-state-binding=hooks/);
    expect(() => reference({ "global-state-access": "direct" })).toThrow(/requires global-state-access=actions/);
  });
  it("allows deliberate direct Zustand consumption and custom stores", () => {
    expect(() => reference({ "global-state-engine": "zustand", "global-state-binding": "direct", "global-state-access": "direct" })).not.toThrow();
    expect(reference({ "global-state-engine": "custom" }).nodes.find((node) => node.nodeId === "repository.global-state")!.statePolicy!.status).toBe("contract-only");
  });
  it.each(["react", "zustand"])("explains seed requirements without making runtime files mandatory in existing %s repos", (engine) => {
    const result = reference({ "global-state-engine": engine, "global-state-selectors": "directory" });
    for (const id of ["repository.app-providers", "repository.global-state.definition", "repository.global-state.selectors-definition"]) {
      const node = result.nodes.find((item) => item.nodeId === id);
      expect(node!.presence).toBe("optional");
      expect(getSeedExclusionReason(node!, result)).toBeNull();
    }
    const custom = reference({ "global-state-engine": "custom" });
    expect(getSeedExclusionReason(custom.nodes.find((item) => item.nodeId === "repository.global-state.definition")!, custom)).toBeNull();
  });
  it("does not require a state dependency in every feature manifest", () => {
    const architecture = { extensions: { "global-state": true }, decisions: { "global-state-engine": "zustand" }, features: { orders: {}, billing: {} } };
    const settings = repositoryLibraryIntegrations({ root: "/monoatlas-test-nonexistent", architecture, paths });
    const global = settings.find((item) => item.integration.id === "zustand-global-state");
    expect(global).toMatchObject({ repositoryActive: true, activeFeatures: [] });
    expect(Object.values(global!.features).every((item) => !item.active)).toBe(true);
    expect(resolveLibraryIntegrations(reference({ "global-state-engine": "zustand" }))).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "zustand-global-state", owner: "repository", scope: "repository" }),
    ]));
  });
});
