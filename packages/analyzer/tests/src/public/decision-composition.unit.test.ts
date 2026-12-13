import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";

import type { architectureConfigSchema as decisionSchema } from "#src/features/architecture/domain/schema.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import {
  architectureConfigSchema,
  architectureDecisionCatalog,
  createReferenceArchitecture,
  materializeArchitecture,
  normalizeArchitecture,
} from "#src/public/architecture.js";

const base = () => normalizeArchitecture({ version: 2 });

function compose(overrides = {}, featureName = "orders") {
  return createReferenceArchitecture({
    architecture: { ...base(), ...overrides },
    paths: { source: "src", features: "src/features", packages: null, tests: null },
    featureName,
  });
}

function nodeMap(reference: ReturnType<typeof createReferenceArchitecture>) {
  return new Map(reference.nodes.map((node) => [node.path, node]));
}

describe("decision-composed reference architecture v2", () => {
  it("loads the blueprint defaults with only the global style entry enabled", () => {
    const architecture = base();
    expect(architecture).toMatchObject({ version: 2, blueprint: "feature-layered", decisions: {}, extensions: {} });
    const reference = compose();
    expect(reference.nodes.some(({ path }) => path === "src/features/orders/infrastructure/api")).toBe(false);
    expect(reference.nodes.some(({ path }) => path === "src/features/orders/application/state")).toBe(false);
    expect(reference.extensionRecord.filter(({ enabled }) => enabled).map(({ id }) => id)).toEqual(["global-styles"]);
    expect(reference.decisionRecord.find(({ id }) => id === "api-contracts")).toMatchObject({ value: "colocated", source: "blueprint" });
    expect(reference.decisionRecord.find(({ id }) => id === "api-operations")).toMatchObject({ value: "flat", source: "blueprint" });
  });

  it("composes backend integration, API operation grouping, and DTO placement independently", () => {
    const reference = compose({
      extensions: { "backend-integration": true },
      decisions: { "api-operations": "read-write", "api-contracts": "dto" },
    });
    const nodes = nodeMap(reference);
    for (const path of [
      "src/features/orders/infrastructure/api",
      "src/features/orders/infrastructure/api/read",
      "src/features/orders/infrastructure/api/write",
      "src/features/orders/infrastructure/api/dto",
      "src/features/orders/infrastructure/api/mappers",
    ]) expect(nodes.has(path), path).toBe(true);
    expect(nodes.get("src/features/orders/infrastructure/api")!.provenance).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "extension", id: "backend-integration", enabled: true })]),
    );
    expect(nodes.get("src/features/orders/infrastructure/api/read")!.provenance).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "decision", id: "api-operations", value: "read-write" })]),
    );
    expect(nodes.get("src/features/orders/infrastructure/api/dto")!.provenance).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "decision", id: "api-contracts", value: "dto" })]),
    );
  });

  it("keeps application use-case read/write independent from API read/write", () => {
    const applicationOnly = compose({ decisions: { "use-case-organization": "read-write" } });
    const appNodes = nodeMap(applicationOnly);
    expect(appNodes.get("src/features/orders/application/read")).toMatchObject({
      required: false,
      provenance: [expect.objectContaining({ kind: "decision", id: "use-case-organization", value: "read-write" })],
    });
    expect(appNodes.get("src/features/orders/application/write")).toBeDefined();
    expect(appNodes.has("src/features/orders/infrastructure/api/read")).toBe(false);

    const apiOnly = compose({
      extensions: { "backend-integration": true },
      decisions: { "api-operations": "read-write" },
    });
    const apiNodes = nodeMap(apiOnly);
    expect(apiNodes.has("src/features/orders/infrastructure/api/read")).toBe(true);
    expect(apiNodes.has("src/features/orders/application/read")).toBe(false);
  });

  it("preserves custom global layer names in every feature contribution", () => {
    const architecture = {
      ...base(),
      layers: { domain: "core", application: "usecases", infrastructure: "adapters", ui: "ui", composition: "wiring" },
      extensions: { "backend-integration": true },
      decisions: { "api-operations": "read-write", "api-contracts": "dto" },
    };
    const reference = createReferenceArchitecture({
      architecture,
      paths: { source: "src", features: "src/features", packages: null, tests: null },
      featureName: "orders",
    });
    const paths = new Set(reference.nodes.map(({ path }) => path));
    expect(paths.has("src/features/orders/core")).toBe(true);
    expect(paths.has("src/features/orders/usecases")).toBe(true);
    expect(paths.has("src/features/orders/adapters/api/read")).toBe(true);
    expect(paths.has("src/features/orders/adapters/api/dto")).toBe(true);
    expect(paths.has("src/features/orders/ui")).toBe(true);
    expect(paths.has("src/features/orders/wiring")).toBe(true);
  });

  it("resolves feature overrides only for their owner and records their provenance", () => {
    const architecture = {
      ...base(),
      features: {
        orders: {
          decisions: { "api-operations": "read-write", "api-contracts": "dto" },
          extensions: { "backend-integration": true },
        },
        billing: { decisions: { "api-operations": "flat" }, extensions: { "backend-integration": true } },
      },
    };
    const orders = createReferenceArchitecture({ architecture, paths: { source: "src", features: "src/features", packages: null, tests: null }, featureName: "orders" });
    const billing = createReferenceArchitecture({ architecture, paths: { source: "src", features: "src/features", packages: null, tests: null }, featureName: "billing" });
    expect(nodeMap(orders).has("src/features/orders/infrastructure/api/read")).toBe(true);
    expect(nodeMap(orders).has("src/features/orders/infrastructure/api/dto")).toBe(true);
    expect(nodeMap(billing).has("src/features/billing/infrastructure/api")).toBe(true);
    expect(nodeMap(billing).has("src/features/billing/infrastructure/api/read")).toBe(false);
    expect(orders.decisionRecord.find(({ id }) => id === "api-operations")).toMatchObject({ source: "feature", scope: "feature", owner: "orders" });
    expect(billing.decisionRecord.find(({ id }) => id === "api-operations")).toMatchObject({ source: "feature", scope: "feature", owner: "billing", value: "flat" });
  });

  it("rejects feature overrides of repository-scoped choices", () => {
    expect(() => normalizeArchitecture({
      version: 2 as const,
      features: { orders: { decisions: { "http-client": "feature" } } },
    })).toThrow(/http-client is repository-scoped/);
  });

  it("lets a feature opt out of a capability with inherited configured decisions", () => {
    const architecture = { version: 2 as const,
      extensions: { "backend-integration": true },
      decisions: { "api-contracts": "dto", "api-operations": "read-write" },
      features: { offline: { extensions: { "backend-integration": false } } },
    };
    const offline = createReferenceArchitecture({ architecture, featureName: "offline" });
    expect(offline.nodes.some((node) => node.path.includes("/infrastructure/api"))).toBe(false);
    expect(offline.decisionRecord.find((entry) => entry.id === "api-contracts"))
      .toMatchObject({ value: "dto", active: false, source: "configuration" });
    expect(createReferenceArchitecture({ architecture, featureName: "online" }).nodes.some((node) => node.path.endsWith("/api/dto"))).toBe(true);
    Object.assign(architecture.features.offline, { decisions: { "api-contracts": "colocated" } });
    expect(() => normalizeArchitecture(architecture)).toThrow(/requires enabled extension/);
  });

  it.each([
    [{ version: 3 }, /architecture\.version must be 2/],
    [{ version: 2, blueprint: "unknown" }, /architecture.blueprint must be one of/],
    [{ version: 2, decisions: { unknown: "x" } }, /unknown key "unknown"/],
    [{ version: 2, decisions: { "api-operations": "sometimes" } }, /api-operations must be one of/],
    [{ version: 2, unexpected: true }, /unknown key "unexpected"/],
    [{ version: 2, extensions: { "backend-integration": "yes" } }, /must be a boolean/],
  ])("rejects unknown or malformed configuration %j", (value, message) => {
    expect(() => normalizeArchitecture(value as Parameters<typeof normalizeArchitecture>[0])).toThrow(message);
  });

  it.each([
    [{ version: 2, decisions: { "api-operations": "read-write" } }, /requires enabled extension "backend-integration"/],
    [{ version: 2, decisions: { "state-selectors": "directory" } }, /requires enabled extension "client-state"/],
    [{ version: 2, decisions: { "ui-state-engine": "react" } }, /requires enabled extension "ui-state"/],
  ])("rejects choices whose enabling extension is disabled %j", (value, message) => {
    expect(() => normalizeArchitecture(value as Parameters<typeof normalizeArchitecture>[0])).toThrow(message);
  });

  it("records blueprint, repository configuration, and feature provenance distinctly", () => {
    const reference = compose({
      extensions: { "backend-integration": true },
      decisions: { "api-contracts": "dto" },
      features: { orders: { decisions: { "api-operations": "read-write" } } },
    });
    expect(reference.decisionRecord.find(({ id }) => id === "use-case-organization")).toMatchObject({ source: "blueprint", scope: "feature", owner: "orders", value: "flat" });
    expect(reference.decisionRecord.find(({ id }) => id === "api-contracts")).toMatchObject({ source: "configuration", scope: "feature", owner: "orders", value: "dto" });
    expect(reference.decisionRecord.find(({ id }) => id === "api-operations")).toMatchObject({ source: "feature", scope: "feature", owner: "orders", value: "read-write" });
    expect(reference.extensionRecord.find(({ id }) => id === "backend-integration")).toMatchObject({ source: "configuration", scope: "feature", owner: "orders", enabled: true });
  });

  it("does not mutate inputs, returns deterministic nodes, and freezes the catalog", () => {
    const input = { version: 2 as const, extensions: { "backend-integration": true }, decisions: { "api-contracts": "dto" } };
    const before = structuredClone(input);
    const normalized = normalizeArchitecture(input)!;
    expect(input).toEqual(before);
    expect(createReferenceArchitecture({ architecture: normalized, paths: { source: "src", features: "src/features", packages: null, tests: null }, featureName: "orders" }))
      .toEqual(createReferenceArchitecture({ architecture: normalized, paths: { source: "src", features: "src/features", packages: null, tests: null }, featureName: "orders" }));
    expect(Object.isFrozen(architectureDecisionCatalog)).toBe(true);
    expect(Object.isFrozen(architectureDecisionCatalog.decisions["api-contracts"].options.dto.nodes[0])).toBe(true);
  });

  it("keeps every catalog option schema-synchronized and every referenced rule registered", () => {
    const ajv = new Ajv({ allErrors: true });
    const validate = ajv.compile(architectureConfigSchema);
    expect(validate(materializeArchitecture({ version: 2 }, { featureNames: ["orders"] }))).toBe(true);
    const properties = architectureConfigSchema.properties as typeof decisionSchema.properties;
    for (const [id, definition] of Object.entries(architectureDecisionCatalog.decisions)) {
      expect(properties.decisions.properties[id].enum).toEqual([...Object.keys(definition.options), null]);
      const featureSchema = properties.features.patternProperties["^[a-zA-Z][a-zA-Z0-9_-]*$"].properties.decisions;
      expect(Object.hasOwn(featureSchema.properties, id)).toBe(architectureDecisionCatalog.blueprints["feature-layered"].featureOverrides.includes(id));
    }
    expect(validate({ version: 2, decisions: { "api-operations": "unknown" } })).toBe(false);
    const codes = new Set(Object.values(lintMessageRegistry).flatMap((category) => Object.values(category).map(({ code }) => code)));
    const reference = compose({ extensions: { "backend-integration": true, "client-state": true }, decisions: { "api-operations": "read-write", "api-contracts": "dto", "state-selectors": "directory", "ui-hooks": "directory" } });
    for (const node of reference.nodes) for (const rule of node.rules) expect(codes.has(rule), `${node.path}: ${rule}`).toBe(true);
  });

  it("resolves the cartesian product of supported API, application, state, and UI choices", () => {
    const apiOperations = Object.keys(architectureDecisionCatalog.decisions["api-operations"].options);
    const apiContracts = Object.keys(architectureDecisionCatalog.decisions["api-contracts"].options);
    const useCases = Object.keys(architectureDecisionCatalog.decisions["use-case-organization"].options);
    const httpClients = Object.keys(architectureDecisionCatalog.decisions["http-client"].options);
    const selectors = Object.keys(architectureDecisionCatalog.decisions["state-selectors"].options);
    const uiLogic = Object.keys(architectureDecisionCatalog.decisions["ui-hooks"].options);
    for (const operations of apiOperations) for (const contracts of apiContracts) for (const useCase of useCases) for (const httpClient of httpClients) for (const selector of selectors) for (const ui of uiLogic) {
      const reference = compose({
        extensions: { "backend-integration": true, "client-state": true },
        decisions: { "api-operations": operations, "api-contracts": contracts, "use-case-organization": useCase, "http-client": httpClient, "state-selectors": selector, "ui-hooks": ui },
      });
      const paths = new Set(reference.nodes.map(({ path }) => path));
      expect(paths.size).toBe(reference.nodes.length);
      for (const node of reference.nodes) {
        if (node.path === "src" || node.path === "packages" || node.path === "tests") continue;
        expect(paths.has(node.path.slice(0, node.path.lastIndexOf("/"))), `${node.path} has a declared parent`).toBe(true);
      }
    }
  });
});
