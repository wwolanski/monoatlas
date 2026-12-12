import { describe, expect, it } from "vitest";

import {
  buildReferenceTree,
  filterReferenceTree,
} from "@explorer/features/architecture-explorer/ui/model/reference-tree.js";
import { createReferenceArchitecture, type ArchitectureReferenceNode, type ReferenceArchitecture } from "@monoatlas/analyzer/architecture";

const nodes: ArchitectureReferenceNode[] = [
  {
    nodeId: "repository.source",
    owner: "repository",
    contentKind: "structural",
    path: "src",
    kind: "directory",
    role: "source-root",
    description: "Application source code.",
    rules: ["BOUNDARY-001"],
    coverage: "enforced",
    required: true,
    open: true,
  },
  {
    nodeId: "repository.features",
    owner: "repository",
    contentKind: "structural",
    path: "src/features",
    kind: "directory",
    role: "feature-container",
    description: "Product capabilities live here.",
    rules: ["BOUNDARY-004"],
    coverage: "enforced",
    required: true,
    open: false,
  },
  {
    nodeId: "feature.orders",
    owner: "orders",
    contentKind: "structural",
    path: "src/features/orders",
    kind: "directory",
    role: "feature-module",
    description: "Owns order workflows and state.",
    rules: ["BOUNDARY-017"],
    coverage: "guidance",
    required: true,
    open: false,
  },
  {
    nodeId: "feature.orders.api",
    owner: "orders",
    contentKind: "structural",
    path: "src/features/orders/api",
    kind: "directory",
    role: "feature-api",
    description: "Maps the remote contract for orders.",
    rules: ["BOUNDARY-017"],
    coverage: "guidance",
    required: false,
    open: false,
  },
  {
    nodeId: "feature.orders.gateway",
    owner: "orders",
    contentKind: "base",
    path: "src/features/orders/api/gateway.ts",
    kind: "file",
    role: "gateway",
    description: "Calls the shared HTTP transport.",
    rules: [],
    coverage: "guidance",
    required: false,
    open: false,
  },
];

describe("reference tree", () => {
  it("builds a nested tree while keeping the authored node metadata", () => {
    const tree = buildReferenceTree(nodes);

    expect(tree).toHaveLength(1);
    expect(tree[0].path).toBe("src");
    expect(tree[0].children[0].children[0].children[0].path)
      .toBe("src/features/orders/api");
    expect(tree[0].children[0].children[0].children[0].children[0].kind)
      .toBe("file");
  });

  it("places directories before files at every depth while preserving each group order", () => {
    const mixedNodes = [
      nodes[0],
      { ...nodes[1], path: "src/z-feature", nodeId: "repository.z-feature" },
      { ...nodes[1], path: "src/a-file.ts", nodeId: "repository.a-file", kind: "file" },
      { ...nodes[1], path: "src/a-feature", nodeId: "repository.a-feature" },
      { ...nodes[2], path: "src/z-feature/z-file.ts", nodeId: "z.file", kind: "file" },
      { ...nodes[2], path: "src/z-feature/a-child", nodeId: "z.child" },
      { ...nodes[2], path: "src/z-feature/a-file.ts", nodeId: "z.a-file", kind: "file" },
    ] satisfies ArchitectureReferenceNode[];
    const original = structuredClone(mixedNodes);

    const tree = buildReferenceTree(mixedNodes);

    expect(tree[0].children.map(({ path }) => path)).toEqual(["src/z-feature", "src/a-feature", "src/a-file.ts"]);
    expect(tree[0].children[0].children.map(({ path }) => path)).toEqual([
      "src/z-feature/a-child",
      "src/z-feature/z-file.ts",
      "src/z-feature/a-file.ts",
    ]);
    expect(mixedNodes).toEqual(original);
  });

  it("keeps matching descendants and their ancestors during search", () => {
    const tree = filterReferenceTree(buildReferenceTree(nodes), "remote contract");

    expect(tree.map(({ path }) => path)).toEqual(["src"]);
    expect(tree[0].children.map(({ path }) => path)).toEqual(["src/features"]);
    expect(tree[0].children[0].children.map(({ path }) => path))
      .toEqual(["src/features/orders"]);
    expect(tree[0].children[0].children[0].children.map(({ path }) => path))
      .toEqual(["src/features/orders/api"]);
    expect(tree[0].children[0].children[0].children[0].children)
      .toEqual([]);
  });

  it("keeps the complete tree available after clearing a search", () => {
    const tree = buildReferenceTree(nodes);
    const original = structuredClone(tree);
    filterReferenceTree(tree, "remote contract");
    expect(tree).toEqual(original);
    expect(filterReferenceTree(tree, "  ")).toBe(tree);
  });

  it("returns no entries when a query does not match", () => {
    expect(filterReferenceTree(buildReferenceTree(nodes), "missing responsibility")).toEqual([]);
  });

  it("finds folders by their educational responsibility", () => {
    const educationalNodes = nodes.map((node) => node.path.endsWith("/api") ? { ...node, responsibility: "Owns transport mapping" } : node);
    const tree = filterReferenceTree(buildReferenceTree(educationalNodes), "transport mapping");
    expect(tree[0].children[0].children[0].children[0].path).toBe("src/features/orders/api");
  });

  it("reflects API, UI and HTTP placement choices in the generated reference", () => {
    const reference: ReferenceArchitecture = createReferenceArchitecture({
      featureName: "orders",
      architecture: {
        profile: "feature-layered",
        version: 2,
        extensions: { "backend-integration": true },
        decisions: { "api-contracts": "dto", "http-client": "feature", "ui-hooks": "directory", "ui-model": "directory" },
      },
    });
    const paths = new Set(reference.nodes.map(({ path }) => path));

    expect(reference.profile).toBe("feature-layered");
    expect(paths.has("src/features/orders/infrastructure/api/dto")).toBe(true);
    expect(paths.has("src/features/orders/infrastructure/api/mappers")).toBe(true);
    expect(paths.has("src/features/orders/infrastructure/http")).toBe(true);
    expect(paths.has("src/shared/http")).toBe(false);
    expect(paths.has("src/features/orders/ui/hooks")).toBe(true);
    expect(paths.has("src/features/orders/ui/model")).toBe(true);
  });
});
