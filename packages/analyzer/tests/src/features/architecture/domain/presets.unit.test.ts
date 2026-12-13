import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";

import {
  architectureConfigSchema, architectureDecisionCatalog, createReferenceArchitecture,
  getArchitectureOptions, getNodeInspection, materializeArchitecture, normalizeArchitecture, validateArchitectureCatalog,
} from "@monoatlas/analyzer/architecture";

const selection = (preset: string) => ({ presets: { "backend-integration": { preset, version: 1 } } });
const architecture = <F extends object, E extends object = object>(features: F, extra?: E) =>
  Object.assign({ version: 2 as const, extensions: { "backend-integration": true }, features }, extra);
const reference = (value: NonNullable<Parameters<typeof createReferenceArchitecture>[0]>["architecture"], featureName = "orders") => createReferenceArchitecture({ architecture: value, featureName });
const decision = (result: ReturnType<typeof reference>, id: string) => result.decisionRecord.find((entry) => entry.id === id);

describe("feature-local API presets", () => {
  it("accepts an explicitly enabled local responsibility without activating its siblings", () => {
    const value = { version: 2 as const, features: { orders: { ...selection("advanced"), extensions: { "backend-integration": true } } } };
    expect(reference(value).presetRecord[0]).toMatchObject({ preset: "advanced", owner: "orders" });
    expect(reference(value, "billing").extensionRecord.find((entry) => entry.id === "backend-integration")!.enabled).toBe(false);
    expect(reference(value, "billing").presetRecord).toEqual([]);
    expect(reference(value, "billing").nodes.some((node) => node.module === "backend-integration")).toBe(false);
  });
  it.each([
    ["simple", "flat", "colocated", []],
    ["standard", "flat", "dto", ["dto", "mappers"]],
    ["advanced", "read-write", "dto", ["read", "write", "dto", "mappers"]],
  ])("expands %s into concrete owned decisions and structural roles", (preset, operations, contracts, folders) => {
    const result = reference(architecture({ orders: selection(preset) }));
    expect(decision(result, "api-operations")).toMatchObject({ value: operations, source: "preset", owner: "orders", scope: "feature", deviation: false });
    expect(decision(result, "api-contracts")).toMatchObject({ value: contracts, preset: { module: "backend-integration", preset, version: 1, value: contracts } });
    for (const name of ["read", "write", "dto", "mappers"]) {
      const node = result.nodes.find((entry) => entry.path === `src/features/orders/infrastructure/api/${name}`);
      const expectedNode = folders.includes(name)
        ? { role: "infrastructure", module: "backend-integration", required: false, presence: "optional", provenance: [{ source: "preset" }] }
        : null;
      const actualNode = node ? {
        role: node.role, module: node.module, required: node.required, presence: node.presence,
        provenance: node.provenance.map(({ source }) => ({ source })),
      } : null;
      expect(actualNode).toEqual(expectedNode);
    }
    expect(result.presetRecord).toEqual([expect.objectContaining({ preset, version: 1, status: "exact", deviations: [] })]);
  });

  it("uses blueprint → template → preset → explicit feature decisions and isolates siblings", () => {
    const value = architecture({
      orders: { ...selection("standard"), decisions: { "api-operations": "read-write" } },
      billing: selection("simple"),
    }, { decisions: { "api-operations": "read-write", "api-contracts": "dto", "http-client": "feature" } });
    const orders = reference(value);
    const billing = reference(value, "billing");
    const other = reference(value, "other");
    expect(decision(orders, "api-contracts")).toMatchObject({ value: "dto", source: "preset" });
    expect(decision(orders, "api-operations")).toMatchObject({ value: "read-write", source: "feature", deviation: true, preset: { value: "flat" } });
    expect(orders.presetRecord[0]).toMatchObject({ status: "modified", deviations: [{ id: "api-operations", presetValue: "flat", value: "read-write", source: "feature" }] });
    expect(decision(billing, "api-contracts")).toMatchObject({ value: "colocated", source: "preset" });
    expect(decision(billing, "api-operations")).toMatchObject({ value: "flat", source: "preset" });
    expect(decision(other, "api-contracts")).toMatchObject({ value: "dto", source: "configuration" });
    expect(other.presetRecord).toEqual([]);
    for (const result of [orders, billing, other]) expect(decision(result, "http-client")).toMatchObject({ value: "feature", scope: "repository", source: "configuration" });
    const restored = reference(architecture({ orders: { ...selection("standard"), decisions: { "api-contracts": "dto" } } }));
    expect(restored.presetRecord[0]).toMatchObject({ status: "exact", deviations: [] });
    expect(decision(restored, "api-contracts")).toMatchObject({ source: "feature", deviation: false });
  });

  it("keeps renamed layers, policy checks and import roles identical to concrete decisions", () => {
    const value = architecture({ orders: selection("advanced") }, { layers: { infrastructure: "adapters", application: "usecases", ui: "ui" } });
    const result = reference(value);
    const explicit = reference(architecture({ orders: { decisions: { "api-operations": "read-write", "api-contracts": "dto" } } }, { layers: value.layers }));
    expect(result.nodes.map(({ path, role, module }) => ({ path, role, module }))).toEqual(explicit.nodes.map(({ path, role, module }) => ({ path, role, module })));
    expect(result.policyBindings.map(({ id, checks }) => ({ id, checks }))).toEqual(explicit.policyBindings.map(({ id, checks }) => ({ id, checks })));
    const node = result.nodes.find((entry) => entry.path.endsWith("/adapters/api"));
    const inspection = getNodeInspection(node!, result.decisionRecord, result.policyBindings, result.flows, result.presetRecord);
    expect(inspection.presets).toEqual(result.presetRecord);
    expect(inspection.decisions.find((entry) => entry.id === "api-contracts")!.source).toBe("preset");
  });

  it.each<[object, RegExp]>([
    [architecture({ orders: selection("simple") }, { extensions: {} }), /requires enabled extension "backend-integration"/],
    [architecture({ orders: { ...selection("simple"), extensions: { "backend-integration": false } } }), /requires enabled extension/],
    [architecture({ orders: selection("unknown") }), /preset must be one of/],
    [architecture({ orders: { presets: { "backend-integration": { preset: "simple" } } } }), /version must be 1/],
    [architecture({ orders: { presets: { "backend-integration": { preset: "simple", version: 2 } } } }), /version must be 1/],
    [architecture({ orders: { presets: { ui: { preset: "simple", version: 1 } } } }), /unknown preset owner/],
    [architecture({ orders: { presets: { "backend-integration": "simple" } } }), /must be a mapping/],
    [architecture({ orders: { presets: [] } }), /must be a mapping/],
    [architecture({ orders: { presets: { "backend-integration": { preset: "simple", version: 1, decisions: { "http-client": "feature" } } } } }), /unknown key "decisions"/],
    [architecture({ orders: { ...selection("simple"), decisions: { "http-client": "feature" } } }), /repository-scoped/],
    [architecture({}, { presets: { "backend-integration": { preset: "simple", version: 1 } } }), /unknown key "presets"/],
  ])("rejects invalid preset configuration %j", (value, error) => {
    expect(() => normalizeArchitecture(value as Parameters<typeof normalizeArchitecture>[0])).toThrow(error);
  });

  it("publishes the same versioned catalog values and availability through options", () => {
    const result = reference(architecture({ orders: selection("standard") }));
    const node = result.nodes.find((entry) => entry.path.endsWith("/infrastructure/api"));
    const options = getArchitectureOptions(result, node!, { featureName: "orders" });
    expect(options.presets[0].current).toEqual(result.presetRecord[0]);
    for (const entry of options.presets[0].options) {
      expect(entry).toMatchObject({ available: true, version: 1, requires: ["backend-integration"], reasons: [], decisions: architectureDecisionCatalog.presets["backend-integration"].options[entry.value].decisions });
    }
    const inactive = reference({ version: 2 });
    const feature = inactive.nodes.find((entry) => entry.role === "feature");
    expect(getArchitectureOptions(inactive, feature!, { featureName: "orders" }).presets[0].options.every((entry) => !entry.available && entry.reasons.some(({ code }) => code === "extension-required"))).toBe(true);
    expect(getArchitectureOptions(result, result.nodes.find((entry) => entry.role === "feature")!).presets[0].options.every((entry) => !entry.available && entry.reasons.some(({ code }) => code === "feature-required"))).toBe(true);
    const http = options.decisions.find((entry) => entry.id === "http-client");
    expect(http!.options.every((entry) => !entry.available && entry.reasons.some(({ code }) => code === "repository-scope"))).toBe(true);
  });

  it("keeps shape schema synchronized and rejects old, repository and wrong-owner references", () => {
    const validate = new Ajv({ allErrors: true }).compile(architectureConfigSchema);
    for (const preset of Object.keys(architectureDecisionCatalog.presets["backend-integration"].options)) {
      expect(validate(materializeArchitecture(architecture({ orders: selection(preset) }), { featureNames: ["orders"] }))).toBe(true);
    }
    for (const value of [architecture({}, { presets: selection("simple").presets }), architecture({ orders: { presets: { ui: { preset: "simple", version: 1 } } } }), architecture({ orders: { presets: { "backend-integration": { preset: "simple", version: 0 } } } }), architecture({ orders: { presets: { "backend-integration": { preset: "unknown", version: 1 } } } })]) expect(validate(value)).toBe(false);
  });

  it.each(["http-client", "ui-hooks", "unknown"])("rejects catalog presets claiming decision %s outside their owner", (id) => {
    const catalog = structuredClone(architectureDecisionCatalog);
    Object.assign(catalog.presets["backend-integration"].options.simple.decisions, { [id]: id === "http-client" ? "shared" : "colocated" });
    expect(() => validateArchitectureCatalog(catalog)).toThrow(/owner and feature scope|unknown reference/);
  });

  it("is deterministic across repeated resolution, key ordering and all supported extension compositions", () => {
    for (const preset of ["simple", "standard", "advanced"]) for (const cache of [false, true]) for (const state of [false, true]) {
      const value = architecture({ orders: selection(preset), billing: selection("simple") }, { extensions: { "backend-integration": true, "server-cache": cache, "client-state": state }, decisions: { "ui-hooks": "directory", ...(cache ? { "cache-invalidation": "events" } : {}) } });
      const before = structuredClone(value);
      const result = reference(value);
      expect(reference({ ...value, features: { billing: value.features.billing, orders: value.features.orders } })).toEqual(result);
      expect(reference(value)).toEqual(result);
      expect(value).toEqual(before);
      expect(new Set(result.nodes.map(({ path }) => path)).size).toBe(result.nodes.length);
    }
  });
});
