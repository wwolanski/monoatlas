import { describe, expect, it } from "vitest";

import { resolveArchitecturePolicyModel, getRuleArchitectureMetadata } from "#src/features/architecture/composition/policy-effects.js";
import { getRepositoryModelReference } from "#src/features/architecture/composition/repository-model.js";
import { evaluatePolicyEffect, getPolicyEffectProjection } from "#src/features/architecture/domain/policy-contract.js";
import { resolvePolicyEffectMetadata } from "#src/features/architecture/domain/policy-effect-metadata.js";
import { getArchitecturePolicyProjection } from "#src/features/architecture/domain/policy-projection.js";
import { resolveRuleApplications } from "#src/features/rules/composition/rule-applications.js";
import { architectureDecisionCatalog, createReferenceArchitecture } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const reference = createReferenceArchitecture({
  architecture: {
    extensions: { "backend-integration": true, "server-cache": true },
    features: { orders: { extensions: { "backend-integration": true, "server-cache": true } } },
  },
  featureName: "orders",
});
const effects = resolvePolicyEffectMetadata(architectureDecisionCatalog, [reference]).effects;
const effect = (definitionId: string) => effects.find((entry) => entry.definitionId === definitionId)!;
const roleNode = (role: string) => reference.nodes.find((node) => node.owner === "orders" && node.role === role)!;

