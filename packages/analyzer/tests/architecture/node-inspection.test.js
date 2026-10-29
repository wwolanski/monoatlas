import { describe, expect, it } from "vitest";
import {
  createReferenceArchitecture,
  getNodeInspection,
  resolveArchitecturePath,
} from "@repoatlas/analyzer/architecture";
import { lintMessageRegistry } from "@/domain/rules/registry/index.js";

const reactRules = Object.values(lintMessageRegistry.react).map(({ code }) => code);

const reference = createReferenceArchitecture({
  featureName: "orders",
  architecture: {
    extensions: { "backend-integration": true, "server-cache": true, "ports-and-adapters": true },
    decisions: { "cache-invalidation": "events" },
  },
});

function node(path) {
  const result = reference.nodes.find((candidate) => candidate.path === path);
  if (!result) throw new Error(`Missing fixture node: ${path}`);
  return result;
}

describe("public architecture node inspection", () => {
  it.each([
    ["src/app/providers", ["BOUNDARY-007", ...reactRules]],
    ["src/app/providers/dependencies.ts", ["BOUNDARY-007", ...reactRules]],
    ["src/shared/domain", ["BOUNDARY-003", "BOUNDARY-008", "BOUNDARY-011", "BOUNDARY-012", "BOUNDARY-014", "BOUNDARY-015", "BOUNDARY-019", "BOUNDARY-020", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023", "BOUNDARY-037"]],
    ["src/shared/domain/domain.ts", ["BOUNDARY-003", "BOUNDARY-008", "BOUNDARY-011", "BOUNDARY-012", "BOUNDARY-014", "BOUNDARY-015", "BOUNDARY-019", "BOUNDARY-020", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023", "BOUNDARY-037"]],
    ["src/shared/http/client.ts", ["BOUNDARY-019", "BOUNDARY-020"]],
    ["src/shared/ui/styles/globals.css", ["STYLE-001", "STYLE-005", "STYLE-006"]],
    ["src/features/orders/application/ports/ports.ts", ["BOUNDARY-004", "BOUNDARY-005", "BOUNDARY-008", "BOUNDARY-013", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023", "BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-038", "BOUNDARY-040"]],
    ["src/features/orders/composition/create-feature.ts", ["BOUNDARY-008", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023", ...reactRules]],
    ["src/features/orders/ui", ["BOUNDARY-006", "BOUNDARY-013", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023", "BOUNDARY-008", "PLACEMENT-001", "STATE-011", "STATE-012", "STATE-013", ...reactRules]],
    ["src/features/orders/infrastructure/storage/storage.ts", ["BOUNDARY-008", "BOUNDARY-009", "BOUNDARY-013", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023", "BOUNDARY-039", "BOUNDARY-041", "BOUNDARY-042"]],
    ["src/features/orders/infrastructure/api/cache/invalidation", ["BOUNDARY-008", "BOUNDARY-009", "BOUNDARY-013", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023", "BOUNDARY-039", "BOUNDARY-042"]],
  ])("limits %s to its own boundary's checks", (path, rules) => {
    const selected = node(path);
    const structuralRules = selected.rules.filter((ruleId) => ruleId.startsWith("STRUCTURE-") || ruleId.startsWith("PLACEMENT-"));
    const expected = [...new Set([...structuralRules, ...rules])].sort();
    expect([...selected.rules].sort()).toEqual(expected);
    const inspected = getNodeInspection(selected, reference.decisionRecord, reference.policyBindings, reference.flows);
    expect([...inspected.rules].sort()).toEqual(expected);
    if (selected.nodeId === "repository.global-styles") {
      expect(inspected.policies.map(({ id }) => id)).toEqual(["style-ownership"]);
      expect(inspected.reviews).toEqual([]);
    } else if (selected.owner === "repository" && selected.module !== "transport") {
      const expectedPolicies = [
        ...(selected.module === "core" ? ["core-boundaries", "domain-responsibility-review"] : []),
        ...(selected.nodeId.startsWith("repository.app-") ? ["repository-app-review"] : []),
      ];
      expect(inspected.policies.map(({ id }) => id)).toEqual(expectedPolicies);
      if (selected.nodeId === "repository.app-providers" || selected.nodeId === "repository.app-dependencies") {
        expect(inspected.reviews).toEqual(expect.arrayContaining([expect.objectContaining({ label: "Application bootstrap review" })]));
      } else if (selected.module === "core") {
        expect(inspected.reviews).toEqual(expect.arrayContaining([expect.objectContaining({ label: "Domain invariants and purity review" })]));
      }
    }
  });

  it("inherits layer checks through renamed boundaries and submodule ownership", () => {
    const custom = createReferenceArchitecture({ featureName: "orders", paths: { source: "client", features: "client/modules" }, architecture: {
      layers: { domain: "core", application: "usecases", infrastructure: "adapters", ui: "ui", composition: "wiring" },
      extensions: { "client-state": true, "backend-integration": true },
    } });
    for (const [path, required, absent] of [
      ["client/modules/orders/usecases/state/store/store.ts", "BOUNDARY-004", "BOUNDARY-003"],
      ["client/modules/orders/adapters/storage/storage.ts", "BOUNDARY-009", "BOUNDARY-004"],
      ["client/modules/orders/wiring/create-feature.ts", "BOUNDARY-021", "BOUNDARY-013"],
    ]) {
      const selected = custom.nodes.find((node) => node.path === path);
      expect(selected.rules).toContain(required);
      expect(selected.rules).not.toContain(absent);
    }
  });

  it("never expands local checks from a broad policy relationship", () => {
    const selected = node("src/features/orders/composition/create-feature.ts");
    const policies = reference.policyBindings.map((policy) => ({ ...policy,
      checks: [...policy.checks, { kind: "imports", rules: ["BOUNDARY-001"], description: "Domain only" }],
    }));
    expect(getNodeInspection(selected, [], policies).rules).toEqual(selected.rules);
    expect(node("src/features/orders").rules).toContain("BOUNDARY-001");
    expect(selected.rules).not.toContain("BOUNDARY-001");
  });

  it("retains local context and summarizes all active feature context at its root", () => {
    expect(getNodeInspection(node("src"))).toEqual({
      rules: node("src").rules, reviews: [], decisions: [], presets: [], flows: [], policies: [],
    });
    const feature = getNodeInspection(node("src/features/orders"), reference.decisionRecord, reference.policyBindings, reference.flows);
    expect(feature.decisions).toEqual(reference.decisionRecord.filter(({ active }) => active));
    expect(feature.flows).toEqual(reference.flows);
    expect(feature.policies.map(({ id }) => id)).toContain("public-consumer-contract-review");
    expect(feature.policies.map(({ id }) => id)).toContain("domain-responsibility-review");
    expect(feature.policies.map(({ id }) => id)).not.toEqual(expect.arrayContaining([
      "repository-app-review", "shared-ui-contract-review", "core-boundaries",
    ]));
    expect(feature.reviews).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Public consumer contract review" }),
      expect.objectContaining({ label: "Domain invariants and purity review" }),
    ]));
    expect(feature.reviews).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Application bootstrap review" }),
      expect.objectContaining({ label: "Shared UI contract review" }),
    ]));
    expect(getNodeInspection(node("src/features/orders/domain"), reference.decisionRecord, reference.policyBindings, reference.flows).reviews)
      .toEqual(expect.arrayContaining([expect.objectContaining({ label: "Domain invariants and purity review" })]));
  });

  it("projects responsibility review guidance onto domain, application, infrastructure and public nodes", () => {
    const domain = getNodeInspection(node("src/features/orders/domain"), reference.decisionRecord, reference.policyBindings, reference.flows);
    const application = getNodeInspection(node("src/features/orders/application"), reference.decisionRecord, reference.policyBindings, reference.flows);
    const infrastructure = getNodeInspection(node("src/features/orders/infrastructure"), reference.decisionRecord, reference.policyBindings, reference.flows);
    const publicEntry = getNodeInspection(node("src/features/orders/index.ts"), reference.decisionRecord, reference.policyBindings, reference.flows);

    expect(domain.reviews).toEqual(expect.arrayContaining([expect.objectContaining({ label: "Domain invariants and purity review" })]));
    expect(application.reviews).toEqual(expect.arrayContaining([expect.objectContaining({ label: "Application use-case behavior review" })]));
    expect(infrastructure.reviews).toEqual(expect.arrayContaining([expect.objectContaining({ label: "Infrastructure ingress and mapping review" })]));
    expect(publicEntry.reviews).toEqual(expect.arrayContaining([expect.objectContaining({ label: "Public consumer contract review" })]));
    expect(infrastructure.reviews.every(({ id }) => id.includes("infrastructure-adapter-review"))).toBe(true);
    expect(infrastructure.policies.find(({ id }) => id === "infrastructure-adapter-review").checks).toEqual([
      expect.objectContaining({ kind: "review", rules: [] }),
    ]);
  });

  it("keeps fixed infrastructure guidance on the base node when ports and adapters are disabled", () => {
    const minimal = createReferenceArchitecture({ featureName: "orders", architecture: { extensions: { "ports-and-adapters": false } } });
    const infrastructure = minimal.nodes.find(({ nodeId }) => nodeId === "feature.infrastructure");
    const inspected = getNodeInspection(infrastructure, minimal.decisionRecord, minimal.policyBindings, minimal.flows);
    expect(inspected.reviews).toEqual(expect.arrayContaining([expect.objectContaining({ label: "Infrastructure ingress and mapping review" })]));
    expect(minimal.nodes.some(({ nodeId }) => nodeId === "feature.adapters-dir")).toBe(false);
  });

  it("deduplicates rules, reviews, decisions and flows while preserving module ownership", () => {
    const original = node("src/features/orders/infrastructure/api/cache/invalidation");
    const inputDecision = reference.decisionRecord.find(({ id }) => id === "cache-invalidation");
    const inputPolicy = reference.policyBindings.find(({ id }) => original.policyIds?.includes(id));
    const owner = original.module ?? original.role;
    const inputFlow = reference.flows.find((flow) => [flow.from, flow.via, flow.to].includes(owner));
    const inspected = getNodeInspection(
      { ...original, rules: [...original.rules, ...original.rules] },
      [inputDecision, inputDecision],
      [inputPolicy, inputPolicy],
      [inputFlow, inputFlow],
    );
    expect(new Set(inspected.rules).size).toBe(inspected.rules.length);
    expect(new Set(inspected.reviews.map(({ id }) => id)).size).toBe(inspected.reviews.length);
    expect(inspected.decisions.map(({ id }) => id)).toEqual(["cache-invalidation"]);
    expect(inspected.flows.map(({ id }) => id)).toEqual([inputFlow.id]);
    expect(inspected.policies.map(({ id }) => id)).toEqual([inputPolicy.id]);
  });

  it("uses module and affects for ownership, while scope remains descriptive", () => {
    const localNode = { ...node("src/features/orders/domain"), role: "custom-layer", module: "domain-owner", policyIds: ["linked-policy"] };
    const decisions = [
      { id: "owned", active: true, module: "other-owner", affectedModules: ["domain-owner"], scope: "repository" },
      { id: "not-owned", active: true, module: "other-owner", affectedModules: ["custom-layer"], scope: "feature" },
      { id: "inactive", active: false, module: "domain-owner", affectedModules: [], scope: "feature" },
    ];
    const policy = { id: "linked-policy", modules: ["different-module"], checks: [], label: "Linked", origins: [] };
    expect(getNodeInspection(localNode, decisions, [policy]).decisions.map(({ id }) => id)).toEqual(["owned"]);
    expect(getNodeInspection(localNode, decisions, [policy]).policies).toEqual([policy]);
  });
});

describe("public architecture path resolution", () => {
  it("declares exact nodes and attributes custom layer paths without inferring roles", () => {
    const custom = createReferenceArchitecture({
      featureName: "orders",
      architecture: { layers: { domain: "core", application: "usecases", infrastructure: "adapters", ui: "ui", composition: "wiring" } },
    });
    const result = resolveArchitecturePath(custom, "src/features/orders/core");
    expect(result.kind).toBe("declared");
    expect(result.node).toMatchObject({ role: "domain", path: "src/features/orders/core" });
    expect(resolveArchitecturePath(custom, "src/features/orders/adapters/api").kind).toBe("unrecognized");
  });

  it("returns the nearest open boundary owner and respects closed directory file allowances", () => {
    const domain = node("src/features/orders/domain");
    expect(domain.open).toBe(true);
    expect(resolveArchitecturePath(reference, `${domain.path}/missing/child.ts`, "file")).toEqual({ kind: "within-boundary", node: domain });
    const app = node("src/app");
    expect(app).toMatchObject({ open: false, allowFiles: true });
    expect(resolveArchitecturePath(reference, "src/app/missing.ts", "file")).toEqual({ kind: "within-boundary", node: app });
    expect(resolveArchitecturePath(reference, "src/app/missing.ts").kind).toBe("unrecognized");
    expect(resolveArchitecturePath(reference, "src/app/missing/child.ts", "file")).toEqual({ kind: "unrecognized", node: null });
  });

  it("honors allowFiles=false in open directories and does not infer an unknown target kind", () => {
    const closedForFiles = { ...node("src/features/orders/domain"), allowFiles: false };
    const edited = { ...reference, nodes: reference.nodes.map((candidate) => candidate.path === closedForFiles.path ? closedForFiles : candidate) };
    expect(resolveArchitecturePath(edited, `${closedForFiles.path}/new.ts`, "file")).toEqual({ kind: "unrecognized", node: null });
    expect(resolveArchitecturePath(edited, `${closedForFiles.path}/new.ts`).kind).toBe("within-boundary");
    expect(resolveArchitecturePath(reference, "src/features/orders/domain/new.ts").kind).toBe("within-boundary");
    expect(resolveArchitecturePath(reference, "src/features/orders/index.ts", "unknown").kind).toBe("declared");
  });

  it("rejects descendants of declared files and avoids path-prefix ownership", () => {
    expect(resolveArchitecturePath(reference, "src/features/orders/index.ts/child.ts", "file")).toEqual({ kind: "unrecognized", node: null });
    expect(resolveArchitecturePath(reference, "src/features/ordership/infrastructure/api", "directory")).toEqual({ kind: "unrecognized", node: null });
  });

  it("leaves inputs unchanged and returns deterministic values", () => {
    const before = structuredClone(reference);
    const first = resolveArchitecturePath(reference, "src/features/orders/infrastructure/api/missing.ts", "file");
    const second = resolveArchitecturePath(reference, "src/features/orders/infrastructure/api/missing.ts", "file");
    expect(reference).toEqual(before);
    expect(first).toEqual(second);
    const firstInspection = getNodeInspection(node("src/features/orders"), reference.decisionRecord, reference.policyBindings, reference.flows);
    const secondInspection = getNodeInspection(node("src/features/orders"), reference.decisionRecord, reference.policyBindings, reference.flows);
    expect(firstInspection).toEqual(secondInspection);
    expect(reference).toEqual(before);
  });
});
