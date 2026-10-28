import { describe, expect, it } from "vitest";
import {
  createReferenceArchitecture,
  getArchitectureSeedPlan,
  materializeArchitecture,
  materializeRepositoryConfig,
  resolveArchitecturePath,
  validateExplicitArchitecture,
} from "@repoatlas/analyzer/architecture";
import { resolveRepositoryConfig } from "@repoatlas/analyzer/config";

const reference = (architecture = {}, featureName = "orders") => createReferenceArchitecture({ architecture, featureName });
const ports = (model) => model.nodes.find(({ nodeId }) => nodeId === "feature.ports-dir");

describe("explicit ports capability", () => {
  it("materializes an explicit lightweight default and lets a feature override the template", () => {
    const defaults = materializeArchitecture({}, { featureNames: ["orders"] });
    expect(defaults.extensions["explicit-ports"]).toBe(false);
    expect(defaults.features.orders.extensions["explicit-ports"]).toBe(false);
    expect(ports(reference(defaults))).toBeUndefined();
    const architecture = materializeArchitecture({
      extensions: { "explicit-ports": true },
      features: { orders: {}, preview: { extensions: { "explicit-ports": false } } },
    });
    expect(ports(reference(architecture))).toMatchObject({ module: "explicit-ports", role: "application", presence: "optional" });
    expect(ports(reference(architecture, "preview"))).toBeUndefined();
    expect(architecture.features.orders.extensions["explicit-ports"]).toBe(true);
    expect(architecture.features.preview.extensions["explicit-ports"]).toBe(false);
  });

  it.each([undefined, null, "true", 1])("rejects missing or non-boolean persisted capability %s", (value) => {
    const architecture = materializeArchitecture({}, { featureNames: ["orders"] });
    if (value === undefined) {
      delete architecture.extensions["explicit-ports"];
      delete architecture.features.orders.extensions["explicit-ports"];
    } else {
      architecture.extensions["explicit-ports"] = value;
      architecture.features.orders.extensions["explicit-ports"] = value;
    }
    expect(validateExplicitArchitecture(architecture).map(({ field }) => field)).toEqual(expect.arrayContaining([
      "architecture.extensions.explicit-ports", "architecture.features.orders.extensions.explicit-ports",
    ]));
    const config = materializeRepositoryConfig();
    config.architecture = architecture;
    expect(() => resolveRepositoryConfig(config, "/repoatlas-ports-test")).toThrow(/explicit-ports/);
  });

  it.each([false, true])("does not require an adapter, port file or composition for a pure feature (%s)", (enabled) => {
    const model = reference({ extensions: { "explicit-ports": enabled } });
    const required = model.nodes.filter(({ required }) => required);
    expect(required.some(({ path }) => /\/(ports|infrastructure|composition)(\/|$)/.test(path))).toBe(false);
    const plan = getArchitectureSeedPlan(model, { selection: { starters: false, examples: [], excluded: [] } });
    expect(plan.entries.some(({ path }) => /\/(ports|infrastructure|composition)(\/|$)/.test(path))).toBe(false);
    expect(model.nodes.find(({ nodeId }) => nodeId === "feature.application").rules).toEqual(expect.arrayContaining([
      "BOUNDARY-004", "BOUNDARY-005", "BOUNDARY-013", "BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-038",
    ]));
  });

  it("keeps capability scope and contracts independent from integration and organization choices", () => {
    for (const enabled of [false, true]) {
      const architecture = materializeArchitecture({ extensions: {
        "explicit-ports": enabled, "backend-integration": true, "server-cache": true,
        "client-state": true, "ui-state": true, "workflow-state": true,
      }, decisions: { "use-case-organization": "read-write", "ui-model": "directory" } });
      const model = reference(architecture);
      expect(Boolean(ports(model))).toBe(enabled);
      expect(model.extensionRecord.filter(({ id }) => ["server-cache", "workflow-state", "client-state"].includes(id)))
        .toEqual(expect.arrayContaining([expect.objectContaining({ id: "server-cache", enabled: true }),
          expect.objectContaining({ id: "workflow-state", enabled: true }), expect.objectContaining({ id: "client-state", enabled: true })]));
    }
    expect(() => reference({ extensions: { "explicit-ports": true, "server-cache": true, "backend-integration": false } }))
      .toThrow(/backend-integration/);
  });

  it("resolves the declared port boundary after root, feature and application renames", () => {
    const model = createReferenceArchitecture({ featureName: "renamed", paths: { source: "client", features: "client/modules" },
      architecture: { extensions: { "explicit-ports": true }, layers: { application: "logic" } } });
    expect(ports(model)).toMatchObject({ nodeId: "feature.ports-dir", owner: "renamed", path: "client/modules/renamed/logic/ports" });
    expect(resolveArchitecturePath(model, "client/modules/renamed/logic/ports/load-order.ts", "file").kind).toBe("within-boundary");
    const off = reference();
    expect(resolveArchitecturePath(off, "src/features/orders/application/ports/load-order.ts", "file").kind).toBe("unrecognized");
  });

  it("leaves architecture explicitly unmanaged when the profile is null", () => {
    const config = materializeRepositoryConfig({ architecture: null });
    expect(resolveRepositoryConfig(config, "/repoatlas-ports-test").architecture).toBeNull();
  });
});