describe("backend privacy policy effects", () => {
  it("resolves backend and cache activation with their decisions and existing checks", () => {
    const backend = effect("backend-adapter-privacy");
    const cache = effect("remote-cache-privacy");
    expect(backend).toMatchObject({ applicability: "applicable", module: "backend-integration", policy: "backend-privacy",
      parameters: { activation: "backend-integration", operations: "flat", contracts: "colocated" } });
    expect(cache).toMatchObject({ applicability: "applicable", module: "server-cache", policy: "cache-ownership",
      parameters: { activation: "server-cache", library: "none", invalidation: "colocated" } });
    expect(backend.checks.map(({ rule }) => rule)).toEqual(["BOUNDARY-004"]);
    expect(effect("backend-ui-adapter-privacy").checks.map(({ rule }) => rule)).toEqual(["BOUNDARY-006"]);
    expect(effect("backend-public-api-privacy").checks.map(({ rule }) => rule)).toEqual(["API-001"]);
    expect(getPolicyEffectProjection("backend-adapter-privacy").support).toBe("spatial");
    expect(getPolicyEffectProjection("remote-cache-privacy").support).toBe("spatial");
    expect(getRuleArchitectureMetadata("API-001").effects.map(({ id }) => id)).toEqual(
      expect.arrayContaining(["backend-public-api-privacy", "remote-cache-public-api-privacy"]));
    expect(getRuleArchitectureMetadata("BOUNDARY-004").projection.support).toBe("spatial");
  });

  it("includes the resolved effects in the shared spatial projection", () => {
    const model = resolveArchitecturePolicyModel({ references: [reference] });
    const projection = getArchitecturePolicyProjection(model, { effectId: "remote-cache-privacy", owner: "orders" });
    expect(projection.status).toBe("ready");
    expect(projection.effects).toHaveLength(1);
    expect(projection.nodes.length).toBeGreaterThan(0);
    expect(projection.nodes.some(({ effects }) => effects.some(({ definitionId }) => definitionId === "remote-cache-privacy"))).toBe(true);
  });

  it("keeps effect parameters out of rule contexts that do not declare them", () => {
    const { applications } = resolveRuleApplications({ references: [reference] });
    expect(applications.find(({ ruleId, owner }) => ruleId === "BOUNDARY-004" && owner === "orders"))
      .toMatchObject({ parameters: {}, target: { id: "backend-requirement:orders:BOUNDARY-004", paths: expect.any(Array) } });
  });

  it("joins backend and cache checks into one requirement while retaining both effect origins", () => {
    const { applications } = resolveRuleApplications({ references: [reference] });
    const pairs = {
      "BOUNDARY-004": ["backend-adapter-privacy", "remote-cache-privacy"],
      "BOUNDARY-006": ["backend-ui-adapter-privacy", "remote-cache-ui-privacy"],
      "API-001": ["backend-public-api-privacy", "remote-cache-public-api-privacy"],
    };
    for (const [ruleId, expectedOrigins] of Object.entries(pairs)) {
      const merged = applications.filter(({ ruleId: id, owner, origins }) => id === ruleId && owner === "orders" &&
        expectedOrigins.every((effectId) => origins.some((origin) => (origin as { effectId: string }).effectId === effectId)));
      expect(merged).toHaveLength(1);
      expect(merged[0].target.id).toBe(`backend-requirement:orders:${ruleId}`);
      expect(merged[0].conditions.map((condition) => (condition as { id: string }).id)).toEqual(["recognized-boundary"]);
      expect(merged[0].origins.map((origin) => (origin as { effectId: string }).effectId)).toEqual(expect.arrayContaining(expectedOrigins));
    }
    expect(effect("backend-adapter-privacy").conditions.map((condition) => (condition as { id: string }).id)).toContain("behavior-review");
    expect(effect("remote-cache-privacy").conditions.map((condition) => (condition as { id: string }).id)).toContain("cache-behavior-review");
  });

  it("qualifies repeated feature IDs by their client application in a repository model", () => {
    const config = repositoryModelConfig({
      apps: [
        { id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] },
        { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["orders"] },
      ],
      servers: [], packages: [], unmanaged: [],
    });
    for (const app of [config.applications.storefront, config.applications.admin]) {
      const decisions = { "api-operations": "flat", "api-contracts": "colocated",
        "server-cache-library": "none", "cache-invalidation": "colocated" };
      app.architecture.extensions["backend-integration"] = true;
      app.architecture.extensions["server-cache"] = true;
      app.architecture.features.orders.extensions["backend-integration"] = true;
      app.architecture.features.orders.extensions["server-cache"] = true;
      app.architecture.decisions = { ...app.architecture.decisions, ...decisions };
      app.architecture.features.orders.decisions = { ...app.architecture.features.orders.decisions, ...decisions };
    }

    const model = getRepositoryModelReference(config);
    const apps = model.applications.map((app) => ({
      id: app.id,
      effects: app.policy!.effects.filter(({ definitionId }) => definitionId === "backend-adapter-privacy"),
    }));
    expect(apps.map(({ id, effects }) => [id, (effects[0] as { repositoryOwner?: object })?.repositoryOwner])).toEqual([
      ["storefront", { kind: "business-unit", applicationId: "storefront", unitId: "orders", workspaceId: "storefront" }],
      ["admin", { kind: "business-unit", applicationId: "admin", unitId: "orders", workspaceId: "admin" }],
    ]);
    expect(apps[0].effects[0].instanceId).not.toBe(apps[1].effects[0].instanceId);
  });

  it.each([
    ["backend-adapter-privacy", "application"], ["backend-ui-adapter-privacy", "ui"], ["backend-public-api-privacy", "public-entry"],
    ["remote-cache-privacy", "application"], ["remote-cache-ui-privacy", "ui"], ["remote-cache-public-api-privacy", "public-entry"],
  ])("projects %s by its resolved owner and role", (id, role) => {
    const selected = effect(id);
    const node = role === "public-entry" ? reference.nodes.find(({ nodeId }) => nodeId === "feature.public-entry")! : roleNode(role);
    expect(evaluatePolicyEffect(selected, { reference, node })).toMatchObject({
      permission: "conditional",
      conditions: expect.arrayContaining([expect.objectContaining({ id: "private-backend-adapter" })]),
    });
    expect(evaluatePolicyEffect(selected, { reference, node: { ...node, owner: "billing" } }).permission).toBe("out-of-scope");
    expect(evaluatePolicyEffect(selected, { reference, node: roleNode("infrastructure") }).permission).toBe("out-of-scope");
  });

  it("keeps disabled backend choices out of the projection", () => {
    const disabled = createReferenceArchitecture({
      architecture: { extensions: { "backend-integration": false }, features: { orders: { extensions: { "backend-integration": false } } } },
      featureName: "orders",
    });
    const inactive = resolvePolicyEffectMetadata(architectureDecisionCatalog, [disabled]).effects.find(({ definitionId }) => definitionId === "backend-adapter-privacy");
    expect(inactive!.applicability).toBe("out-of-scope");
    expect(evaluatePolicyEffect(inactive!, { reference: disabled, node: roleNode("ui") }).permission).toBe("out-of-scope");
  });
});
