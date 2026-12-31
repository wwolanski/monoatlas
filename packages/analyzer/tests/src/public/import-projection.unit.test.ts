import { describe, expect, it } from "vitest";

import {
  createReferenceArchitecture, createSeedDesign, createSeedProject,
  getArchitectureImportProjection, resolveArchitectureImportModel,
} from "#src/public/architecture.js";

type ImportNodes = NonNullable<NonNullable<Parameters<typeof resolveArchitectureImportModel>[0]>["nodes"]>;

function projectModel(options: Parameters<typeof createSeedDesign>[0] = {}, existingNodes: ImportNodes = []) {
  const project = createSeedProject(createSeedDesign({
    applications: { client: { kind: "react-client", root: "client" } }, featureNames: ["orders", "cart"], ...options,
    selection: { starters: true, ...options.selection },
  }));
  return { project, model: resolveArchitectureImportModel({ references: project.references, nodes: [...project.entries, ...existingNodes] }) };
}

function target(model: ReturnType<typeof projectModel>["model"], source: string, destination: string) {
  return getArchitectureImportProjection(model, source).targets.find((entry) => entry.path === destination);
}

describe("architecture import projection", () => {
  it.each(["react", "zustand", "custom"])("includes the %s engine contract in action directory import highlights", (engine) => {
    const { model } = projectModel({ architecture: { extensions: { "ui-state": true }, layers: { ui: "ui" },
      decisions: { "ui-state-engine": engine, "ui-state-actions": "directory" } } });
    expect(target(model, "client/src/features/orders/ui/state/actions", "client/src/features/orders/ui/state/store"))
      .toMatchObject({ status: "conditional", ruleIds: ["BOUNDARY-027", "STATE-001", "STATE-003", "STATE-006", "STATE-007", "STATE-008"] });
  });

  it("projects actual role boundaries, public entrypoints and mixed target folders", () => {
    const { model } = projectModel({}, [
      { path: "client/src/shared/domain/units.ts", kind: "file", owner: "repository", role: "domain" },
    ]);
    const source = "client/src/features/orders/ui";
    expect(target(model, source, "client/src/features/orders/application")).toMatchObject({ status: "conditional", ruleIds: ["BOUNDARY-033"] });
    expect(target(model, source, "client/src/features/orders/infrastructure")).toMatchObject({ status: "forbidden", ruleIds: ["BOUNDARY-006"] });
    expect(target(model, source, "client/src/app")).toMatchObject({ status: "forbidden", ruleIds: ["BOUNDARY-021"] });
    expect(target(model, source, "client/src/features/orders/index.ts")).toMatchObject({ status: "forbidden", ruleIds: ["BOUNDARY-016"] });
    expect(target(model, source, "client/src/features/cart/index.ts")!.status).toBe("allowed");
    expect(target(model, source, "client/src/features/cart/application")).toMatchObject({ status: "forbidden", ruleIds: ["BOUNDARY-007"] });
    expect(target(model, source, "client/src/features/cart")!.status).toBe("partial");
    expect(target(model, source, "client/src/shared")).toMatchObject({ status: "allowed", ruleIds: [] });
    expect(target(model, source, "client/src/shared/domain")!.status).toBe("allowed");
    expect(target(model, source, "client/src/shared/http")).toBeUndefined();
    expect(target(model, source, "client/tests")).toMatchObject({ status: "forbidden", ruleIds: ["BOUNDARY-010"] });
  });

  it("projects explicit-port dependencies from infrastructure into the owning application's declared ports", () => {
    const { model } = projectModel({ architecture: { extensions: { "ports-and-adapters": true } } });
    expect(target(model, "client/src/features/orders/infrastructure/storage", "client/src/features/orders/application/use-cases"))
      .toMatchObject({ status: "forbidden", ruleIds: ["BOUNDARY-039", "BOUNDARY-041"] });
    expect(target(model, "client/src/features/orders/infrastructure/storage", "client/src/features/orders/application/ports"))
      .toMatchObject({ status: "forbidden" });
    expect(target(model, "client/src/features/orders/infrastructure/storage", "client/src/features/orders/application/ports")!.ruleIds)
      .toContain("BOUNDARY-041");
    expect(target(model, "client/src/features/orders/infrastructure/storage", "client/src/features/orders/application"))
      .toMatchObject({ status: "forbidden", ruleIds: ["BOUNDARY-039", "BOUNDARY-041"] });
  });

  it("keeps explicit-port imports allowed when off and honors per-feature overrides", () => {
    const off = projectModel();
    expect(target(off.model, "client/src/features/orders/infrastructure/storage", "client/src/features/orders/application/use-cases"))
      .toMatchObject({ status: "allowed", ruleIds: [] });

    const overridden = projectModel({ architecture: { extensions: { "ports-and-adapters": true },
      features: { orders: { extensions: { "ports-and-adapters": false } } } } });
    expect(target(overridden.model, "client/src/features/orders/infrastructure/storage", "client/src/features/orders/application/use-cases"))
      .toMatchObject({ status: "allowed", ruleIds: [] });
    expect(target(overridden.model, "client/src/features/cart/infrastructure/storage", "client/src/features/cart/application/use-cases"))
      .toMatchObject({ status: "forbidden", ruleIds: ["BOUNDARY-039", "BOUNDARY-041"] });
  });

  it("distinguishes shared ownership from feature public accessibility", () => {
    const { model } = projectModel({}, [
      { path: "client/src/shared/lib", kind: "directory", owner: "repository", role: "shared" },
      { path: "client/src/shared/lib/text.ts", kind: "file", owner: "repository", role: "shared" },
    ]);
    expect(target(model, "client/src/app", "client/src/features/cart/index.ts")!.status).toBe("allowed");
    expect(target(model, "client/src/shared/lib", "client/src/features/cart/index.ts")).toMatchObject({ status: "forbidden", ruleIds: ["BOUNDARY-019"] });
    expect(target(model, "client/src/shared/lib", "client/src/app")).toMatchObject({ status: "forbidden", ruleIds: ["BOUNDARY-020"] });
    expect(target(model, "client/src/features/orders/composition", "client/src/features/orders/infrastructure")!.status).toBe("allowed");
  });

  it("aggregates a source folder containing layers with different permissions", () => {
    const { model } = projectModel();
    expect(target(model, "client/src/features/orders", "client/src/features/orders/infrastructure")!.status).toBe("partial");
    expect(target(model, "client/src/features/orders", "client/src/app")!.status).toBe("forbidden");
  });

  it("classifies CSS files as source contexts at feature and app UI owners", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const model = resolveArchitectureImportModel({ references: [reference], nodes: [
      { path: "src/features/orders/ui/components/Button.module.css", kind: "file", owner: "orders", role: "ui" },
      { path: "src/app/layout/AppLayout.module.css", kind: "file", owner: "repository", role: "ui" },
    ] });
    expect(model.nodes.find(({ path }) => path.endsWith("Button.module.css"))!.sourceContexts)
      .toEqual([expect.objectContaining({ type: "feature-ui", role: "ui", uiRole: "components", owner: "orders" })]);
    expect(model.nodes.find(({ path }) => path.endsWith("AppLayout.module.css"))!.sourceContexts)
      .toEqual([expect.objectContaining({ type: "app-composition", role: "ui", uiRole: "components", owner: "repository" })]);
  });

  it("resolves renamed layers and relocated roots without frontend path assumptions", () => {
    const { model } = projectModel({ applications: { client: { kind: "react-client", root: "web/client" } },
      architecture: { layers: { ui: "ui", infrastructure: "adapters", application: "usecases" } } });
    expect(model.sources).toContain("web/client/src");
    expect(target(model, "web/client/src/features/orders/ui", "web/client/src/features/orders/adapters")!.status).toBe("forbidden");
    expect(target(model, "web/client/src/features/orders/ui", "web/client/src/features/orders/usecases")).toMatchObject({ status: "conditional", ruleIds: ["BOUNDARY-033"] });
  });

  it("follows renamed infrastructure, application and ports boundaries", () => {
    const { model } = projectModel({ architecture: { extensions: { "ports-and-adapters": true },
      layers: { infrastructure: "adapters", application: "usecases" } } });
    expect(target(model, "client/src/features/orders/adapters/storage", "client/src/features/orders/usecases/use-cases"))
      .toMatchObject({ status: "forbidden", ruleIds: ["BOUNDARY-039", "BOUNDARY-041"] });
    expect(target(model, "client/src/features/orders/adapters/storage", "client/src/features/orders/usecases/ports"))
      .toMatchObject({ status: "forbidden" });
    expect(target(model, "client/src/features/orders/adapters/storage", "client/src/features/orders/usecases/ports")!.ruleIds)
      .toContain("BOUNDARY-041");
  });

  it("follows the selected transport boundary when decisions change", () => {
    const shared = projectModel({ architecture: { extensions: { "backend-integration": true }, decisions: { "http-client": "shared" } } });
    const local = projectModel({ architecture: { extensions: { "backend-integration": true }, decisions: { "http-client": "feature" } } });
    expect(target(shared.model, "client/src/features/orders/ui", "client/src/shared/http")!.ruleIds).toContain("BOUNDARY-023");
    expect(target(local.model, "client/src/features/orders/ui", "client/src/features/orders/infrastructure/http")!.ruleIds).toContain("BOUNDARY-006");
    expect(target(local.model, "client/src/features/orders/ui", "client/src/shared/http")).toBeUndefined();
    expect(target(local.model, "client/src/features/orders/infrastructure", "client/src/features/orders/infrastructure/http")!.status).toBe("allowed");
  });

  it("does not turn runtime event flows into import permissions", () => {
    const { project, model } = projectModel({ architecture: { extensions: { "backend-integration": true, "server-cache": true },
      decisions: { "cache-invalidation": "events" } } });
    expect(project.references[0].flows).toContainEqual(expect.objectContaining({ from: "application", to: "server-cache", kind: "event" }));
    expect(target(model, "client/src/features/orders/application", "client/src/features/orders/infrastructure/api/cache")).toMatchObject({ status: "forbidden", ruleIds: ["BOUNDARY-004"] });
    expect(target(model, "client/src/features/orders/composition", "client/src/features/orders/infrastructure/api/cache")!.status).toBe("allowed");
  });

  it("marks state imports as conditional instead of claiming symbol or usage validity", () => {
    const { model } = projectModel({ architecture: { extensions: { "client-state": true, "ports-and-adapters": true },
      decisions: { "state-engine": "zustand", "state-binding": "hooks", "state-selectors": "directory" } } });
    expect(target(model, "client/src/features/orders/ui/components", "client/src/features/orders/application/state/store")).toMatchObject({
      status: "conditional", ruleIds: ["BOUNDARY-033", "STATE-006", "STATE-007", "STATE-008"],
    });
    expect(target(model, "client/src/features/orders/domain", "client/src/features/orders/application/state/store")!.status).toBe("forbidden");
    expect(target(model, "client/src/features/orders/application/state/selectors", "client/src/features/orders/application/state/store")!.ruleIds).toEqual(["BOUNDARY-031", "STATE-006", "STATE-007", "STATE-008"]);
    expect(target(model, "client/src/features/orders/application/state/store", "client/src/features/orders/application/ports")!.ruleIds).toEqual(["BOUNDARY-027", "STATE-001", "STATE-003", "STATE-006", "STATE-007", "STATE-008"]);
  });

  it("honors per-feature state choices in the resolved scopes", () => {
    const { model } = projectModel({ architecture: { extensions: { "client-state": true },
      features: { orders: { decisions: { "state-engine": "zustand", "state-binding": "hooks" } } } } });
    const stores = model.nodes.filter((node) => node.path.endsWith("/application/state/store"));
    expect(stores.find((node) => node.path.includes("/orders/"))!.targetContexts[0].statePolicy!.engine).toBe("zustand");
    expect(stores.find((node) => node.path.includes("/cart/"))!.targetContexts[0].statePolicy!.engine).toBe("custom");
  });

  it("keeps tooling, assets, package roots and test sources outside eligible production sources", () => {
    const { model } = projectModel({ paths: { packages: "packages" } });
    for (const source of [".monoatlas", "client/src/assets", "packages", "e2e", "client/src/features/missing/ui"]) {
      expect(model.sources).not.toContain(source);
      const projection = getArchitectureImportProjection(model, source);
      expect(projection.available).toBe(false);
      expect(projection.targets.every((entry) => entry.status === "unavailable")).toBe(true);
    }
    expect(target(model, "client/src/features/orders/ui", ".monoatlas/config.yaml")!.status).toBe("unavailable");
  });

  it("respects exclusions and does not project absent destinations", () => {
    const { model } = projectModel({ selection: { excluded: [{ nodeId: "repository.app-routes", owner: "repository" }] } });
    expect(model.sources).not.toContain("client/src/app/routes");
    expect(target(model, "client/src/features/orders/ui", "client/src/app/routes")).toBeUndefined();
  });

  it("supports reference overlays and a serialized resolved model", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const before = JSON.stringify(reference);
    const model = resolveArchitectureImportModel({ references: [reference] });
    const roundtrip = JSON.parse(JSON.stringify(model)) as typeof model;
    expect(getArchitectureImportProjection(roundtrip, "client/src/features/orders/ui")).toEqual(getArchitectureImportProjection(model, "client/src/features/orders/ui"));
    expect(model.enforcement).toBe("not-evaluated");
    expect(JSON.stringify(reference)).toBe(before);
    expect(() => getArchitectureImportProjection(Object.assign({}, model, { apiVersion: "wrong" }), "src")).toThrow("monoatlas.import-model/v1");
  });

  it("groups equivalent sources without losing same-feature versus foreign privacy", () => {
    const references = Array.from({ length: 40 }, (_, index) => createReferenceArchitecture({ featureName: `module${index}` }));
    const model = resolveArchitectureImportModel({ references });
    expect(target(model, "src/features/module0", "src/features/module0/domain")!.status).toBe("allowed");
    expect(target(model, "src/features", "src/features/module0/domain")!.status).toBe("partial");
    expect(target(model, "src/features", "src/app")).toMatchObject({ status: "forbidden", ruleIds: ["BOUNDARY-021"] });
    const result = getArchitectureImportProjection(model, "src/features");
    const reversed = getArchitectureImportProjection(resolveArchitectureImportModel({ references: [...references].reverse() }), "src/features");
    const statuses = (projection: typeof result) => projection.targets.map(({ path, status, ruleIds }) => ({ path, status, ruleIds })).sort((a, b) => a.path.localeCompare(b.path));
    expect(statuses(result)).toEqual(statuses(reversed));
  });

  it("does not assign fallback import permissions to code outside the closed structure", () => {
    const reference = createReferenceArchitecture();
    const model = resolveArchitectureImportModel({ references: [reference], nodes: [...reference.nodes,
      { path: "client/src/helpers", kind: "directory" }, { path: "client/src/helpers/request.ts", kind: "file" }] });
    expect(model.sources).not.toContain("client/src/helpers");
    expect(target(model, "client/src/features/example/ui", "client/src/helpers/request.ts")!.status).toBe("unavailable");
  });

  it("rejects ambiguous input while accepting repeated consistent repository boundaries", () => {
    const reference = createReferenceArchitecture();
    expect(() => resolveArchitectureImportModel({ references: [reference, reference] })).not.toThrow();
    const conflicting = { ...reference, nodes: reference.nodes.map((node, index) => index === 0 ? { ...node, role: "other" } : node) };
    expect(() => resolveArchitectureImportModel({ references: [reference, conflicting] })).toThrow("Conflicting import boundaries");
    expect(() => resolveArchitectureImportModel({ references: [reference], nodes: [reference.nodes[0], reference.nodes[0]] })).toThrow("Duplicate import projection path");
    expect(() => resolveArchitectureImportModel({ nodes: [{ path: "../outside", kind: "directory" }] })).toThrow("normalized path");
    expect(() => resolveArchitectureImportModel({ references: [Object.assign({}, reference, { version: 1 })] })).toThrow("v2 feature-layered");
  });
});
