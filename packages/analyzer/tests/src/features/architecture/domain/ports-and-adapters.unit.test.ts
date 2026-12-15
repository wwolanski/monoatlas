import { describe, expect, it } from "vitest";

import { resolveInjectedOperationExamplePaths } from "#src/features/architecture/domain/injected-operation-example.js";
import { authorRepositoryConfiguration, projectRepositoryArchitecture, validateAuthoredArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import type { AuthoredClientArchitecture } from "#src/features/architecture/domain/owner-architecture-config.types.js";
import { resolveQueryExamplePaths } from "#src/features/architecture/domain/query-example.js";
import {
  type ExplicitArchitecture,
  createReferenceArchitecture,
  getArchitectureSeedPlan,
  architectureDecisionCatalog,
  materializeArchitecture,
  resolveArchitecturePath,
  validateExplicitArchitecture,
} from "@monoatlas/analyzer/architecture";
import { resolveRepositoryConfig } from "@monoatlas/analyzer/config";

import { explicitFixtureConfig } from "../../../../../../../tests/support/explicit-fixture-config.js";

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> };
type AuthoredClient = Mutable<AuthoredClientArchitecture>;
type Client = ExplicitArchitecture;
const reference = (architecture = {}, featureName = "orders") => createReferenceArchitecture({ architecture, featureName });
const ports = (model: ReturnType<typeof reference>) => model.nodes.find(({ nodeId }) => nodeId === "feature.ports-dir");
const adapters = (model: ReturnType<typeof reference>) => model.nodes.find(({ nodeId }) => nodeId === "feature.adapters-dir");

