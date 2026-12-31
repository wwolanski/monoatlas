import { describe, expect, it } from "vitest";

import { createReferenceArchitecture, getArchitectureSeedPlan, getSeedExclusionReason, architectureDecisionCatalog, validateArchitectureCatalog } from "#src/public/architecture.js";
import { mutableFixture } from "#tests/support/mutable-fixture.js";

describe("architecture seed projection", () => {
  it("keeps the contract and examples independent from optional starter generation", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "client-state": true }, decisions: { "state-selectors": "directory", "ui-model": "directory", "ui-hooks": "directory" },
    } });
    const before = structuredClone(reference);
    const plan = getArchitectureSeedPlan(reference, { selection: { starters: false, examples: [{ id: "inventory-reservation", owner: "orders" }] } });
    expect(plan.entries.some((entry) => entry.contentKind === "starter")).toBe(false);
    expect(plan.entries.filter((entry) => entry.contentKind === "base").every((entry) => entry.required)).toBe(true);
    expect(plan.entries.find((entry) => entry.nodeId === "repository.app-main")).toMatchObject({ contentKind: "base", required: true });
    expect(plan.entries.find((entry) => entry.exampleSet === "inventory-reservation" && entry.kind === "file")).toBeDefined();
    for (const nodeId of ["feature.ui-model", "feature.ui-hooks", "feature.state-selectors.directory.state-selectors"]) {
      const boundary = reference.nodes.find((node) => node.nodeId === nodeId && node.owner === "orders");
      expect(boundary).toMatchObject({ presence: "optional", required: false });
      expect(plan.entries.some((entry) => entry.path === boundary!.path)).toBe(false);
    }
    expect(reference).toEqual(before);
    const minimal = getArchitectureSeedPlan(reference);
    expect(minimal.entries.some((entry) => entry.contentKind === "starter")).toBe(false);
    expect(minimal.entries.map((entry) => entry.path)).toContain("src/features/orders/index.ts");
    expect(minimal.entries.map((entry) => entry.path)).not.toContain("src/features/orders/domain/model.ts");
    const withStarters = getArchitectureSeedPlan(reference, { selection: { starters: true } });
    expect(withStarters.entries.some((entry) => entry.path.endsWith("ui/model/view-model.ts"))).toBe(true);
  });

  it("rejects content declarations that turn examples or starters into requirements", () => {
    const optionalBase = mutableFixture(architectureDecisionCatalog);
    optionalBase.decisions["global-state-selectors"].options.directory.nodes[1].contentKind = "base";
    expect(() => validateArchitectureCatalog(optionalBase)).toThrow(/starter file|base files must be required/);
    const requiredExample = mutableFixture(architectureDecisionCatalog);
    requiredExample.examples["inventory-reservation"].nodes[1].presence = "required";
    expect(() => validateArchitectureCatalog(requiredExample)).toThrow(/must remain optional/);
    const unnamedExample = mutableFixture(architectureDecisionCatalog);
    unnamedExample.examples["inventory-reservation"].nodes[1].path = "{domain}/examples/reserve-stock.ts";
    expect(() => validateArchitectureCatalog(unnamedExample)).toThrow(/example filenames/);
  });
  it("projects every selected directory and versioned source file, independent of node order", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const before = structuredClone(reference);
    const plan = getArchitectureSeedPlan(reference, { selection: { starters: true } });
    expect(plan.apiVersion).toBe("monoatlas.architecture-seed/v2");
    expect(plan.entries.map((entry) => entry.path)).toEqual(expect.arrayContaining([
      "src/app/main.ts", "src/app/routes/routes.ts", "src/app/providers/dependencies.ts",
      "src/shared/domain/domain.ts", "src/shared/ui/styles/globals.css",
      "src/features/orders/index.ts", "src/features/orders/domain/model.ts",
      "src/features/orders/application/use-cases/use-cases.ts",
      "src/features/orders/infrastructure/storage/storage.ts", "src/features/orders/composition/create-feature.ts",
    ]));
    expect(plan.entries.map((entry) => entry.path)).not.toContain("src/features/orders/application/ports/operations-port.ts");
    const portsReference = createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "ports-and-adapters": true },
    } });
    const portsPlan = getArchitectureSeedPlan(portsReference, { selection: { starters: true } });
    expect(portsPlan.entries.map((entry) => entry.path)).toEqual(expect.arrayContaining([
      "src/features/orders/application/ports", "src/features/orders/application/ports/operations-port.ts",
    ]));
    expect(portsPlan.entries.find((entry) => entry.path === "src/features/orders/application/ports/operations-port.ts"))
      .toMatchObject({ contentKind: "starter", required: false });
    expect(plan.entries.some((entry) => entry.path.endsWith("/ui/components/view-model.ts"))).toBe(true);
    expect(plan.entries.some((entry) => entry.path.includes("/ui/model/"))).toBe(false);
    expect(getArchitectureSeedPlan({ ...reference, nodes: [...reference.nodes].reverse() }, { selection: { starters: true } })).toEqual(plan);
    expect(reference).toEqual(before);
    expect(plan.entries.every((entry) => entry.nodeId && entry.owner && entry.contentKind && entry.reason.message && entry.provenance.length)).toBe(true);
    expect(plan.entries.filter((entry) => entry.kind === "file").every((entry) => typeof entry.content === "string" && entry.templateId && entry.templateVersion === 1)).toBe(true);
    expect(plan.entries.find((entry) => entry.path.endsWith("/domain/model.ts"))!.content).toBe(
      "/**\n * Define this feature's values, invariants and pure business rules here.\n * Keep framework, transport and persistence concerns in their owning layers.\n */\n",
    );
    expect(reference.nodes.find((node) => node.role === "public-api")).toMatchObject({
      nodeId: "feature.public-entry", owner: "orders", contentKind: "base", requirement: "feature-entrypoint", presence: "required",
    });
    expect(plan.entries.find((entry) => entry.nodeId === "feature.public-entry")!.reason.code).toBe("feature-entrypoint");
  });

  it("includes the repository and feature options only when active and explicitly selected", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "backend-integration": true, "client-state": true },
      decisions: { "state-selectors": "directory", "http-client": "feature", "use-case-organization": "read-write" },
    } });
    const plan = getArchitectureSeedPlan(reference, { selection: { starters: true } });
    const paths = plan.entries.map((entry) => entry.path);
    expect(paths).toContain("src/features/orders/application/read/queries.ts");
    expect(paths).toContain("src/features/orders/application/write/commands.ts");
    expect(paths).toContain("src/features/orders/application/state/selectors");
    expect(paths).toContain("src/features/orders/infrastructure/api/gateway.ts");
    expect(paths).toContain("src/features/orders/infrastructure/http/client.ts");
    expect(paths).not.toContain("src/shared/http");
    expect(paths).not.toContain("src/shared/http/client.ts");
    expect(plan.entries.find((entry) => entry.path.endsWith("gateway.ts"))).toMatchObject({ contentKind: "starter", required: false });
    expect(plan.entries.find((entry) => entry.path.endsWith("selectors.ts"))).toMatchObject({ contentKind: "starter", required: false });
  });

  it("omits an excluded optional subtree and rejects duplicate, unknown, and required exclusions", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const selection = { excluded: [{ nodeId: "repository.shared-domain-dir", owner: "repository" }], examples: [] };
    expect(getArchitectureSeedPlan(reference, { selection }).entries.some((entry) => entry.path === "src/shared/domain")).toBe(false);
    expect(() => getArchitectureSeedPlan(reference, { selection: { excluded: [selection.excluded[0], selection.excluded[0]] } })).toThrow(/Duplicate/);
    expect(() => getArchitectureSeedPlan(reference, { selection: { excluded: [{ nodeId: "unknown.node", owner: "orders" }] } })).toThrow(/Unknown seed node/);
    expect(() => getArchitectureSeedPlan(reference, { selection: { excluded: [{ nodeId: "feature.public-entry", owner: "orders" }] } })).toThrow(/Required/);
    expect(() => getArchitectureSeedPlan(reference, { selection: { excluded: [{ nodeId: "feature.boundary", owner: "orders" }] } })).toThrow(/required roots/);
  });

  it("allows only declared areas and optional starter files to be excluded", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const byId = (nodeId: string, owner = "orders") => reference.nodes.find((node) => node.nodeId === nodeId && node.owner === owner);
    expect(getSeedExclusionReason(byId("repository.shared-domain-dir", "repository")!, reference)).toBeNull();
    expect(getSeedExclusionReason(byId("feature.domain-model")!, reference)).toBeNull();
    expect(getArchitectureSeedPlan(reference, { selection: { excluded: [{ nodeId: "feature.domain-model", owner: "orders" }] } }).entries)
      .not.toContainEqual(expect.objectContaining({ path: "src/features/orders/domain/model.ts" }));

    const architecture = createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "backend-integration": true },
      decisions: { "use-case-organization": "flat" },
    } });
    for (const nodeId of ["feature.storage-dir", "feature.composition", "transport.shared-http", "feature.use-case-organization.flat.application-use-cases"]) {
      const owner = nodeId.startsWith("transport.") ? "repository" : "orders";
      const node = architecture.nodes.find((entry) => entry.nodeId === nodeId && entry.owner === owner);
      expect(node, nodeId).toBeDefined();
      expect(getSeedExclusionReason(node!, architecture), nodeId).toMatch(/architecture|required|controlled|dependency|backend/i);
      expect(() => getArchitectureSeedPlan(architecture, { selection: { excluded: [{ nodeId, owner }] } })).toThrow(TypeError);
    }

    const readWrite = createReferenceArchitecture({ featureName: "orders", architecture: { decisions: { "use-case-organization": "read-write" } } });
    expect(() => getArchitectureSeedPlan(readWrite, { selection: { excluded: [{ nodeId: "feature.use-cases", owner: "orders" }] } }))
      .toThrow(/Unknown seed node/);
  });

  it("keeps shared transport dependency exclusions prohibited even when backend integration is inactive", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const sharedHttp = reference.nodes.find((node) => node.nodeId === "transport.shared-http");
    expect(sharedHttp).toBeDefined();
    expect(getSeedExclusionReason(sharedHttp!, reference)).not.toBeNull();
    expect(() => getArchitectureSeedPlan(reference, { selection: { excluded: [{ nodeId: "transport.shared-http", owner: "repository" }] } })).toThrow(TypeError);
  });

  it("omits packages and tests unless selected and leaves selected empty roots marker-free", () => {
    const reference = createReferenceArchitecture();
    expect(getArchitectureSeedPlan(reference).entries.some((entry) => entry.path === "packages")).toBe(false);
    const selected = getArchitectureSeedPlan(reference, { includeRoots: ["packages", "tests"] });
    expect(selected.entries.map((entry) => entry.path)).toEqual(expect.arrayContaining(["packages", "tests"]));
    expect(selected.entries.some((entry) => entry.path.endsWith(".gitkeep"))).toBe(false);
    const invalid = { includeRoots: ["packages"] as const };
    Reflect.set(invalid, "includeRoots", ["domain"]);
    expect(() => getArchitectureSeedPlan(reference, invalid)).toThrow(/only accepts packages and tests/);
  });

  it("keeps required empty directories with one marker and omits optional empty branches", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "client-state": true }, decisions: { "state-selectors": "directory", "ui-model": "directory" },
    } });
    const composition = reference.nodes.find((node) => node.nodeId === "feature.composition")!;
    const requiredReference = { ...reference, nodes: reference.nodes.map((node) => node === composition
      ? { ...node, required: true, presence: "required" as const }
      : node) };
    const plan = getArchitectureSeedPlan(requiredReference);
    expect(plan.entries.some((entry) => entry.path === "src/features/orders/composition")).toBe(true);
    expect(plan.entries.some((entry) => entry.path === "src/features/orders/composition/.gitkeep")).toBe(true);
    expect(plan.entries.some((entry) => entry.path === "src/features/orders/ui/hooks")).toBe(false);
    expect(plan.entries.some((entry) => entry.path === "src/features/orders/ui/components")).toBe(false);
  });

  it("adds required children only after their optional parent is selected", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: {
      decisions: { "ui-model": "directory" },
    } });
    const modelDirectory = reference.nodes.find((node) => node.nodeId === "feature.ui-model")!;
    const publicEntry = reference.nodes.find((node) => node.nodeId === "feature.public-entry")!;
    const requiredChild = {
      ...publicEntry,
      nodeId: "test.required-model-child",
      path: `${modelDirectory.path}/normalize.ts`,
      module: "ui-model",
    };
    const withRequiredChild = { ...reference, nodes: [...reference.nodes, requiredChild] };
    const minimalPaths = getArchitectureSeedPlan(withRequiredChild).entries.map((entry) => entry.path);
    expect(minimalPaths).not.toContain(modelDirectory.path);
    expect(minimalPaths).not.toContain(requiredChild.path);

    const starterPaths = getArchitectureSeedPlan(withRequiredChild, { selection: { starters: true } }).entries.map((entry) => entry.path);
    expect(starterPaths).toContain(modelDirectory.path);
    expect(starterPaths).toContain(requiredChild.path);
  });

  it("requires shared HTTP when an active backend selects the shared transport", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: { extensions: { "backend-integration": true } } });
    expect(() => getArchitectureSeedPlan(reference, { selection: { excluded: [{ nodeId: "transport.shared-http", owner: "repository" }] } })).toThrow(/Required seed node/);

    const missingTarget = { ...reference, nodes: reference.nodes.filter((node) => node.nodeId !== "transport.shared-http") };
    expect(() => getArchitectureSeedPlan(missingTarget)).toThrow(/no declared parent/);
  });

  it("adds an explicitly selected complete example and its declared named public export", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const plan = getArchitectureSeedPlan(reference, { selection: { excluded: [], examples: [{ id: "inventory-reservation", owner: "orders" }] } });
    expect(plan.entries.find((entry) => entry.exampleSet === "inventory-reservation" && entry.path.endsWith("_reserve-stock.example.ts")))
      .toMatchObject({ contentKind: "example", required: false, exampleSet: "inventory-reservation", owner: "orders" });
    expect(plan.entries.find((entry) => entry.path.endsWith("/index.ts"))!.content).toContain(
      'export { reserveStock } from "@/features/orders/domain/examples/_reserve-stock.example.js";',
    );
    expect(() => getArchitectureSeedPlan(reference, { selection: { excluded: [], examples: [{ id: "missing", owner: "orders" }] } })).toThrow(/Unknown seed example/);
    expect(() => getArchitectureSeedPlan(reference, { selection: { excluded: [], examples: [{ id: "inventory-reservation", owner: "other" }] } })).toThrow(/unavailable/);
  });

  it("resolves example export targets through configured source and layer anchors", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", paths: { source: "client/src", features: "client/src/modules" }, architecture: {
      layers: { domain: "core" },
    } });
    const plan = getArchitectureSeedPlan(reference, { selection: { excluded: [], examples: [{ id: "inventory-reservation", owner: "orders" }] } });
    expect(plan.entries.find((entry) => entry.path.endsWith("/index.ts"))!.content).toContain(
      'export { reserveStock } from "@/modules/orders/core/examples/_reserve-stock.example.js";',
    );
  });

  it("validates versioned seed metadata in the authored catalog", () => {
    expect(architectureDecisionCatalog.version).toBe(3);
    expect(() => validateArchitectureCatalog(architectureDecisionCatalog)).not.toThrow();
    const catalog = mutableFixture(architectureDecisionCatalog);
    Reflect.deleteProperty(catalog.decisions["http-client"].options.shared.nodes[0], "nodeId");
    expect(() => validateArchitectureCatalog(catalog)).toThrow(/stable nodeId/);
  });
});
