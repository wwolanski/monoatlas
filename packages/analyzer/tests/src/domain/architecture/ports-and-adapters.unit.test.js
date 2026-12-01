import { describe, expect, it } from "vitest";

import {
  createReferenceArchitecture,
  getArchitectureSeedPlan,
  architectureDecisionCatalog,
  materializeArchitecture,
  resolveArchitecturePath,
  validateExplicitArchitecture,
} from "@repoatlas/analyzer/architecture";
import { resolveRepositoryConfig } from "@repoatlas/analyzer/config";

import { explicitFixtureConfig } from "../../../../../../tests/support/explicit-fixture-config.js";

const reference = (architecture = {}, featureName = "orders") => createReferenceArchitecture({ architecture, featureName });
const ports = (model) => model.nodes.find(({ nodeId }) => nodeId === "feature.ports-dir");
const adapters = (model) => model.nodes.find(({ nodeId }) => nodeId === "feature.adapters-dir");

describe("ports and adapters capability", () => {
  it("materializes an explicit lightweight default and lets a feature override the template", () => {
    const defaults = materializeArchitecture({}, { featureNames: ["orders"] });
    expect(defaults.extensions["ports-and-adapters"]).toBe(false);
    expect(defaults.features.orders.extensions["ports-and-adapters"]).toBe(false);
    expect(ports(reference(defaults))).toBeUndefined();
    expect(adapters(reference(defaults))).toBeUndefined();
    const architecture = materializeArchitecture({
      extensions: { "ports-and-adapters": true },
      features: { orders: {}, preview: { extensions: { "ports-and-adapters": false } } },
    });
    expect(ports(reference(architecture))).toMatchObject({ module: "ports-and-adapters", role: "application", presence: "optional" });
    expect(adapters(reference(architecture))).toMatchObject({ nodeId: "feature.adapters-dir", module: "ports-and-adapters", role: "infrastructure", responsibility: "outbound-adapter", presence: "optional" });
    expect(ports(reference(architecture, "preview"))).toBeUndefined();
    expect(architecture.features.orders.extensions["ports-and-adapters"]).toBe(true);
    expect(architecture.features.preview.extensions["ports-and-adapters"]).toBe(false);
  });

  it("declares one shared module with separate port and adapter roles and atomic policy effects", () => {
    const extension = architectureDecisionCatalog.extensions["ports-and-adapters"];
    expect(extension.module).toBe("ports-and-adapters");
    expect(extension.nodes).toEqual(expect.arrayContaining([
      expect.objectContaining({ nodeId: "feature.ports-dir", role: "application", responsibility: "outbound-port" }),
      expect.objectContaining({ nodeId: "feature.adapters-dir", role: "infrastructure", responsibility: "outbound-adapter" }),
    ]));
    expect(architectureDecisionCatalog.extensions["backend-integration"].nodes).toEqual(expect.arrayContaining([
      expect.objectContaining({ nodeId: "feature.backend-integration.infrastructure.api", role: "infrastructure", responsibility: "technical-integration" }),
      expect.objectContaining({ nodeId: "feature.api-gateway", path: "{infrastructure}/api/gateway.ts", description: expect.stringContaining("Keep application-port implementations in the adapters boundary.") }),
    ]));
    expect(architectureDecisionCatalog.examples["injected-operation"].nodes).toEqual(expect.arrayContaining([
      expect.objectContaining({ nodeId: "feature.example.injected-operation.adapter", path: "{infrastructure}/adapters/_in-memory-operation.example.ts", module: "ports-and-adapters", responsibility: "outbound-adapter", requires: ["ports-and-adapters"] }),
      expect.objectContaining({ nodeId: "feature.example.injected-operation.http-adapter", path: "{infrastructure}/adapters/_http-operation.example.ts", requires: ["ports-and-adapters", "backend-integration"] }),
    ]));
    expect(reference({ extensions: { "ports-and-adapters": false } }).nodes).toEqual(expect.arrayContaining([
      expect.objectContaining({ nodeId: "feature.storage-dir", role: "infrastructure", responsibility: "technical-integration" }),
    ]));
    expect(architectureDecisionCatalog.policyEffects.definitions.filter(({ id }) => [
      "port-application-dependencies", "technical-application-dependencies", "adapter-privacy", "adapter-port-declaration",
    ].includes(id)).map(({ id, checks }) => [id, checks.map(({ rule }) => rule)])).toEqual([
      ["port-application-dependencies", ["BOUNDARY-040"]],
      ["technical-application-dependencies", ["BOUNDARY-041"]],
      ["adapter-privacy", ["BOUNDARY-042"]],
      ["adapter-port-declaration", ["API-006"]],
    ]);
  });

  it("rejects the replaced explicit-ports key with a direct configuration update instruction", () => {
    const architecture = materializeArchitecture({}, { featureNames: ["orders"] });
    architecture.extensions["explicit-ports"] = false;
    const issues = validateExplicitArchitecture(architecture);
    expect(issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "architecture.extensions.explicit-ports", hint: expect.stringContaining("architecture.extensions.ports-and-adapters") }),
    ]));
    const config = explicitFixtureConfig();
    config.applications.client.architecture = architecture;
    expect(() => resolveRepositoryConfig(config, "/repoatlas-ports-test")).toThrow();
    expect(() => reference({ extensions: { "explicit-ports": true } })).toThrow(/replace it with ports-and-adapters/i);
    expect(() => reference({ features: { orders: { extensions: { "explicit-ports": true } } } }))
      .toThrow(/replace it with ports-and-adapters/i);
  });

  it.each([undefined, null, "true", 1])("rejects missing or non-boolean persisted capability %s", (value) => {
    const architecture = materializeArchitecture({}, { featureNames: ["orders"] });
    if (value === undefined) {
      delete architecture.extensions["ports-and-adapters"];
      delete architecture.features.orders.extensions["ports-and-adapters"];
    } else {
      architecture.extensions["ports-and-adapters"] = value;
      architecture.features.orders.extensions["ports-and-adapters"] = value;
    }
    expect(validateExplicitArchitecture(architecture).map(({ field }) => field)).toEqual(expect.arrayContaining([
      "architecture.extensions.ports-and-adapters", "architecture.features.orders.extensions.ports-and-adapters",
    ]));
    const config = explicitFixtureConfig();
    config.applications.client.architecture = architecture;
    expect(() => resolveRepositoryConfig(config, "/repoatlas-ports-test")).toThrow();
  });

  it.each([false, true])("does not require an adapter, port file or composition for a pure feature (%s)", (enabled) => {
    const model = reference({ extensions: { "ports-and-adapters": enabled } });
    const required = model.nodes.filter(({ required }) => required);
    expect(required.some(({ path }) => /\/(ports|infrastructure|composition)(\/|$)/.test(path))).toBe(false);
    const plan = getArchitectureSeedPlan(model, { selection: { starters: false, examples: [], excluded: [] } });
    expect(plan.entries.filter(({ kind, path }) => kind === "file" && /\/(ports|infrastructure|composition)(\/|$)/.test(path))
      .every(({ path, contentKind, required }) => path.endsWith("/.gitkeep") && contentKind === "structural" && !required)).toBe(true);
    expect(model.nodes.find(({ nodeId }) => nodeId === "feature.application").rules).toEqual(expect.arrayContaining([
      "BOUNDARY-004", "BOUNDARY-005", "BOUNDARY-013", "BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-038",
    ]));
  });

  it.each([true, false])("preserves both selected boundaries without examples when starters are %s", (starters) => {
    const architecture = { features: {
      orders: { extensions: { "ports-and-adapters": true } },
      preview: { extensions: { "ports-and-adapters": false } },
    } };
    const selection = { starters, examples: [], excluded: [] };
    const plan = getArchitectureSeedPlan(reference(architecture), { selection });
    for (const nodeId of ["feature.ports-dir", "feature.adapters-dir"]) {
      expect(plan.entries.find((entry) => entry.nodeId === nodeId)).toMatchObject({
        owner: "orders", kind: "directory", presence: "optional", required: false,
      });
    }
    expect(plan.entries.find(({ path }) => path === "src/features/orders/infrastructure/adapters/.gitkeep"))
      .toMatchObject({ kind: "file", contentKind: "structural", required: false });
    expect(plan.entries.some(({ path }) => path === "src/features/orders/application/ports/.gitkeep")).toBe(!starters);
    expect(plan.entries.some(({ contentKind }) => contentKind === "example")).toBe(false);
    const other = getArchitectureSeedPlan(reference(architecture, "preview"), { selection });
    expect(other.entries.some(({ path }) => /\/(ports|adapters)(\/|$)/.test(path))).toBe(false);
  });

  it("keeps capability scope and contracts independent from integration and organization choices", () => {
    for (const enabled of [false, true]) {
      const architecture = materializeArchitecture({ extensions: {
        "ports-and-adapters": enabled, "backend-integration": true, "server-cache": true,
        "client-state": true, "ui-state": true, "workflow-state": true,
      }, decisions: { "use-case-organization": "read-write", "ui-model": "directory" } });
      const model = reference(architecture);
      expect(Boolean(ports(model))).toBe(enabled);
      expect(model.extensionRecord.filter(({ id }) => ["server-cache", "workflow-state", "client-state"].includes(id)))
        .toEqual(expect.arrayContaining([expect.objectContaining({ id: "server-cache", enabled: true }),
          expect.objectContaining({ id: "workflow-state", enabled: true }), expect.objectContaining({ id: "client-state", enabled: true })]));
    }
    expect(() => reference({ extensions: { "ports-and-adapters": true, "server-cache": true, "backend-integration": false } }))
      .toThrow(/backend-integration/);
  });

  it("resolves the declared port boundary after root, feature and application renames", () => {
    const model = createReferenceArchitecture({ featureName: "renamed", paths: { source: "client", features: "client/modules" },
      architecture: { extensions: { "ports-and-adapters": true }, layers: { application: "logic", infrastructure: "integrations" } } });
    expect(ports(model)).toMatchObject({ nodeId: "feature.ports-dir", owner: "renamed", path: "client/modules/renamed/logic/ports" });
    expect(adapters(model)).toMatchObject({ nodeId: "feature.adapters-dir", owner: "renamed", path: "client/modules/renamed/integrations/adapters" });
    const plan = getArchitectureSeedPlan(model, { selection: { starters: false, examples: [], excluded: [] } });
    expect(plan.entries.map(({ path }) => path)).toEqual(expect.arrayContaining([
      "client/modules/renamed/logic/ports/.gitkeep", "client/modules/renamed/integrations/adapters/.gitkeep",
    ]));
    expect(resolveArchitecturePath(model, "client/modules/renamed/logic/ports/load-order.ts", "file").kind).toBe("within-boundary");
    const off = reference();
    expect(resolveArchitecturePath(off, "src/features/orders/application/ports/load-order.ts", "file").kind).toBe("unrecognized");
  });

  it("leaves architecture explicitly unmanaged when the profile is null", () => {
    const config = explicitFixtureConfig();
    config.applications.client.architecture = null;
    expect(() => resolveRepositoryConfig(config, "/repoatlas-ports-test")).toThrow(/must explicitly declare its complete feature-layered architecture/);
  });
});
