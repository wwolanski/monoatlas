import { describe, expect, it } from "vitest";

import { createReferenceArchitecture, createSeedDesign, createSeedProject, getDeclaredPortAdapterRelations } from "@monoatlas/analyzer/architecture";

describe("declared port and adapter relations", () => {
  it("shows separate optional responsibilities without inventing observations or examples", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: { extensions: { "ports-and-adapters": true } } });
    const graph = getDeclaredPortAdapterRelations(reference);
    expect(graph.status).toBe("not-run");
    expect(graph.symbols).toEqual([]);
    expect(graph.relations).toEqual([]);
    expect(graph.boundaries).toEqual(expect.arrayContaining([
      expect.objectContaining({ nodeId: "feature.ports-dir", responsibility: "outbound-port", role: "application" }),
      expect.objectContaining({ nodeId: "feature.adapters-dir", responsibility: "outbound-adapter", role: "infrastructure" }),
      expect.objectContaining({ nodeId: "feature.storage-dir", responsibility: "technical-integration" }),
    ]));
  });

  it("keeps selected example declarations not-run, scoped to the selected owner and renamed paths", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", paths: { source: "client", features: "client/modules" },
      architecture: { layers: { application: "logic", infrastructure: "drivers" }, extensions: { "ports-and-adapters": true } } });
    const graph = getDeclaredPortAdapterRelations(reference, { examples: [{ id: "injected-operation", owner: "orders" }] });
    expect(graph.status).toBe("not-run");
    const adapter = graph.symbols.find((symbol) => symbol.name === "createInMemoryOperationAdapter");
    expect(adapter!.file).toBe("client/modules/orders/drivers/adapters/_in-memory-operation-adapter.example.ts");
    expect(graph.symbols.every((symbol) => symbol.owner === "orders")).toBe(true);
    expect(graph.symbols.some((symbol) => symbol.name === "createHttpOperationAdapter")).toBe(false);
    expect(graph.relations).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "implementation", source: adapter!.id, recognition: "declared", provenance: "example-declaration" }),
      expect.objectContaining({ kind: "use", recognition: "declared" }),
      expect.objectContaining({ kind: "composition", recognition: "declared" }),
    ]));
    expect(JSON.parse(JSON.stringify(graph))).toEqual(graph);
    expect(getDeclaredPortAdapterRelations(reference, { examples: [{ id: "injected-operation", owner: "preview" }] }).relations).toEqual([]);
  });

  it("does not model a managed ports/adapters boundary in the lightweight variant", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const graph = getDeclaredPortAdapterRelations(reference, { examples: [{ id: "injected-operation", owner: "orders" }] });
    expect(graph.boundaries.some((entry) => ["outbound-port", "outbound-adapter"].includes(entry.responsibility))).toBe(false);
    expect(graph.symbols.find((entry) => entry.name === "createInMemoryOperationAdapter")!.file).toContain("/storage/");
  });

  it.each(["shared", "feature"])("declares the generated %s HTTP transport with its actual owner", (httpClient) => {
    const design = createSeedDesign({ featureNames: ["orders"], architecture: {
      extensions: { "ports-and-adapters": true, "backend-integration": true },
      decisions: { "http-client": httpClient },
    }, selection: { starters: false, examples: [{ id: "injected-operation", owner: "orders" }] } });
    const project = createSeedProject(design);
    const reference = project.references.find((entry) => entry.nodes.some((node) => node.role === "feature" && node.owner === "orders"));
    const graph = getDeclaredPortAdapterRelations(reference!, { examples: design.selection.examples });
    const transport = graph.symbols.find((entry) => entry.name === "requestOperation");
    expect(transport!.owner).toBe(httpClient === "shared" ? "repository" : "orders");
    expect(project.entries.some((entry) => entry.kind === "file" && entry.path === transport!.file)).toBe(true);
    expect(graph.boundaries).toContainEqual(expect.objectContaining({ owner: transport!.owner, responsibility: "transport" }));
  });

  it("uses actual Query example paths and keeps cache distinct from its declared adapter", () => {
    const design = createSeedDesign({ featureNames: ["orders"], architecture: {
      extensions: { "ports-and-adapters": true, "backend-integration": true, "server-cache": true },
      decisions: { "server-cache-library": "tanstack-query", "use-case-organization": "read-write" },
    }, selection: { starters: false, examples: [{ id: "tanstack-query-orders", owner: "orders" }] } });
    const project = createSeedProject(design);
    const reference = project.references.find((entry) => entry.nodes.some((node) => node.owner === "orders"));
    const graph = getDeclaredPortAdapterRelations(reference!, { examples: design.selection.examples });
    const generated = new Set(project.entries.filter((entry) => entry.kind === "file").map((entry) => entry.path));
    expect(graph.status).toBe("not-run");
    expect(graph.symbols.length).toBeGreaterThan(0);
    expect(graph.symbols.every((entry) => generated.has(entry.file))).toBe(true);
    expect(graph.symbols.find((entry) => entry.name === "ordersQueryKey")!.responsibilities).toEqual(["cache"]);
    expect(graph.symbols.find((entry) => entry.name === "ordersApi")!.file).toContain("/adapters/");
    expect(graph.symbols.find((entry) => entry.name === "OrdersFeature")!.responsibilities).toEqual(["inbound-adapter", "composition"]);
    expect(graph.relations.some((entry) => entry.kind === "implementation")).toBe(true);
  });
});
