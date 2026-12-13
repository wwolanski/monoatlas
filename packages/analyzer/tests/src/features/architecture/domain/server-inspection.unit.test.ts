import { describe, expect, it } from "vitest";

import { serverConfig, serverHttp } from "#tests/support/mutable-server-config.js";
import { getRepositoryDesignCoverage, getRoleGuide, getRepositoryModelReference, inspectRepositoryModelPath } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

import type { ServerArchitectureOptions } from "@monoatlas/analyzer/architecture";



describe("server repository inspection", () => {
  it("explains the selected server location without changing its rule boundary", () => {
    const config = repositoryModelConfig({ apps: [], packages: [], unmanaged: [],
      servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }] });
    const architecture = serverConfig({ units: ["orders"] });
    architecture.layers.application = "actions";
    architecture.fastify = serverHttp(architecture);
    config.applications.api.architecture = architecture;
    for (const [file, guideRole, role] of [
      ["src/modules", "server-modules", null],
      ["src/modules/orders", "server-module", null],
      ["src/modules/orders/actions/ports", "server-port", "application"],
      ["src/modules/orders/infrastructure/adapters", "server-adapter", "infrastructure"],
      ["src/modules/orders/presentation", "presentation", "presentation"],
      ["src/modules/orders/register-http.ts", "http-registration", "http-registration"],
      [architecture.fastify.entry.file, "server-fastify", "app-assembly"],
      ["tests", "tests", null],
    ]) {
      const entry = inspectRepositoryModelPath(config, "services/api/" + file);
      expect(entry).toMatchObject({ guideRole, role });
      expect(getRoleGuide(entry.guideRole!).label).not.toBe("Other");
    }
  });

  it("keeps BOUNDARY-063 available per opted-in unit without activating it when no entries are configured", () => {
    const config = repositoryModelConfig({ apps: [], packages: [], unmanaged: [],
      servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders", "billing"] }] });
    config.applications.api.architecture = serverConfig({ units: ["orders", "billing"] });

    const app = getRepositoryModelReference(config).applications[0];
    const bindings = app.ruleApplications.filter(({ ruleId }) => ruleId === "BOUNDARY-063");
    expect(bindings).toHaveLength(2);
    expect(bindings.map(binding => {
      const { repositoryScope } = binding;
      if (repositoryScope.kind !== "business-unit" || !("paths" in binding)) throw new Error("Missing binding scope");
      return [repositoryScope.unitId, binding.paths] as const;
    }).sort(([left], [right]) => left.localeCompare(right))).toEqual([
      ["billing", ["services/api/src/modules/billing/composition"]],
      ["orders", ["services/api/src/modules/orders/composition"]],
    ]);
    expect(bindings.map(({ controls }) => controls.options?.entries ?? [])).toEqual([[], []]);

    const inspection = inspectRepositoryModelPath(config, "services/api/src/modules/orders/composition/orders.ts");
    expect(getRepositoryDesignCoverage(config, inspection).rules.find(({ ruleId }) => ruleId === "BOUNDARY-063")).toMatchObject({
      ruleId: "BOUNDARY-063", status: "not-run", configuration: { enabled: true },
    });
  });

  it("distinguishes the HTTP registration file from the configured public business entry", () => {
    const config = repositoryModelConfig({ apps: [], packages: [], unmanaged: [],
      servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }] });
    const architecture = serverConfig({ units: ["orders"], entries: { public: "business.ts" } });
    architecture.fastify = { ...serverHttp(architecture), modules: { orders: "src/modules/orders/register-http.ts" } };
    config.applications.api.architecture = architecture;
    const unit = "services/api/src/modules/orders";

    for (const [file, role, rule] of [["business.ts", "public", "API-001"], ["register-http.ts", "http-registration", "BOUNDARY-058"]]) {
      const path = `${unit}/${file}`;
      expect(inspectRepositoryModelPath(config, path)).toMatchObject({
        unitId: "orders", role, boundaryPath: path, node: { path, role, kind: "file", rules: expect.arrayContaining([rule]) },
        analysis: { status: "not-run" },
      });
    }
    expect(inspectRepositoryModelPath(config, `${unit}/business.ts`).node!.rules).toContain("BOUNDARY-057");
    expect(inspectRepositoryModelPath(config, `${unit}/register-http.ts`).node!.rules).not.toContain("BOUNDARY-057");
  });

  it("exposes explicit server roles, requirements, controls, and module-scoped port activation", () => {
    const config = repositoryModelConfig({ apps: [], packages: [], unmanaged: [],
      servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }] });
    config.applications.api.architecture = serverConfig({ units: ["orders"] });
    config.applications.api.rules["BOUNDARY-037"] = {
      enabled: false, severity: "warning", exceptions: ["services/api/src/modules/orders/domain/legacy.ts"], options: {},
    };
    config.applications.api.rules["BOUNDARY-039"] = {
      enabled: true, severity: "error", exceptions: [], options: {},
    };
    config.applications.api.rules["BOUNDARY-063"] = {
      enabled: true, severity: "error", exceptions: [], options: {
        entries: [{ file: "services/api/src/modules/orders/composition/orders.ts", export: "createOrders" }],
      },
    };

    const app = getRepositoryModelReference(config).applications[0];
    expect(app).toMatchObject({ references: [], policy: null, server: {
      profile: "module-layered", version: 1,
      roles: { domain: "domain", application: "application", presentation: "presentation" },
    } });
    expect(app.server!.activations).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "BOUNDARY-037", activation: "domain" }),
      expect.objectContaining({ ruleId: "BOUNDARY-039", activation: "ports-and-adapters" }),
      expect.objectContaining({ ruleId: "BOUNDARY-063", activation: "ports-and-adapters" }),
    ]));
    expect(app.ruleApplications.find(({ ruleId }) => ruleId === "BOUNDARY-037")).toMatchObject({
      parameters: { activation: "domain" },
      controls: { enabled: false, severity: "warning", exceptions: ["services/api/src/modules/orders/domain/legacy.ts"] },
    });
    expect(app.ruleApplications.find(({ ruleId }) => ruleId === "BOUNDARY-039")).toMatchObject({
      parameters: { contract: "ports-and-adapters" }, controls: { enabled: true, severity: "error" },
    });
    expect(app.ruleApplications.find(({ ruleId }) => ruleId === "BOUNDARY-063")).toMatchObject({
      activation: "ports-and-adapters",
      paths: ["services/api/src/modules/orders/composition"],
      controls: { enabled: true, severity: "error", options: { entries: [
        { file: "services/api/src/modules/orders/composition/orders.ts", export: "createOrders" },
      ] } },
    });

    const inspection = inspectRepositoryModelPath(config, "services/api/src/modules/orders/application/place-order.ts");
    expect(inspection).toMatchObject({ status: "declared", role: "application", unitId: "orders",
      node: { role: "application", module: "application" },
      context: { rules: expect.arrayContaining(["BOUNDARY-036", "BOUNDARY-038"]) },
      analysis: { status: "not-run" }, coverage: null });
    expect(inspection.options).toMatchObject({
      apiVersion: "monoatlas.server-architecture-options/v1",
      options: {
        scope: { kind: "business-unit", applicationId: "api", unitId: "orders" },
      choices: expect.arrayContaining([
        expect.objectContaining({ id: "ports-and-adapters", current: true, source: "architecture" }),
        expect.objectContaining({ id: "ports-and-adapters-layout", current: "flat", source: "architecture" }),
      ]),
      },
      context: { role: "application", module: "application" },
    });
    expect((inspection.options as ServerArchitectureOptions).options.choices[0].options).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: false, source: "architecture", ruleApplications: expect.any(Array) }),
      expect.objectContaining({ value: true, source: "architecture", ruleApplications: expect.any(Array) }),
    ]));
    expect((inspection.options as ServerArchitectureOptions).controls).toEqual(inspection.ruleApplications);
    expect(inspection.ownerChoices!.apiVersion).toBe("monoatlas.owner-architecture-choices/v1");
    expect(inspection.ownerChoices!.choices.find(({ id }) => id === "ports-and-adapters")).toMatchObject({
      kind: "extension", value: true,
      owner: { kind: "business-unit", applicationId: "api", unitId: "orders" },
      path: "applications.api.architecture.modules.orders.extensions.ports-and-adapters",
    });
    expect(inspection.server!.requirements).toEqual(app.ruleApplications);
    expect(inspection.server!.effects).toEqual(expect.arrayContaining([
      expect.objectContaining({
        ruleId: "BOUNDARY-036",
        module: "server-architecture",
        owner: expect.objectContaining({ kind: "business-unit", applicationId: "api", unitId: "orders" }),
        scope: { kind: "business-unit", applicationId: "api", unitId: "orders" },
        affects: ["application"],
        paths: ["services/api/src/modules/orders/application"],
        checks: [{ rule: "BOUNDARY-036" }],
        execution: { status: "not-run" },
      }),
    ]));
  });

  it("separates local rule activation, owner overrides, matched path exceptions and execution", () => {
    const config = repositoryModelConfig({ apps: [], packages: [], unmanaged: [],
      servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }] });
    const domain = "services/api/src/modules/orders/domain";
    config.tooling.rules["BOUNDARY-037"] = false;
    config.applications.api.rules["BOUNDARY-037"] = { enabled: true, severity: "warning", exceptions: [domain + "/legacy/**"], options: {} };
    config.applications.api.rules["BOUNDARY-001"] = false;

    const inspect = (path: string) => getRepositoryDesignCoverage(config, inspectRepositoryModelPath(config, path));
    const local = inspect(domain + "/order.ts");
    expect(local.analysis.status).toBe("not-run");
    expect(local.rules.find(({ ruleId }) => ruleId === "BOUNDARY-037")).toMatchObject({
      status: "not-run", configuration: { enabled: true, excepted: false, severity: "warning" },
    });
    expect(local.rules.find(({ ruleId }) => ruleId === "BOUNDARY-001")!.status).toBe("disabled");
    expect(inspect(domain + "/legacy/order.ts").rules.find(({ ruleId }) => ruleId === "BOUNDARY-037")!.status).toBe("excepted");
    expect(inspect("services/api/src/modules/orders/presentation").rules.map(({ ruleId }) => ruleId)).not.toContain("BOUNDARY-037");
  });

  it("omits only the port-boundary requirements when a module opts out", () => {
    const config = repositoryModelConfig({ apps: [], packages: [], unmanaged: [],
      servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }] });
    config.applications.api.architecture = serverConfig({ units: ["orders"], portsAndAdapters: false });
    const app = getRepositoryModelReference(config).applications[0];
    expect(app.ruleApplications.map(({ ruleId }) => ruleId)).not.toEqual(expect.arrayContaining([
      "BOUNDARY-039", "BOUNDARY-040", "BOUNDARY-041", "BOUNDARY-042", "BOUNDARY-063", "API-006",
    ]));
    expect(app.ruleApplications.map(({ ruleId }) => ruleId)).toContain("BOUNDARY-037");
    const inspection = inspectRepositoryModelPath(config, "services/api/src/modules/orders/domain/entity.ts");
    expect((inspection.options as ServerArchitectureOptions).options.choices[0].current).toBe(false);
    expect((inspection.options as ServerArchitectureOptions).options.choices[0].options.find(({ value }) => value)!.ruleApplications.map(({ ruleId }) => ruleId))
      .toEqual(expect.arrayContaining(["BOUNDARY-039", "BOUNDARY-040", "API-006"]));
  });
});
