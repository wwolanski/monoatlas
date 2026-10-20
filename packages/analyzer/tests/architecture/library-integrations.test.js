import { describe, expect, it } from "vitest";

import {
  architectureDecisionCatalog,
  collectLibraryIntegrationDependencies,
  createReferenceArchitecture,
  createSeedDesign,
  getSeedExampleAvailability,
  libraryIntegrationCatalog,
  resolveLibraryIntegrations,
  validateLibraryIntegrationCatalog,
} from "@/architecture/index.js";

const architecture = {
  extensions: { "backend-integration": true, "server-cache": true },
  features: { orders: { decisions: { "server-cache-library": "tanstack-query" } } },
};
const reference = (featureName = "orders") => createReferenceArchitecture({ architecture, featureName });

function compositeCatalog() {
  const catalog = structuredClone(libraryIntegrationCatalog);
  const decisions = structuredClone(architectureDecisionCatalog);
  decisions.decisions["fixture-library"] = { ...decisions.decisions["server-cache-library"],
    options: { fixture: { policies: ["tanstack-query"] } }, default: "fixture" };
  catalog.integrations.fixture = {
    ...structuredClone(catalog.integrations["tanstack-query"]),
    decision: "fixture-library", value: "fixture", seed: undefined, eslintAdapter: undefined,
    packages: [{ ...structuredClone(catalog.integrations["tanstack-query"].packages[0]), name: "fixture-library" }],
  };
  const selected = { ...reference(), decisionRecord: [...reference().decisionRecord,
    { id: "fixture-library", value: "fixture", active: true }] };
  return { catalog, decisions, selected };
}

describe("library integration contract", () => {
  it("resolves feature choices independently and contributes dependencies without a runtime", () => {
    expect(validateLibraryIntegrationCatalog()).toBe(libraryIntegrationCatalog);
    expect(resolveLibraryIntegrations(reference())).toMatchObject([{ id: "tanstack-query", owner: "orders" }]);
    expect(resolveLibraryIntegrations(reference("billing"))).toEqual([]);
    expect(collectLibraryIntegrationDependencies([reference(), reference("billing")])).toEqual({
      "@tanstack/query-core": "5.104.5", "@tanstack/react-query": "5.104.5",
    });
    expect(() => resolveLibraryIntegrations(reference(), { runtime: "unknown-runtime" })).toThrow(/does not support runtime/);
  });

  it("supports independent declarative integrations without executable adapters or examples", () => {
    const { catalog, decisions, selected } = compositeCatalog();
    expect(validateLibraryIntegrationCatalog(catalog, { architectureCatalog: decisions })).toBe(catalog);
    expect(resolveLibraryIntegrations(selected, { catalog }).map((entry) => entry.id)).toEqual(["tanstack-query", "fixture"]);
    expect(collectLibraryIntegrationDependencies([selected], { catalog })).toHaveProperty("fixture-library", "5.104.5");
    catalog.integrations.fixture.packages[0].name = "@tanstack/query-core";
    catalog.integrations.fixture.packages[0].version = "5.104.4";
    expect(() => collectLibraryIntegrationDependencies([selected], { catalog })).toThrow(/conflicting seed versions/);
  });

  it("checks required integrations, conflicts and cycles before materialization", () => {
    const { catalog, decisions, selected } = compositeCatalog();
    catalog.integrations["tanstack-query"].requires = ["fixture"];
    expect(() => resolveLibraryIntegrations(reference(), { catalog })).toThrow(/requires "fixture"/);
    expect(resolveLibraryIntegrations(selected, { catalog })).toHaveLength(2);
    catalog.integrations.fixture.conflicts = ["tanstack-query"];
    expect(() => resolveLibraryIntegrations(selected, { catalog })).toThrow(/cannot own the same/);
    catalog.integrations.fixture.conflicts = [];
    catalog.integrations.fixture.requires = ["tanstack-query"];
    expect(() => validateLibraryIntegrationCatalog(catalog, { architectureCatalog: decisions })).toThrow(/dependency cycle/);
  });

  it.each([
    ["decision", (entry) => { entry.decision = "missing"; }, /unknown architecture decision/],
    ["scope", (entry) => { entry.scope = "repository"; }, /scope must match/],
    ["runtime", (entry) => { entry.runtimes = ["missing"]; }, /unknown reference/],
    ["role", (entry) => { entry.packages[0].featureRoles = ["missing"]; }, /unknown reference/],
    ["node", (entry) => { entry.seed.requiredNodes = ["missing"]; }, /unknown reference/],
    ["version", (entry) => { entry.packages[0].version = "6.0.0"; }, /supported release/],
    ["example", (entry) => { entry.seed.example = "missing"; }, /seed example/],
    ["policy check", (entry) => { entry.checks.usage.push("QUERY-999"); }, /must be bound/],
  ])("rejects invalid %s references", (_name, mutate, message) => {
    const catalog = structuredClone(libraryIntegrationCatalog);
    mutate(catalog.integrations["tanstack-query"]);
    expect(() => validateLibraryIntegrationCatalog(catalog)).toThrow(message);
  });

  it("validates optional examples against runtime and the selected feature integration", () => {
    expect(getSeedExampleAvailability("tanstack-query-orders", reference(), "react-vite").available).toBe(true);
    expect(getSeedExampleAvailability("tanstack-query-orders", reference(), null).available).toBe(false);
    expect(getSeedExampleAvailability("tanstack-query-orders", reference("billing"), "react-vite").available).toBe(false);
    expect(() => createSeedDesign({ architecture, featureNames: ["orders"],
      selection: { examples: [{ id: "tanstack-query-orders", owner: "orders" }] } })).toThrow(/react-vite runtime/);
  });
});
