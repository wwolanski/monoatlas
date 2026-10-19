import { describe, expect, it } from "vitest";

import { createReferenceArchitecture, getArchitectureSeedPlan, architectureDecisionCatalog, validateArchitectureCatalog } from "@/architecture/index.js";

describe("minimal architecture seed selection", () => {
  it("selects only base boundaries and the explicit feature, independently of node order", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const before = structuredClone(reference);
    const plan = getArchitectureSeedPlan(reference);
    expect(plan.apiVersion).toBe("repoatlas.architecture-seed/v1");
    expect(plan.entries.map((entry) => entry.path)).toEqual([
      "src", "src/app", "src/features", "src/shared", "src/features/orders", "src/features/orders/index.ts",
    ]);
    expect(getArchitectureSeedPlan({ ...reference, nodes: [...reference.nodes].reverse() })).toEqual(plan);
    expect(reference).toEqual(before);
    expect(plan.entries.every((entry) => entry.reason.code && entry.reason.message && entry.provenance.length)).toBe(true);
    expect(reference.nodes.find((node) => node.role === "public-api")).toMatchObject({
      requirement: "feature-entrypoint", presence: "required", open: false, allowFiles: false,
    });
  });

  it("does not activate optional parents for required children or generate illustrative entries", () => {
    const reference = createReferenceArchitecture({ architecture: { decisions: { "use-case-organization": "read-write" } } });
    const application = "src/features/example/application";
    reference.nodes.push({ path: `${application}/contract.ts`, kind: "file", presence: "required", required: true, requirement: "exact" });
    const absent = getArchitectureSeedPlan(reference).entries.map((entry) => entry.path);
    expect(absent.some((entry) => entry.startsWith(application))).toBe(false);
    const layer = reference.nodes.find((node) => node.path === application);
    layer.required = true;
    layer.presence = "required";
    const active = getArchitectureSeedPlan(reference).entries;
    expect(active.map((entry) => entry.path)).toEqual(expect.arrayContaining([
      application, `${application}/contract.ts`, `${application}/read`, `${application}/write`,
    ]));
    expect(active.find((entry) => entry.path.endsWith("contract.ts")).reason.code).toBe("required-file");
    expect(active.some((entry) => entry.path.endsWith("main.ts"))).toBe(false);
    layer.presence = "illustrative";
    expect(getArchitectureSeedPlan(reference).entries.some((entry) => entry.path.startsWith(application))).toBe(false);
  });

  it("resolves local responsibilities, their parent layers and custom paths without activating other features", () => {
    const architecture = { extensions: { "backend-integration": true, "server-cache": true },
      decisions: { "cache-invalidation": "events" }, layers: { infrastructure: "adapters" },
      features: { offline: { extensions: { "backend-integration": false } } } };
    const paths = { source: "client/src", features: "client/src/modules", packages: null, tests: null };
    const online = getArchitectureSeedPlan(createReferenceArchitecture({ architecture, paths, featureName: "online" }));
    expect(online.entries.map((entry) => entry.path)).toEqual(expect.arrayContaining([
      "client/src/modules/online/adapters", "client/src/modules/online/adapters/api/cache/invalidation",
      "client/src/modules/online/application/events", "client/src/modules/online/composition/cache",
    ]));
    expect(online.entries.find((entry) => entry.path.endsWith("/application")).reason.code).toBe("active-responsibility");
    const offline = getArchitectureSeedPlan(createReferenceArchitecture({ architecture, paths, featureName: "offline" }));
    expect(offline.entries.some((entry) => /adapters|application|composition/.test(entry.path))).toBe(false);
    expect(online.entries.some((entry) => /gateway\.ts|domain|shared\/http/.test(entry.path))).toBe(false);
  });

  it("includes optional package and test roots only when explicitly selected", () => {
    const reference = createReferenceArchitecture();
    const selected = getArchitectureSeedPlan(reference, { includeRoots: ["packages", "tests"] });
    expect(selected.entries.filter((entry) => entry.reason.code === "selected-root").map((entry) => entry.path)).toEqual(["packages", "tests"]);
    expect(() => getArchitectureSeedPlan(reference, { includeRoots: ["domain"] })).toThrow(/only accepts packages and tests/);
  });

  it.each([
    { open: "yes" }, { allowFiles: 1 }, { open: true, allowFiles: false }, { kind: "file", open: true },
    { kind: "file", allowFiles: true }, { requirement: "feature-entrypoint" },
  ])("rejects ambiguous catalog child semantics: %j", (fields) => {
    const catalog = structuredClone(architectureDecisionCatalog);
    Object.assign(catalog.extensions["backend-integration"].nodes[0], fields);
    expect(() => validateArchitectureCatalog(catalog)).toThrow();
  });
});
