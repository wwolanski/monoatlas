import { describe, expect, it } from "vitest";

import {
  buildReferenceTree,
  filterReferenceTree,
  renderReferenceTree,
} from "@/web/reference-tree.js";
import { createReferenceArchitecture } from "@/architecture/reference.js";

const nodes = [
  {
    path: "src",
    kind: "directory",
    role: "source-root",
    description: "Application source code.",
    rules: ["ARCH-001"],
    coverage: "enforced",
    required: true,
    open: true,
  },
  {
    path: "src/features",
    kind: "directory",
    role: "feature-container",
    description: "Product capabilities live here.",
    rules: ["ARCH-004"],
    coverage: "enforced",
    required: true,
    open: false,
  },
  {
    path: "src/features/orders",
    kind: "directory",
    role: "feature-module",
    description: "Owns order workflows and state.",
    rules: ["ARCH-021"],
    coverage: "guidance",
    required: true,
    open: false,
  },
  {
    path: "src/features/orders/api",
    kind: "directory",
    role: "feature-api",
    description: "Maps the remote contract for orders.",
    rules: ["ARCH-021"],
    coverage: "guidance",
    required: false,
    open: false,
  },
  {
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

  it("renders accessible expandable nodes and escapes authored text", () => {
    const html = renderReferenceTree([
      {
        ...nodes[0],
        description: "Contains <script>alert('x')</script>.",
      },
    ]);

    expect(html).toContain("<details class=\"reference-node");
    expect(html).toContain("<summary class=\"reference-node-summary\">");
    expect(html).toContain("Enforced");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
  });

  it("returns a clear empty state when no entry matches", () => {
    expect(renderReferenceTree(nodes, "missing responsibility"))
      .toContain("No folders or responsibilities match this search.");
  });

  it("reflects API, UI and HTTP placement choices in the generated reference", () => {
    const reference = createReferenceArchitecture({
      featureName: "orders",
      architecture: {
        profile: "feature-layered",
        apiStyle: "dto",
        uiStyle: "flat",
        httpClient: "feature",
      },
    });
    const paths = new Set(reference.nodes.map(({ path }) => path));

    expect(reference.profile).toBe("feature-layered");
    expect(paths.has("src/features/orders/infrastructure/api/dto")).toBe(true);
    expect(paths.has("src/features/orders/infrastructure/api/mappers")).toBe(true);
    expect(paths.has("src/features/orders/infrastructure/http")).toBe(true);
    expect(paths.has("src/shared/http")).toBe(false);
    expect(paths.has("src/features/orders/ui/components")).toBe(false);
  });
});