describe("ports and adapters capability", () => {
  it("materializes an explicit lightweight default and lets a feature override the template", () => {
    const defaults = materializeArchitecture({}, { featureNames: ["orders"] })!;
    expect(defaults.extensions["ports-and-adapters"]).toBe(false);
    expect(defaults.features.orders.extensions["ports-and-adapters"]).toBe(false);
    expect(ports(reference(defaults))).toBeUndefined();
    expect(adapters(reference(defaults))).toBeUndefined();
    const architecture = materializeArchitecture({
      extensions: { "ports-and-adapters": true },
      features: { orders: {}, preview: { extensions: { "ports-and-adapters": false } } },
    })!;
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
      expect.objectContaining({ nodeId: "feature.example.injected-operation.adapter", path: "{outboundAdapters}/_in-memory-operation-adapter.example.ts", module: "ports-and-adapters", responsibility: "outbound-adapter", requires: ["ports-and-adapters"] }),
      expect.objectContaining({ nodeId: "feature.example.injected-operation.http-adapter", path: "{outboundAdapters}/_http-operation-adapter.example.ts", requires: ["ports-and-adapters", "backend-integration"] }),
    ]));
    expect(reference({ extensions: { "ports-and-adapters": false } }).nodes).toEqual(expect.arrayContaining([
      expect.objectContaining({ nodeId: "feature.storage-dir", role: "infrastructure", responsibility: "technical-integration" }),
    ]));
    expect(architectureDecisionCatalog.policyEffects.definitions.filter(({ id }) => [
      "port-application-dependencies", "technical-application-dependencies", "adapter-privacy", "adapter-port-declaration",
      "composition-port-bindings",
    ].includes(id)).map(({ id, checks }) => [id, checks.map(({ rule }) => rule)])).toEqual([
      ["port-application-dependencies", ["BOUNDARY-040"]],
      ["technical-application-dependencies", ["BOUNDARY-041"]],
      ["adapter-privacy", ["BOUNDARY-042"]],
      ["adapter-port-declaration", ["API-006"]],
      ["composition-port-bindings", ["BOUNDARY-063"]],
    ]);
  });

  it("keeps legacy layouts flat and projects both directional roots together", () => {
    const flat = reference({ extensions: { "ports-and-adapters": true } });
    const flatPlan = getArchitectureSeedPlan(flat, { selection: { starters: true, examples: [], excluded: [] } });
    expect(flat.decisionRecord.find(({ id }) => id === "ports-and-adapters-layout")).toMatchObject({ value: "flat", active: true });
    expect(flatPlan.entries.some(({ path }) => path === "src/features/orders/application/ports/operations-port.ts")).toBe(true);
    expect(flatPlan.entries.some(({ path }) => path === "src/features/orders/application/ports/out/.gitkeep")).toBe(false);

    const architecture = { extensions: { "ports-and-adapters": true, "backend-integration": true, "server-cache": true },
      features: { orders: { decisions: { "ports-and-adapters-layout": "directional" } } } };
    const directional = reference(architecture);
    const plan = getArchitectureSeedPlan(directional, { selection: { starters: true, examples: [], excluded: [] } });
    for (const [nodeId, path] of [
      ["feature.ports-dir", "src/features/orders/application/ports"],
      ["feature.adapters-dir", "src/features/orders/infrastructure/adapters"],
      ["feature.ports-in-dir", "src/features/orders/application/ports/in"],
      ["feature.ports-out-dir", "src/features/orders/application/ports/out"],
      ["feature.adapters-in-dir", "src/features/orders/infrastructure/adapters/in"],
      ["feature.adapters-out-dir", "src/features/orders/infrastructure/adapters/out"],
    ]) {
      expect(plan.entries.find((entry) => entry.nodeId === nodeId && entry.kind === "directory")?.path).toBe(path);
    }
    expect(plan.entries.some(({ path }) => path === "src/features/orders/application/ports/out/operations-port.ts")).toBe(true);
    expect(plan.entries.some(({ path }) => path === "src/features/orders/application/ports/operations-port.ts")).toBe(false);

    expect(resolveInjectedOperationExamplePaths(directional).paths).toMatchObject({
      contract: "src/features/orders/application/ports/out/_injected-operation-port.types.example.ts",
      adapter: "src/features/orders/infrastructure/adapters/out/_in-memory-operation-adapter.example.ts",
      httpAdapter: "src/features/orders/infrastructure/adapters/out/_http-operation-adapter.example.ts",
    });
    expect(resolveQueryExamplePaths(directional).paths).toMatchObject({
      port: "src/features/orders/application/ports/out/_orders-port.types.example.ts",
      adapter: "src/features/orders/infrastructure/adapters/out/_orders-api-adapter.example.ts",
    });
    const examplePlan = getArchitectureSeedPlan(directional, { selection: { starters: true,
      examples: [{ id: "injected-operation", owner: "orders" }], excluded: [] } });
    expect(examplePlan.entries.map(({ path }) => path)).toContain("src/features/orders/application/ports/out/_injected-operation-port.types.example.ts");
    expect(examplePlan.entries.map(({ path }) => path)).toContain("src/features/orders/infrastructure/adapters/out/_http-operation-adapter.example.ts");
    expect(examplePlan.entries.map(({ path }) => path)).not.toContain("src/features/orders/application/ports/_injected-operation-port.types.example.ts");
    expect(examplePlan.entries.map(({ path }) => path)).not.toContain("src/features/orders/infrastructure/adapters/_http-operation-adapter.example.ts");
    const inventory = getArchitectureSeedPlan(directional, { selection: { starters: true,
      examples: [{ id: "inventory-reservation", owner: "orders" }], excluded: [] } });
    const portPath = "src/features/orders/application/ports/out/_stock-reservation-port.types.example.ts";
    expect(inventory.entries.map(({ path }) => path)).toContain(portPath);
    const adapter = inventory.entries.find(({ nodeId }) => nodeId === "feature.example.inventory-reservation.adapter");
    expect(adapter?.path).toBe("src/features/orders/infrastructure/adapters/out/_memory-stock-reservation-adapter.example.ts");
    expect(adapter?.content).toContain("@/features/orders/application/ports/out/_stock-reservation-port.types.example.js");
  });

  it("projects legacy authored client configurations as flat when enabled and null when inactive", () => {
    const authored = authorRepositoryConfiguration(explicitFixtureConfig());
    const client = authored.applications.client.architecture as AuthoredClient;
    delete client.decisions["ports-and-adapters-layout"];
    delete client.features.orders.decisions["ports-and-adapters-layout"];

    client.extensions["ports-and-adapters"] = true;
    client.features.orders.extensions["ports-and-adapters"] = true;
    expect(validateAuthoredArchitecture(authored)).toEqual([]);
    let projected = projectRepositoryArchitecture(authored).applications.client.architecture as Client;
    expect(projected.decisions["ports-and-adapters-layout"]).toBe("flat");
    expect(projected.features.orders.decisions["ports-and-adapters-layout"]).toBe("flat");

    client.decisions["ports-and-adapters-layout"] = "directional";
    delete client.features.orders.decisions["ports-and-adapters-layout"];
    projected = projectRepositoryArchitecture(authored).applications.client.architecture as Client;
    expect(projected.features.orders.decisions["ports-and-adapters-layout"]).toBe("directional");
    expect((authorRepositoryConfiguration(authored).applications.client.architecture as AuthoredClient).features.orders.decisions["ports-and-adapters-layout"])
      .toBe("directional");

    client.extensions["ports-and-adapters"] = false;
    client.features.orders.extensions["ports-and-adapters"] = false;
    delete client.decisions["ports-and-adapters-layout"];
    delete client.features.orders.decisions["ports-and-adapters-layout"];
    projected = projectRepositoryArchitecture(authored).applications.client.architecture as Client;
    expect(projected.decisions["ports-and-adapters-layout"]).toBeNull();
    expect(projected.features.orders.decisions["ports-and-adapters-layout"]).toBeNull();

    const exported = authorRepositoryConfiguration(authored);
    expect((exported.applications.client.architecture as AuthoredClient).decisions["ports-and-adapters-layout"]).toBeNull();
    expect((exported.applications.client.architecture as AuthoredClient).features.orders.decisions["ports-and-adapters-layout"]).toBeNull();
    expect(() => reference({ features: { orders: { extensions: { "ports-and-adapters": true },
      decisions: { "ports-and-adapters-layout": null } } } })).toThrow(/cannot be null while the decision is active/);
  });

  it("rejects the replaced explicit-ports key with a direct configuration update instruction", () => {
    const architecture = materializeArchitecture({}, { featureNames: ["orders"] })!;
    Object.assign(architecture.extensions, { "explicit-ports": false });
    const issues = validateExplicitArchitecture(architecture);
    expect(issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "architecture.extensions.explicit-ports", hint: expect.stringContaining("architecture.extensions.ports-and-adapters") }),
    ]));
    const config = explicitFixtureConfig();
    config.applications.client.architecture = architecture;
    expect(() => resolveRepositoryConfig(config, "/monoatlas-ports-test")).toThrow(".monoatlas/config.yaml: incomplete or invalid explicit configuration:");
    expect(() => reference({ extensions: { "explicit-ports": true } })).toThrow(/replace it with ports-and-adapters/i);
    expect(() => reference({ features: { orders: { extensions: { "explicit-ports": true } } } }))
      .toThrow(/replace it with ports-and-adapters/i);
  });

  it.each([undefined, null, "true", 1])("rejects missing or non-boolean persisted capability %s", (value) => {
    const architecture = materializeArchitecture({}, { featureNames: ["orders"] })!;
    if (value === undefined) {
      Reflect.deleteProperty(architecture.extensions, "ports-and-adapters");
      Reflect.deleteProperty(architecture.features.orders.extensions, "ports-and-adapters");
    } else {
      Object.assign(architecture.extensions, { "ports-and-adapters": value });
      Object.assign(architecture.features.orders.extensions, { "ports-and-adapters": value });
    }
    expect(validateExplicitArchitecture(architecture).map(({ field }) => field)).toEqual(expect.arrayContaining([
      "architecture.extensions.ports-and-adapters", "architecture.features.orders.extensions.ports-and-adapters",
    ]));
    const config = explicitFixtureConfig();
    config.applications.client.architecture = architecture;
    expect(() => resolveRepositoryConfig(config, "/monoatlas-ports-test")).toThrow(".monoatlas/config.yaml: incomplete or invalid explicit configuration:");
  });

  it.each([false, true])("does not require an adapter, port file or composition for a pure feature (%s)", (enabled) => {
    const model = reference({ extensions: { "ports-and-adapters": enabled } });
    const required = model.nodes.filter(({ required }) => required);
    expect(required.some(({ path }) => /\/(ports|infrastructure|composition)(\/|$)/.test(path))).toBe(false);
    const plan = getArchitectureSeedPlan(model, { selection: { starters: false, examples: [], excluded: [] } });
    expect(plan.entries.filter(({ kind, path }) => kind === "file" && /\/(ports|infrastructure|composition)(\/|$)/.test(path))
      .every(({ path, contentKind, required }) => path.endsWith("/.gitkeep") && contentKind === "structural" && !required)).toBe(true);
    expect(model.nodes.find(({ nodeId }) => nodeId === "feature.application")!.rules).toEqual(expect.arrayContaining([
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
      }, decisions: { "use-case-organization": "read-write", "ui-model": "directory" } })!;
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
    expect(() => resolveRepositoryConfig(config, "/monoatlas-ports-test")).toThrow(/must explicitly declare its complete feature-layered architecture/);
  });
});
