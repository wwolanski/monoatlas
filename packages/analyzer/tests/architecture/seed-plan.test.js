import { describe, expect, it } from "vitest";

import { createReferenceArchitecture, getArchitectureSeedPlan, getSeedExclusionReason, architectureDecisionCatalog, validateArchitectureCatalog } from "@/architecture/index.js";

describe("architecture seed projection", () => {
  it("projects every selected directory and versioned base file, independent of node order", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const before = structuredClone(reference);
    const plan = getArchitectureSeedPlan(reference);
    expect(plan.apiVersion).toBe("repoatlas.architecture-seed/v2");
    expect(plan.entries.map((entry) => entry.path)).toEqual(expect.arrayContaining([
      "src/app/main.ts", "src/app/routes/routes.ts", "src/app/providers/dependencies.ts",
      "src/shared/domain/domain.ts", "src/shared/http/client.ts", "src/shared/ui/globals.css",
      "src/features/orders/index.ts", "src/features/orders/domain/model.ts",
      "src/features/orders/application/ports/ports.ts", "src/features/orders/application/use-cases/use-cases.ts",
      "src/features/orders/infrastructure/storage/storage.ts", "src/features/orders/composition/create-feature.ts",
      "src/features/orders/ui/components/.gitkeep", "src/assets/.gitkeep", "src/shared/lib/.gitkeep",
    ]));
    expect(getArchitectureSeedPlan({ ...reference, nodes: [...reference.nodes].reverse() })).toEqual(plan);
    expect(reference).toEqual(before);
    expect(plan.entries.every((entry) => entry.nodeId && entry.owner && entry.contentKind && entry.reason.message && entry.provenance.length)).toBe(true);
    expect(plan.entries.filter((entry) => entry.kind === "file").every((entry) => typeof entry.content === "string" && entry.templateId && entry.templateVersion === 1)).toBe(true);
    expect(plan.entries.find((entry) => entry.path.endsWith("/domain/model.ts")).content).toBe(
      "/**\n * Define this feature's values, invariants and pure business rules here.\n * Keep framework, transport and persistence concerns in their owning layers.\n */\n",
    );
    expect(reference.nodes.find((node) => node.role === "public-api")).toMatchObject({
      nodeId: "feature.public-entry", owner: "orders", contentKind: "base", requirement: "feature-entrypoint", presence: "required",
    });
    expect(plan.entries.find((entry) => entry.nodeId === "feature.public-entry").reason.code).toBe("feature-entrypoint");
  });

  it("includes the repository and feature options only when active and keeps base alternatives optional", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "backend-integration": true, "client-state": true },
      decisions: { "state-selectors": "file", "http-client": "feature", "use-case-organization": "read-write" },
    } });
    const plan = getArchitectureSeedPlan(reference);
    const paths = plan.entries.map((entry) => entry.path);
    expect(paths).toContain("src/features/orders/application/read/queries.ts");
    expect(paths).toContain("src/features/orders/application/write/commands.ts");
    expect(paths).toContain("src/features/orders/application/state/orders.selectors.ts");
    expect(paths).toContain("src/features/orders/infrastructure/api/gateway.ts");
    expect(paths).toContain("src/features/orders/infrastructure/http/client.ts");
    expect(paths).not.toContain("src/shared/http");
    expect(paths).not.toContain("src/shared/http/client.ts");
    expect(plan.entries.find((entry) => entry.path.endsWith("gateway.ts"))).toMatchObject({ contentKind: "base", required: false });
    expect(plan.entries.find((entry) => entry.path.endsWith("orders.selectors.ts"))).toMatchObject({ contentKind: "base", required: false });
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

  it("allows only declared areas and optional base files to be excluded", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const byId = (nodeId, owner = "orders") => reference.nodes.find((node) => node.nodeId === nodeId && node.owner === owner);
    expect(getSeedExclusionReason(byId("repository.shared-domain-dir", "repository"), reference)).toBeNull();
    expect(getSeedExclusionReason(byId("feature.domain-model"), reference)).toBeNull();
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
      expect(getSeedExclusionReason(node, architecture), nodeId).toMatch(/architecture|controlled|dependency|backend/i);
      expect(() => getArchitectureSeedPlan(architecture, { selection: { excluded: [{ nodeId, owner }] } })).toThrow();
    }

    const readWrite = createReferenceArchitecture({ featureName: "orders", architecture: { decisions: { "use-case-organization": "read-write" } } });
    expect(() => getArchitectureSeedPlan(readWrite, { selection: { excluded: [{ nodeId: "feature.use-cases", owner: "orders" }] } }))
      .toThrow(/Unknown seed node/);
  });

  it("keeps shared transport dependency exclusions prohibited even when backend integration is inactive", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const sharedHttp = reference.nodes.find((node) => node.nodeId === "transport.shared-http");
    expect(sharedHttp).toBeDefined();
    expect(getSeedExclusionReason(sharedHttp, reference)).not.toBeNull();
    expect(() => getArchitectureSeedPlan(reference, { selection: { excluded: [{ nodeId: "transport.shared-http", owner: "repository" }] } })).toThrow();
  });

  it("omits packages and tests unless selected and emits markers for selected empty roots", () => {
    const reference = createReferenceArchitecture();
    expect(getArchitectureSeedPlan(reference).entries.some((entry) => entry.path === "packages")).toBe(false);
    const selected = getArchitectureSeedPlan(reference, { includeRoots: ["packages", "tests"] });
    expect(selected.entries.map((entry) => entry.path)).toEqual(expect.arrayContaining(["packages", "packages/.gitkeep", "tests", "tests/.gitkeep"]));
    expect(selected.entries.filter((entry) => entry.path.endsWith(".gitkeep")).every((entry) => entry.templateId === "seed.directory-marker")).toBe(true);
    expect(selected.entries.filter((entry) => entry.path.endsWith(".gitkeep")).every((entry) => !Object.hasOwn(entry, "seedSelection"))).toBe(true);
    expect(() => getArchitectureSeedPlan(reference, { includeRoots: ["domain"] })).toThrow(/only accepts packages and tests/);
  });

  it("requires shared HTTP when an active backend selects the shared transport", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: { extensions: { "backend-integration": true } } });
    expect(() => getArchitectureSeedPlan(reference, { selection: { excluded: [{ nodeId: "transport.shared-http", owner: "repository" }] } })).toThrow(/active backend uses the selected shared HTTP transport/);

    const missingTarget = { ...reference, nodes: reference.nodes.filter((node) => node.nodeId !== "transport.shared-http") };
    expect(() => getArchitectureSeedPlan(missingTarget)).toThrow(/Missing generation dependency.*transport\.shared-http/);
  });

  it("adds an explicitly selected complete example and its declared named public export", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const plan = getArchitectureSeedPlan(reference, { selection: { excluded: [], examples: [{ id: "inventory-reservation", owner: "orders" }] } });
    expect(plan.entries.find((entry) => entry.path.endsWith("reserve-stock.ts"))).toMatchObject({ contentKind: "example", required: false });
    expect(plan.entries.find((entry) => entry.path.endsWith("/index.ts")).content).toContain(
      'export { reserveStock } from "@/features/orders/domain/examples/reserve-stock.js";',
    );
    expect(() => getArchitectureSeedPlan(reference, { selection: { excluded: [], examples: [{ id: "missing", owner: "orders" }] } })).toThrow(/Unknown seed example/);
    expect(() => getArchitectureSeedPlan(reference, { selection: { excluded: [], examples: [{ id: "inventory-reservation", owner: "other" }] } })).toThrow(/unavailable/);
  });

  it("resolves example export targets through configured source and layer anchors", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", paths: { source: "client/src", features: "client/src/modules" }, architecture: {
      layers: { domain: "core" },
    } });
    const plan = getArchitectureSeedPlan(reference, { selection: { excluded: [], examples: [{ id: "inventory-reservation", owner: "orders" }] } });
    expect(plan.entries.find((entry) => entry.path.endsWith("/index.ts")).content).toContain(
      'export { reserveStock } from "@/modules/orders/core/examples/reserve-stock.js";',
    );
  });

  it("validates versioned seed metadata in the authored catalog", () => {
    expect(architectureDecisionCatalog.version).toBe(3);
    expect(() => validateArchitectureCatalog(architectureDecisionCatalog)).not.toThrow();
    const catalog = structuredClone(architectureDecisionCatalog);
    delete catalog.decisions["http-client"].options.shared.nodes[0].nodeId;
    expect(() => validateArchitectureCatalog(catalog)).toThrow(/stable nodeId/);
  });
});
