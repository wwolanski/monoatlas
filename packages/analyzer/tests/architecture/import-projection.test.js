import { describe, expect, it } from "vitest";
import {
  createReferenceArchitecture, createSeedDesign, createSeedProject,
  getArchitectureImportProjection, resolveArchitectureImportModel,
} from "@/architecture/index.js";

function projectModel(options = {}) {
  const project = createSeedProject(createSeedDesign({ featureNames: ["orders", "cart"], paths: { source: "src" }, ...options }));
  return { project, model: resolveArchitectureImportModel({ references: project.references, nodes: project.entries }) };
}

function target(model, source, destination) {
  return getArchitectureImportProjection(model, source).targets.find((entry) => entry.path === destination);
}

describe("architecture import projection", () => {
  it("projects actual role boundaries, public entrypoints and mixed target folders", () => {
    const { model } = projectModel();
    const source = "src/features/orders/ui";
    expect(target(model, source, "src/features/orders/application").status).toBe("allowed");
    expect(target(model, source, "src/features/orders/infrastructure")).toMatchObject({ status: "forbidden", ruleIds: ["ARCH-006"] });
    expect(target(model, source, "src/app")).toMatchObject({ status: "forbidden", ruleIds: ["ARCH-026"] });
    expect(target(model, source, "src/features/orders/index.ts")).toMatchObject({ status: "forbidden", ruleIds: ["ARCH-020"] });
    expect(target(model, source, "src/features/cart/index.ts").status).toBe("allowed");
    expect(target(model, source, "src/features/cart/application")).toMatchObject({ status: "forbidden", ruleIds: ["ARCH-007"] });
    expect(target(model, source, "src/features/cart").status).toBe("partial");
    expect(target(model, source, "src/shared").status).toBe("partial");
    expect(target(model, source, "src/shared/domain").status).toBe("allowed");
    expect(target(model, source, "src/shared/http")).toMatchObject({ status: "forbidden", ruleIds: ["ARCH-026"] });
    expect(target(model, source, "e2e")).toMatchObject({ status: "forbidden", ruleIds: ["ARCH-011"] });
  });

  it("distinguishes shared ownership from feature public accessibility", () => {
    const { model } = projectModel();
    expect(target(model, "src/app", "src/features/cart/index.ts").status).toBe("allowed");
    expect(target(model, "src/shared/lib", "src/features/cart/index.ts")).toMatchObject({ status: "forbidden", ruleIds: ["ARCH-024"] });
    expect(target(model, "src/shared/lib", "src/app")).toMatchObject({ status: "forbidden", ruleIds: ["ARCH-025"] });
    expect(target(model, "src/features/orders/composition", "src/features/orders/infrastructure").status).toBe("allowed");
  });

  it("aggregates a source folder containing layers with different permissions", () => {
    const { model } = projectModel();
    expect(target(model, "src/features/orders", "src/features/orders/infrastructure").status).toBe("partial");
    expect(target(model, "src/features/orders", "src/app").status).toBe("forbidden");
  });

  it("resolves renamed layers and relocated roots without frontend path assumptions", () => {
    const { model } = projectModel({ paths: { source: "client/src", features: "client/src/modules" },
      architecture: { layers: { ui: "presentation", infrastructure: "adapters", application: "usecases" } } });
    expect(model.sources).toContain("client");
    expect(target(model, "client/src/modules/orders/presentation", "client/src/modules/orders/adapters").status).toBe("forbidden");
    expect(target(model, "client/src/modules/orders/presentation", "client/src/modules/orders/usecases").status).toBe("allowed");
  });

  it("follows the selected transport boundary when decisions change", () => {
    const shared = projectModel({ architecture: { extensions: { "backend-integration": true }, decisions: { "http-client": "shared" } } });
    const local = projectModel({ architecture: { extensions: { "backend-integration": true }, decisions: { "http-client": "feature" } } });
    expect(target(shared.model, "src/features/orders/ui", "src/shared/http").ruleIds).toContain("ARCH-026");
    expect(target(local.model, "src/features/orders/ui", "src/features/orders/infrastructure/http").ruleIds).toContain("ARCH-006");
    expect(target(local.model, "src/features/orders/ui", "src/shared/http")).toBeUndefined();
    expect(target(local.model, "src/features/orders/infrastructure", "src/features/orders/infrastructure/http").status).toBe("allowed");
  });

  it("does not turn runtime event flows into import permissions", () => {
    const { project, model } = projectModel({ architecture: { extensions: { "backend-integration": true, "server-cache": true },
      decisions: { "cache-invalidation": "events" } } });
    expect(project.references[0].flows).toContainEqual(expect.objectContaining({ from: "application", to: "server-cache", kind: "event" }));
    expect(target(model, "src/features/orders/application", "src/features/orders/infrastructure/api/cache")).toMatchObject({ status: "forbidden", ruleIds: ["ARCH-004"] });
    expect(target(model, "src/features/orders/composition", "src/features/orders/infrastructure/api/cache").status).toBe("allowed");
  });

  it("marks state imports as conditional instead of claiming symbol or usage validity", () => {
    const { model } = projectModel({ architecture: { extensions: { "client-state": true },
      decisions: { "state-engine": "zustand", "state-binding": "hooks", "state-selectors": "directory" } } });
    expect(target(model, "src/features/orders/ui/components", "src/features/orders/application/state/store")).toMatchObject({
      status: "conditional", ruleIds: ["ARCH-030"],
    });
    expect(target(model, "src/features/orders/domain", "src/features/orders/application/state/store").status).toBe("forbidden");
    expect(target(model, "src/features/orders/application/state/selectors", "src/features/orders/application/state/store").ruleIds).toEqual(["ARCH-029", "ARCH-030"]);
    expect(target(model, "src/features/orders/application/state/store", "src/features/orders/application/ports").ruleIds).toEqual(["ARCH-028", "ARCH-030"]);
  });

  it("honors per-feature state choices in the resolved scopes", () => {
    const { model } = projectModel({ architecture: { extensions: { "client-state": true },
      features: { orders: { decisions: { "state-engine": "zustand", "state-binding": "hooks" } } } } });
    const stores = model.nodes.filter((node) => node.path.endsWith("/application/state/store"));
    expect(stores.find((node) => node.path.includes("/orders/")).targetContexts[0].statePolicy.engine).toBe("zustand");
    expect(stores.find((node) => node.path.includes("/cart/")).targetContexts[0].statePolicy.engine).toBe("custom");
  });

  it("keeps tooling, assets, package roots and test sources outside eligible production sources", () => {
    const { model } = projectModel({ paths: { packages: "packages" } });
    for (const source of [".repoatlas", "src/assets", "packages", "e2e", "src/features/missing/ui"]) {
      expect(model.sources).not.toContain(source);
      const projection = getArchitectureImportProjection(model, source);
      expect(projection.available).toBe(false);
      expect(projection.targets.every((entry) => entry.status === "unavailable")).toBe(true);
    }
    expect(target(model, "src/features/orders/ui", ".repoatlas/config.yaml").status).toBe("unavailable");
  });

  it("respects exclusions and does not project absent destinations", () => {
    const { model } = projectModel({ selection: { excluded: [{ nodeId: "repository.app-routes", owner: "repository" }] } });
    expect(model.sources).not.toContain("src/app/routes");
    expect(target(model, "src/features/orders/ui", "src/app/routes")).toBeUndefined();
  });

  it("supports reference overlays and a serialized resolved model", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const before = JSON.stringify(reference);
    const model = resolveArchitectureImportModel({ references: [reference] });
    const roundtrip = JSON.parse(JSON.stringify(model));
    expect(getArchitectureImportProjection(roundtrip, "src/features/orders/ui")).toEqual(getArchitectureImportProjection(model, "src/features/orders/ui"));
    expect(model.enforcement).toBe("not-evaluated");
    expect(JSON.stringify(reference)).toBe(before);
    expect(() => getArchitectureImportProjection({ apiVersion: "wrong" }, "src")).toThrow("repoatlas.import-model/v1");
  });

  it("groups equivalent sources without losing same-feature versus foreign privacy", () => {
    const references = Array.from({ length: 40 }, (_, index) => createReferenceArchitecture({ featureName: `module${index}` }));
    const model = resolveArchitectureImportModel({ references });
    expect(target(model, "src/features/module0", "src/features/module0/domain").status).toBe("allowed");
    expect(target(model, "src/features", "src/features/module0/domain").status).toBe("partial");
    expect(target(model, "src/features", "src/app")).toMatchObject({ status: "forbidden", ruleIds: ["ARCH-026"] });
    const result = getArchitectureImportProjection(model, "src/features");
    const reversed = getArchitectureImportProjection(resolveArchitectureImportModel({ references: [...references].reverse() }), "src/features");
    const statuses = (projection) => projection.targets.map(({ path, status, ruleIds }) => ({ path, status, ruleIds })).sort((a, b) => a.path.localeCompare(b.path));
    expect(statuses(result)).toEqual(statuses(reversed));
  });

  it("does not assign fallback import permissions to code outside the closed structure", () => {
    const reference = createReferenceArchitecture();
    const model = resolveArchitectureImportModel({ references: [reference], nodes: [...reference.nodes,
      { path: "src/helpers", kind: "directory" }, { path: "src/helpers/request.ts", kind: "file" }] });
    expect(model.sources).not.toContain("src/helpers");
    expect(target(model, "src/features/example/ui", "src/helpers/request.ts").status).toBe("unavailable");
  });

  it("rejects ambiguous input while accepting repeated consistent repository boundaries", () => {
    const reference = createReferenceArchitecture();
    expect(() => resolveArchitectureImportModel({ references: [reference, reference] })).not.toThrow();
    const conflicting = { ...reference, nodes: reference.nodes.map((node, index) => index === 0 ? { ...node, role: "other" } : node) };
    expect(() => resolveArchitectureImportModel({ references: [reference, conflicting] })).toThrow("Conflicting import boundaries");
    expect(() => resolveArchitectureImportModel({ references: [reference], nodes: [reference.nodes[0], reference.nodes[0]] })).toThrow("Duplicate import projection path");
    expect(() => resolveArchitectureImportModel({ nodes: [{ path: "../outside", kind: "directory" }] })).toThrow("normalized path");
    expect(() => resolveArchitectureImportModel({ references: [{ ...reference, version: 1 }] })).toThrow("v2 feature-layered");
  });
});
