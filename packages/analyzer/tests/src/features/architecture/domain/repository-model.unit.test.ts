import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";

import { migrateAuthoredRepositoryConfiguration, validateAuthoredArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import {
  type ServerArchitectureOptions,
  type AuthoredClientArchitecture,
  type AuthoredServerArchitecture,
  authoredRepositoryConfigSchema,
  authorRepositoryConfiguration,
  createRepositoryDesign,
  createServerHttp,
  createServerSchedule,
  getRepositoryModelReference,
  inspectRepositoryModelPath,
  inspectRepositoryModelReference,
  previewRepositoryHttpRuntimeOptions,
  readRepositoryDesign,
  readRepositoryConfiguration,
  repositoryModelConfigSchema,
  resolveRepositoryModel,
  resolveRepositoryOwner,
  validateRepositoryModelConfig,
} from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig, type FixtureConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> };
type Api = Mutable<AuthoredServerArchitecture>;
type Client = Mutable<AuthoredClientArchitecture>;
const invalid = (config: unknown, code: string, field: string) => {
  const issues = validateRepositoryModelConfig(config);
  expect(issues).toEqual(expect.arrayContaining([expect.objectContaining({ code, field })]));
  expect(() => resolveRepositoryModel(config)).toThrow("Invalid repository model");
};
const withPackageLintChoices = <T extends FixtureConfig<never, never>>(config: T): T => {
  const result = structuredClone(config);
  for (const pkg of Object.values(result.packages)) pkg.policy.sourceLint ??= pkg.policy.enabled;
  return result;
};

describe("explicit repository ownership model", () => {
  it("round-trips package ports-and-adapters declarations and rejects incomplete opt-ins", () => {
    const config = repositoryModelConfig();
    const policy = config.packages.domain.policy;
    policy.layout = "layered";
    policy.portsAndAdapters = true;
    policy.portsAndAdaptersLayout = "directional";
    expect(validateRepositoryModelConfig(config)).toEqual([]);
    const authored = authorRepositoryConfiguration(config);
    expect(authored.packages.domain.architecture).toMatchObject({
      extensions: { "ports-and-adapters": true },
      decisions: { "ports-and-adapters-layout": "directional" },
    });
    expect(readRepositoryConfiguration(authored)).toEqual(withPackageLintChoices(config));
    expect(new Ajv({ strict: false }).compile(authoredRepositoryConfigSchema)(authored)).toBe(true);

    const missingLayout = structuredClone(authored);
    Reflect.deleteProperty(missingLayout.packages.domain.architecture.decisions, "ports-and-adapters-layout");
    invalid(missingLayout, "required", "packages.domain.architecture.decisions.ports-and-adapters-layout");

    const disabledWithLayout = structuredClone(authored);
    Object.assign(disabledWithLayout.packages.domain.architecture.extensions, { "ports-and-adapters": false });
    invalid(disabledWithLayout, "type", "packages.domain.architecture.decisions.ports-and-adapters-layout");

    const unlayered = structuredClone(authored);
    Object.assign(unlayered.packages.domain.architecture.decisions, { layout: "flat" });
    invalid(unlayered, "const", "packages.domain.architecture.decisions.layout");

    const invalidRuntime = structuredClone(config);
    delete invalidRuntime.packages.domain.policy.portsAndAdaptersLayout;
    expect(validateRepositoryModelConfig(invalidRuntime)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "required", field: "packages.domain.policy.portsAndAdaptersLayout" }),
    ]));
  });

  it("treats a legacy package config without the pair as disabled and preserves it", () => {
    const config = repositoryModelConfig();
    const legacy = authorRepositoryConfiguration(config);
    expect(legacy.packages.domain.architecture.extensions).not.toHaveProperty("ports-and-adapters");
    expect(legacy.packages.domain.architecture.decisions).not.toHaveProperty("ports-and-adapters-layout");
    expect(readRepositoryConfiguration(legacy)).toEqual(withPackageLintChoices(config));
    expect(new Ajv({ strict: false }).compile(authoredRepositoryConfigSchema)(legacy)).toBe(true);
  });

  it("round-trips the same authored owner convention across React, Node and packages", () => {
    const config = repositoryModelConfig();
    const api = config.applications.api.architecture;
    Object.assign(api, { fastify: createServerHttp(api) });
    api.fastify!.options.rateLimit = { max: 4, timeWindowMs: 2000 };
    Object.assign(api, { schedule: createServerSchedule(api) });
    api.modules.orders.storage = "memory";
    config.applications.storefront.transport = { api: "api", mode: "proxy" };
    config.packages.domain.policy.layout = "auto";

    const authored = authorRepositoryConfiguration(config);
    expect(authored.architectureVersion).toBe(3);
    expect(authored.applications.storefront).not.toHaveProperty("units");
    expect(authored.applications.api).not.toHaveProperty("units");
    expect(authored.applications.storefront.architecture).toMatchObject({
      decisions: { transport: { api: "api", mode: "proxy" } },
      features: { orders: { extensions: { "ports-and-adapters": false } } },
    });
    expect((authored.applications.api.architecture as Api).directories.modules).toBe("src/modules");
    expect(authored.applications.api.architecture).toMatchObject({ modules: { orders: {
      extensions: { "ports-and-adapters": true }, decisions: { storage: "memory" },
    } }, extensions: { schedule: { jobs: [] }, http: { engine: "fastify", decisions: { "rate-limit": { max: 4, timeWindowMs: 2000 } } } } });
    expect(authored.packages.domain.architecture).toMatchObject({ extensions: { "package-policy": true }, decisions: { layout: "auto", contract: null } });
    expect(readRepositoryConfiguration(authored)).toEqual(withPackageLintChoices(config));
    expect(resolveRepositoryModel(authored)).toEqual(resolveRepositoryModel(config));
    expect(new Ajv({ strict: false }).compile(authoredRepositoryConfigSchema)(authored)).toBe(true);
    expect(createRepositoryDesign(config)).toMatchObject({ apiVersion: "monoatlas.repository-design/v2", config: authored });
  });

  it.each([2, 3])("discards retired package overrides when reading authored v%i", (version) => {
    const current = authorRepositoryConfiguration(repositoryModelConfig());
    const legacy = { ...structuredClone(current), architectureVersion: version };
    const owner = legacy.packages.domain.architecture;
    Object.assign(owner.extensions, { "type-locality": false });
    Object.assign(owner.decisions, { "public-products": [{ path: "src/infra/adapter.ts", symbol: "adapter" }] });
    const parsed = readRepositoryConfiguration(legacy);
    expect(parsed.packages.domain.policy).not.toHaveProperty("typeLocality");
    expect(parsed.packages.domain.policy).not.toHaveProperty("publicProducts");
    expect(parsed.tooling.typeLocality).toEqual(current.tooling.typeLocality);
    expect(authorRepositoryConfiguration(parsed)).toEqual(current);
    expect(migrateAuthoredRepositoryConfiguration(legacy)).toEqual(current);
    expect(owner.extensions).toHaveProperty("type-locality", false);
  });

  it("migrates authored v2 declarations to complete v3 choices without enabling lint on disabled packages", () => {
    const config = repositoryModelConfig();
    config.packages.domain.policy.enabled = false;
    const current = authorRepositoryConfiguration(config);
    const legacy = { ...structuredClone(current), architectureVersion: 2 };
    const packageArchitecture = legacy.packages.domain.architecture;
    Reflect.deleteProperty(packageArchitecture.extensions, "source-lint");
    Reflect.deleteProperty(packageArchitecture.decisions, "facade");
    Object.assign(packageArchitecture.extensions, { "type-locality": false });
    Reflect.deleteProperty(packageArchitecture.decisions, "portable");
    for (const application of Object.values(legacy.applications)) {
      if (!("modules" in application.architecture)) continue;
      for (const module of Object.values(application.architecture.modules)) Reflect.deleteProperty(module.decisions, "portable");
    }

    expect(validateAuthoredArchitecture(legacy)).toEqual([]);
    expect(validateRepositoryModelConfig(legacy)).toEqual([]);
    const migrated = migrateAuthoredRepositoryConfiguration(legacy);
    expect(migrated.architectureVersion).toBe(3);
    expect(migrated.packages.domain.architecture.extensions["source-lint"]).toBe(false);
    expect(migrated.packages.domain.architecture.decisions).toMatchObject({ facade: null, portable: null });
    expect(migrated.packages.domain.architecture.decisions).not.toHaveProperty("shared-layers");
    expect(readRepositoryConfiguration(legacy)).toMatchObject({ packages: { domain: { policy: { enabled: false, sourceLint: false } } } });

    const enabledLegacy = authorRepositoryConfiguration(repositoryModelConfig());
    const enabledV2 = { ...structuredClone(enabledLegacy), architectureVersion: 2 };
    Reflect.deleteProperty(enabledV2.packages.domain.architecture.extensions, "source-lint");
    Reflect.deleteProperty(enabledV2.packages.domain.architecture.decisions, "facade");
    Reflect.deleteProperty(enabledV2.packages.domain.architecture.decisions, "portable");
    const enabledMigration = migrateAuthoredRepositoryConfiguration(enabledV2);
    expect(enabledMigration.packages.domain.architecture.extensions["source-lint"]).toBe(true);

    const independent = structuredClone(enabledMigration) as Mutable<typeof enabledMigration>;
    independent.packages.domain.architecture.extensions["source-lint"] = false;
    independent.packages.domain.architecture.extensions["package-policy"] = false;
    expect(readRepositoryConfiguration(independent)).toMatchObject({ packages: { domain: { policy: {
      enabled: false, sourceLint: false,
    } } } });
    independent.packages.domain.architecture.extensions["package-policy"] = true;
    expect(readRepositoryConfiguration(independent)).toMatchObject({ packages: { domain: { policy: {
      enabled: true, sourceLint: false,
    } } } });
  });

  it("keeps design fingerprints stable when feature and module maps are serialized in a different key order", () => {
    const config = repositoryModelConfig({
      apps: [{ id: "client", workspaceId: "client", root: "client", units: ["returns", "billing"] }],
      servers: [{ id: "api", workspaceId: "api", root: "api", units: ["orders", "billing"] }],
      packages: [], unmanaged: [],
    });
    const design = createRepositoryDesign(config);
    const client = design.config.applications.client.architecture as Client;
    const api = design.config.applications.api.architecture as Api;
    client.features = Object.fromEntries(Object.entries(client.features).reverse());
    api.modules = Object.fromEntries(Object.entries(api.modules).reverse());
    const projected = readRepositoryDesign(JSON.parse(JSON.stringify(design)));
    expect(projected.applications.client.units).toEqual(["billing", "returns"]);
    expect(projected.applications.api.units).toEqual(["billing", "orders"]);
  });

  it("projects canonical owner choice IDs and source paths across colliding application and package identities", () => {
    const config = repositoryModelConfig({ apps: [],
      servers: [{ id: "api", workspaceId: "api-server", root: "services/api", units: ["orders"] }],
      packages: [{ id: "api", workspaceId: "api-package", root: "packages/api", name: "@example/api", capabilities: ["node"] }],
      unmanaged: [] });
    const architecture = config.applications.api.architecture;
    Object.assign(architecture, { fastify: createServerHttp(architecture) });
    architecture.fastify!.options.rateLimit = { max: 4, timeWindowMs: 2000 };
    const authored = authorRepositoryConfiguration(config);
    const reference = getRepositoryModelReference(authored);
    const server = reference.applications.find(({ id }) => id === "api");
    const pkg = reference.packages.find(({ id }) => id === "api");
    expect(server!.ownerChoices).toMatchObject({ apiVersion: "monoatlas.owner-architecture-choices/v1",
      owner: { kind: "application", applicationId: "api", workspaceId: "api-server" } });
    expect(server!.ownerChoices.choices).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "extension", id: "http", value: expect.objectContaining({ engine: "fastify" }),
        path: "applications.api.architecture.extensions.http", source: { kind: "repository-configuration",
          path: "applications.api.architecture.extensions.http", declared: true } }),
      expect.objectContaining({ kind: "decision", id: "rate-limit", value: { max: 4, timeWindowMs: 2000 },
        path: "applications.api.architecture.extensions.http.decisions.rate-limit" }),
      expect.objectContaining({ kind: "extension", id: "ports-and-adapters",
        owner: { kind: "business-unit", applicationId: "api", unitId: "orders", workspaceId: "api-server" } }),
    ]));
    expect(pkg!.ownerChoices).toMatchObject({ owner: { kind: "package", packageId: "api", workspaceId: "api-package" } });
    expect(pkg!.ownerChoices.choices).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "extension", id: "package-policy", value: true }),
      expect.objectContaining({ kind: "decision", id: "layout" }),
      expect.objectContaining({ kind: "extension", id: "ports-and-adapters", value: false,
        path: "packages.api.architecture.extensions.ports-and-adapters",
        source: { kind: "repository-configuration", path: "packages.api.architecture.extensions.ports-and-adapters", declared: false } }),
      expect.objectContaining({ kind: "decision", id: "ports-and-adapters-layout", value: null,
        path: "packages.api.architecture.decisions.ports-and-adapters-layout",
        source: { kind: "repository-configuration", path: "packages.api.architecture.decisions.ports-and-adapters-layout", declared: false } }),
      expect.objectContaining({ kind: "decision", id: "contract", value: null,
        path: "packages.api.architecture.decisions.contract", source: expect.objectContaining({ declared: true }) }),
    ]));

    const inspection = inspectRepositoryModelPath(authored, "services/api/src/modules/orders/application/service.ts");
    expect(inspection.options!.decisions[0].id).toBe("ports-and-adapters");
    expect(inspection.ownerChoices!.choices.find(({ id }) => id === "ports-and-adapters")).toMatchObject({
      path: "applications.api.architecture.modules.orders.extensions.ports-and-adapters",
      source: { path: "applications.api.architecture.modules.orders.extensions.ports-and-adapters", declared: true },
    });
    const applicationInspection = inspectRepositoryModelPath(authored, "services/api/src");
    const httpRuntime = (applicationInspection.options as ServerArchitectureOptions).options.httpRuntime!;
    expect(httpRuntime.definition.options["rate-limit"]).toMatchObject({
      id: "rate-limit", path: "applications.<id>.architecture.extensions.http.decisions.rate-limit",
    });
    expect(httpRuntime.definition.options["openapi-publication"].requires).toEqual(["openapi-export"]);
    expect(httpRuntime.current!["rate-limit"]).toEqual({ max: 4, timeWindowMs: 2000 });

    const proposed = { ...httpRuntime.current };
    proposed["rate-limit"] = { max: 8, timeWindowMs: 4000 };
    const preview = previewRepositoryHttpRuntimeOptions(authored, "api", proposed);
    expect(preview).toMatchObject({ apiVersion: "monoatlas.owner-http-runtime-preview/v1",
      changes: [expect.objectContaining({ id: "rate-limit",
        path: "applications.api.architecture.extensions.http.decisions.rate-limit" })] });

    const legacy = getRepositoryModelReference(config).applications[0].ownerChoices.choices.find(({ id }) => id === "rate-limit");
    expect(legacy).toMatchObject({ path: "applications.api.architecture.extensions.http.decisions.rate-limit",
      source: { path: "applications.api.architecture.fastify.options.rateLimit", declared: true } });
  });

  it("reports malformed choices and misplaced profile aliases at their authored paths", () => {
    const config = repositoryModelConfig();
    const api = config.applications.api.architecture;
    Object.assign(api, { fastify: createServerHttp(api) });
    const authored = authorRepositoryConfiguration(config);
    (authored.applications.api.architecture as Api).extensions.http!.decisions["rate-limit"] = { max: 0, timeWindowMs: 5 };
    invalid(authored, "minimum", "applications.api.architecture.extensions.http.decisions.rate-limit.max");
    (authored.applications.api.architecture as Api).extensions.http!.decisions["rate-limit"] = null;
    Object.assign(authored.applications.api.architecture, { units: {} });
    invalid(authored, "additionalProperties", "applications.api.architecture.units");
    Reflect.deleteProperty(authored.applications.api.architecture, "units");
    Object.assign(authored.applications.storefront, { units: ["orders"] });
    invalid(authored, "additionalProperties", "applications.storefront.units");
    Reflect.deleteProperty(authored.applications.storefront, "units");
    Object.assign((authored.applications.api.architecture as Api).directories, { units: "src/modules" });
    invalid(authored, "additionalProperties", "applications.api.architecture.directories.units");
    Reflect.deleteProperty((authored.applications.api.architecture as Api).directories, "units");
    (authored.applications.api.architecture as Api).extensions.http!.decisions.cors = {
      origin: { value: "https://example.test:443" }, credentials: false, rejectInvalidOrigin: false,
    };
    invalid(authored, "invalid-http-option", "applications.api.architecture.extensions.http.decisions.cors.origin.value");
  });

  it("keeps OpenAPI input separate from observed route projections when saving authored architecture", () => {
    const config = repositoryModelConfig();
    const api = config.applications.api.architecture;
    Object.assign(api, { fastify: createServerHttp(api) });
    const local = { method: "GET" as const, url: "/health", file: "src/app/plugins/health.ts", kind: "technical" as const, body: false, query: false, success: [], errors: [] };
    const imported = { method: "GET" as const, url: "/orders", file: "src/modules/orders/presentation/http/routes.ts", kind: "business" as const };
    api.fastify!.routes = [local, { ...local, ...imported }];
    api.fastify!.openapi = { file: "openapi.json", prefix: "", operations: [imported] };
    Object.assign(api.fastify!, { openapiEvidence: { file: "openapi.json", fingerprint: "sha256:test", limitations: [], importedRoutes: [imported] } });

    const { http } = (authorRepositoryConfiguration(config).applications.api.architecture as Api).extensions;
    expect(http!.decisions["openapi-import"]).toEqual(api.fastify!.openapi);
    expect(http!.routes).toEqual([local]);
    expect(http).not.toHaveProperty("openapiEvidence");
  });

  it("does not expose the reference catalog's illustrative feature for an empty client", () => {
    const config = repositoryModelConfig({ apps: [{ id: "empty", workspaceId: "empty", root: "apps/empty", units: [] }], servers: [], packages: [], unmanaged: [] });
    const reference = getRepositoryModelReference(config);
    expect(JSON.stringify(reference).includes("features/example")).toBe(false);
    expect(reference.applications[0].units).toEqual([]);
    expect(reference.applications[0].policy!.effects.every(({ owner }) => owner === "repository")).toBe(true);
  });
  it("projects clients, explicit server architectures, packages, and repeated unit IDs without collisions", () => {
    const config = repositoryModelConfig();
    const reference = getRepositoryModelReference(config);
    const storefront = reference.applications.find(({ id }) => id === "storefront");
    const admin = reference.applications.find(({ id }) => id === "admin");
    const api = reference.applications.find(({ id }) => id === "api");
    const worker = reference.applications.find(({ id }) => id === "worker");

    expect(storefront!.units[0]).toMatchObject({
      id: "orders", path: "apps/storefront/src/features/orders",
      owner: { kind: "business-unit", applicationId: "storefront", unitId: "orders", workspaceId: "storefront" },
    });
    expect(admin!.units[0]).toMatchObject({
      id: "orders", path: "apps/admin/src/features/orders",
      owner: { kind: "business-unit", applicationId: "admin", unitId: "orders", workspaceId: "admin" },
    });
    expect(storefront!.ruleApplications.length).toBeGreaterThan(0);
    expect(storefront!.ruleApplications.every(({ id, repositoryScope }) =>
      id.startsWith("storefront:") && "applicationId" in repositoryScope && repositoryScope.applicationId === "storefront")).toBe(true);
    expect(admin!.ruleApplications.every(({ id, repositoryScope }) =>
      id.startsWith("admin:") && "applicationId" in repositoryScope && repositoryScope.applicationId === "admin")).toBe(true);
    expect(api).toMatchObject({ support: "architecture", references: [], policy: null,
      server: { profile: "module-layered", roles: { domain: "domain", presentation: "presentation" } } });
    expect(api!.ruleApplications.some(({ ruleId }) => ruleId === "BOUNDARY-037")).toBe(true);
    expect(worker).toMatchObject({ support: "architecture", units: [{ id: "orders", kind: "module",
      owner: { kind: "business-unit", applicationId: "worker", unitId: "orders", workspaceId: "worker" } }] });
    expect(worker!.ruleApplications.some(({ ruleId }) => ruleId === "BOUNDARY-038")).toBe(true);
    expect(worker!.units[0].path).not.toBe(api!.units[0].path);

    expect(resolveRepositoryOwner(reference, "apps/storefront/src/features/orders/domain/order.ts")).toMatchObject({
      status: "declared", applicationId: "storefront", packageId: null, unitId: "orders",
      scope: { kind: "business-unit", applicationId: "storefront", unitId: "orders" },
    });
    expect(resolveRepositoryOwner(reference, "apps/admin/src/features/orders/domain/order.ts")).toMatchObject({
      status: "declared", applicationId: "admin", packageId: null, unitId: "orders",
      scope: { kind: "business-unit", applicationId: "admin", unitId: "orders" },
    });
    expect(resolveRepositoryOwner(reference, "packages/contracts/src/index.ts")).toMatchObject({
      owner: { kind: "package", packageId: "contracts", workspaceId: "contracts" },
      scope: { kind: "package", packageId: "contracts" }, packageId: "contracts", applicationId: null,
    });

    const serverInspection = inspectRepositoryModelPath(config, "services/api/src/modules/orders/domain/order.js");
    expect(serverInspection).toMatchObject({
      status: "declared", applicationId: "api", unitId: "orders", role: "domain", profile: { id: "node-server", version: 1 },
      node: { module: "domain", role: "domain" }, context: { rules: expect.arrayContaining(["BOUNDARY-037"]) },
      ruleApplications: expect.arrayContaining([expect.objectContaining({ ruleId: "BOUNDARY-037" })]),
      analysis: { status: "not-run" }, coverage: null,
    });
    const unsupported = structuredClone(reference);
    Object.assign(unsupported, { catalogVersion: 9 });
    expect(() => resolveRepositoryOwner(unsupported,
      "apps/storefront/src/features/orders/domain/order.ts"))
      .toThrow("Repository reports require catalogVersion 1.");
  });

  it("supports server-only and package-only repositories without inventing a client", () => {
    const serverOnly = repositoryModelConfig({ apps: [], packages: [], unmanaged: [],
      servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }] });
    expect(resolveRepositoryModel(serverOnly).applications).toHaveLength(1);
    expect(getRepositoryModelReference(serverOnly).applications[0].ruleApplications.length).toBeGreaterThan(0);

    const packagesOnly = repositoryModelConfig({ apps: [], servers: [], unmanaged: [],
      packages: [{ id: "money", workspaceId: "money", root: "packages/money", name: "@example/money", capabilities: ["node"] }] });
    const model = resolveRepositoryModel(packagesOnly);
    expect(model.applications).toEqual([]);
    expect(model.packages.map(({ id, root, owner }) => ({ id, root, owner }))).toEqual([{
      id: "money", root: "packages/money", owner: { kind: "package", packageId: "money", workspaceId: "money" },
    }]);
    expect(resolveRepositoryOwner(model, "packages/money/server/index.js").scope).toEqual({ kind: "package", packageId: "money" });
  });

  it("reports package auto-role resolution as unknown until directories are observed", () => {
    const config = repositoryModelConfig({
      apps: [], servers: [],
      packages: [{ id: "shared", workspaceId: "shared", root: "packages/shared", name: "@example/shared", capabilities: ["node"] }],
      unmanaged: [],
    });
    config.packages.shared.policy.layout = "auto";
    const unknown = inspectRepositoryModelPath(config, "packages/shared/src/domain/index.ts");
    expect(unknown.package!.roleResolution).toMatchObject({ status: "unknown", layout: "auto", roles: {}, observedRoles: [] });
    expect(unknown.package!.roleResolution.reason).toContain("directory observations");

    const observed = inspectRepositoryModelPath(config, "packages/shared/src/domain/index.ts", {
      directories: ["packages/shared/src/domain", "packages/shared/src/application"],
    });
    expect(observed.package!.roleResolution).toMatchObject({
      status: "resolved", layout: "auto", roles: { domain: "src/domain", application: "src/application" },
      observedRoles: ["domain", "application"],
    });
  });

  it("keeps module directories separate from the public and reserved HTTP files", () => {
    const config = repositoryModelConfig();
    const architecture = config.applications.api.architecture;
    architecture.layers.composition = "register-http.ts/wiring";
    architecture.layers.domain = "index.ts/domain";
    invalid(config, "invalid-server-architecture", "applications.api.architecture.layers.composition");
    invalid(config, "invalid-server-architecture", "applications.api.architecture.entries.public");
  });

  it("keeps same-named units' local choices and controls isolated by application", () => {
    const config = repositoryModelConfig();
    config.applications.storefront.architecture.features.orders.decisions["ui-local-state"] = "components";
    config.applications.admin.architecture.features.orders.decisions["ui-local-state"] = "components-and-hooks";
    config.applications.storefront.rules["BOUNDARY-001"] = {
      enabled: false, severity: "info", options: {}, exceptions: ["apps/storefront/src/legacy/**"],
    };

    expect(validateRepositoryModelConfig(config)).toEqual([]);
    const { applications } = getRepositoryModelReference(config);
    const storefront = applications.find(({ id }) => id === "storefront");
    const admin = applications.find(({ id }) => id === "admin");
    const localChoice = (app: typeof applications[number]) => app.references[0].decisionRecord
      .find(({ id, owner }) => id === "ui-local-state" && owner === "orders")?.value;
    expect(localChoice(storefront!)).toBe("components");
    expect(localChoice(admin!)).toBe("components-and-hooks");

    const storefrontControl = storefront!.ruleApplications.find(({ ruleId }) => ruleId === "BOUNDARY-001")!.controls;
    const adminControl = admin!.ruleApplications.find(({ ruleId }) => ruleId === "BOUNDARY-001")!.controls;
    expect(storefrontControl).toMatchObject({ enabled: false, severity: "info", exceptions: ["apps/storefront/src/legacy/**"] });
    expect(adminControl.enabled).toBe(true);
    expect(adminControl.exceptions).toEqual([]);
    expect(storefrontControl).not.toEqual(adminControl);
  });

  it("keeps an application's identity when its workspace root moves", () => {
    const before = resolveRepositoryModel(repositoryModelConfig({
      apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/shop", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    }));
    const after = resolveRepositoryModel(repositoryModelConfig({
      apps: [{ id: "storefront", workspaceId: "storefront", root: "products/storefront", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    }));
    expect(before.applications[0].id).toBe(after.applications[0].id);
    expect(before.applications[0].units[0].owner).toEqual(after.applications[0].units[0].owner);
    expect(before.applications[0].paths.source).toBe("apps/shop/src");
    expect(after.applications[0].paths.source).toBe("products/storefront/src");
  });

  it("allows an explicit nested package owner and rejects conflicting roots", () => {
    const nested = repositoryModelConfig({
      apps: [{ id: "storefront", workspaceId: "storefront", root: "apps", units: ["orders"] }],
      servers: [], packages: [{ id: "nested", workspaceId: "nested", root: "apps/packages", name: "@example/nested", capabilities: ["node"] }],
      unmanaged: [],
    });
    expect(validateRepositoryModelConfig(nested)).toEqual([]);
    expect(resolveRepositoryOwner(resolveRepositoryModel(nested), "apps/packages/src/index.js").owner)
      .toMatchObject({ kind: "package", packageId: "nested" });

    const sameRoot = repositoryModelConfig({
      apps: [{ id: "storefront", workspaceId: "storefront", root: "apps", units: ["orders"] }],
      servers: [], packages: [{ id: "same", workspaceId: "same", root: "apps", name: "@example/same", capabilities: ["node"] }],
      unmanaged: [],
    });
    expect(validateRepositoryModelConfig(sameRoot)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "overlapping-roots", field: "workspaces.storefront.root", relatedFields: ["workspaces.same.root"] }),
    ]));

    const wrongManifest = repositoryModelConfig();
    wrongManifest.workspaces.storefront.manifest = "apps/storefront/workspace.json";
    invalid(wrongManifest, "invalid-manifest", "workspaces.storefront.manifest");

    const duplicateOwner = repositoryModelConfig();
    duplicateOwner.packages.contracts.workspaceId = "storefront";
    expect(validateRepositoryModelConfig(duplicateOwner)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "duplicate-owner", field: "packages.contracts.workspaceId" }),
    ]));

    const duplicateManifest = repositoryModelConfig();
    duplicateManifest.workspaces.admin.root = "apps/storefront";
    duplicateManifest.workspaces.admin.manifest = "apps/storefront/package.json";
    expect(validateRepositoryModelConfig(duplicateManifest)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "duplicate-manifest", field: "workspaces.storefront.manifest" }),
    ]));

    const duplicatePackageName = repositoryModelConfig();
    duplicatePackageName.packages.domain.name = duplicatePackageName.packages.contracts.name;
    expect(validateRepositoryModelConfig(duplicatePackageName)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "duplicate-package-name", field: "packages.domain.name" }),
    ]));
  });

  it("requires complete v2 declarations and rejects unknown or unsupported versions", () => {
    const missing = repositoryModelConfig();
    Reflect.deleteProperty(missing.applications.storefront, "testing");
    expect(validateRepositoryModelConfig(missing)).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "applications.storefront.testing" }),
    ]));

    const unknown = repositoryModelConfig();
    Object.assign(unknown.applications.storefront, { defaultFromSeed: true });
    expect(validateRepositoryModelConfig(unknown)).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "applications.storefront.defaultFromSeed" }),
    ]));

    const oldVersion = repositoryModelConfig();
    Object.assign(oldVersion, { configVersion: 1 });
    expect(validateRepositoryModelConfig(oldVersion)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "additionalProperties", field: "configVersion" }),
    ]));

    const catalogVersion = repositoryModelConfig();
    Object.assign(catalogVersion, { catalogVersion: 9 });
    expect(validateRepositoryModelConfig(catalogVersion)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "unsupported-version", field: "catalogVersion" }),
    ]));

    const malformedToolPath = repositoryModelConfig();
    malformedToolPath.tooling.paths.source = "../outside";
    expect(validateRepositoryModelConfig(malformedToolPath)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "invalid-path", field: "tooling.paths.source" }),
    ]));

    const monoAtlasTraversal = repositoryModelConfig();
    monoAtlasTraversal.tooling.paths.tsconfig = ".monoatlas/../../outside/tsconfig.json";
    expect(validateRepositoryModelConfig(monoAtlasTraversal)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "invalid-path", field: "tooling.paths.tsconfig" }),
    ]));
    const monoAtlasToolPath = repositoryModelConfig();
    monoAtlasToolPath.tooling.paths.tsconfig = ".monoatlas/tsconfig.json";
    expect(validateRepositoryModelConfig(monoAtlasToolPath)).toEqual([]);

    const profileVersion = repositoryModelConfig();
    Object.assign(profileVersion.applications.storefront.profile, { version: 2 });
    expect(validateRepositoryModelConfig(profileVersion)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "unsupported-version", field: "applications.storefront.profile.version" }),
    ]));

    const phantomUnit = repositoryModelConfig();
    phantomUnit.applications.storefront.units = [];
    expect(validateRepositoryModelConfig(phantomUnit)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "unknown-unit", field: "applications.storefront.architecture.features.orders" }),
    ]));

    const duplicateUnit = repositoryModelConfig();
    duplicateUnit.applications.storefront.units.push("orders");
    expect(validateRepositoryModelConfig(duplicateUnit)).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "applications.storefront.units", code: "uniqueItems" }),
    ]));
  });

  it("rejects incompatible local preset versions and preserves explicit server controls", () => {
    const stalePreset = repositoryModelConfig();
    stalePreset.applications.storefront.architecture.features.orders.presets["ui-state"] = {
      preset: "encapsulated", version: 999,
    };
    expect(validateRepositoryModelConfig(stalePreset)).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "applications.storefront.architecture.features.orders.presets.ui-state.version", code: "unsupported-version" }),
    ]));

    const staleArchitectureVersion = repositoryModelConfig();
    Object.assign(staleArchitectureVersion.applications.storefront.architecture, { version: 1 });
    expect(validateRepositoryModelConfig(staleArchitectureVersion)).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "applications.storefront.architecture.version", code: "unsupported-version" }),
    ]));

    const activeNull = repositoryModelConfig();
    const architecture = activeNull.applications.storefront.architecture;
    architecture.extensions["ui-state"] = true;
    architecture.features.orders.extensions["ui-state"] = true;
    architecture.features.orders.decisions["ui-local-state"] = null;
    expect(validateRepositoryModelConfig(activeNull)).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "applications.storefront.architecture.features.orders.decisions.ui-local-state", code: "active-null" }),
    ]));

    const serverControls = repositoryModelConfig();
    serverControls.applications.api.rules["BOUNDARY-001"] = {
      enabled: true, severity: null, options: {}, exceptions: [],
    };
    expect(validateRepositoryModelConfig(serverControls)).toEqual([]);
    expect(getRepositoryModelReference(serverControls).applications.find(({ id }) => id === "api")!
      .ruleApplications.find(({ ruleId }) => ruleId === "BOUNDARY-001")!.controls.enabled).toBe(true);
  });

  it("keeps the published schema aligned with runtime validation for key contract errors", () => {
    const validateSchema = new Ajv({ allErrors: true, strict: false }).compile(repositoryModelConfigSchema);
    const cases: [string, (config: FixtureConfig<"storefront" | "admin", "api" | "worker">) => void][] = [
      ["unknown field", (config) => { Object.assign(config.applications.storefront, { extra: true }); }],
      ["duplicate unit", (config) => { config.applications.storefront.units.push("orders"); }],
      ["unsupported profile version", (config) => { Object.assign(config.applications.storefront.profile, { version: 2 }); }],
      ["missing complete decision", (config) => { delete config.applications.storefront.architecture.decisions["ui-local-state"]; }],
    ];
    expect(validateSchema(repositoryModelConfig())).toBe(true);
    for (const [label, mutate] of cases) {
      const config = repositoryModelConfig();
      mutate(config);
      expect(validateSchema(config), `published schema accepts ${label}`).toBe(false);
      expect(validateRepositoryModelConfig(config).length, `runtime validator accepts ${label}`).toBeGreaterThan(0);
    }
  });

  it("does not infer a managed server from its directory name", () => {
    const config = repositoryModelConfig({ apps: [], servers: [], packages: [], unmanaged: [] });
    expect(resolveRepositoryOwner(resolveRepositoryModel(config), "server/src/index.js")).toMatchObject({
      status: "unmanaged", applicationId: null, packageId: null, unitId: null,
    });
  });

  it("round-trips explicit repository designs and rejects modified or unsupported design contracts", () => {
    const config = repositoryModelConfig();
    const design = createRepositoryDesign(config);
    expect(readRepositoryDesign(design)).toEqual(withPackageLintChoices(config));
    expect(() => readRepositoryDesign({ ...design, catalogVersion: 99 })).toThrow("Expected monoatlas.repository-design/v2");
    expect(() => readRepositoryDesign({ ...design, fingerprint: "stale" })).toThrow("Configuration fingerprint is invalid");
    expect(() => readRepositoryDesign({ ...design, extra: true })).toThrow("Design fields or configuration fingerprint are invalid");
  });

  it("keeps analysis and execution evidence absent in model and path inspections", () => {
    const config = repositoryModelConfig();
    const model = getRepositoryModelReference(config);
    expect(model.analysis).toEqual({ status: "not-run" });
    const inspection = inspectRepositoryModelPath(config, "apps/storefront/src/features/orders/ui/components/order-card.tsx");
    expect(inspection.analysis).toEqual({ status: "not-run" });
    expect(inspection.coverage).toBeNull();
  });

  it("reuses a resolved reference for path inspections without mutating observed package roles", () => {
    const config = repositoryModelConfig();
    config.packages.contracts.policy.layout = "auto";
    const reference = getRepositoryModelReference(config);
    const originalPackages = reference.packages;
    const paths = [
      "apps/storefront/src/features/orders/ui/components/order-card.tsx",
      "services/api/src/modules/orders/application",
      "packages/contracts/src/index.ts",
      "misc/README.md",
    ];

    for (const path of paths) {
      expect(inspectRepositoryModelReference(reference, path)).toEqual(inspectRepositoryModelPath(config, path));
    }

    const observedDirectories = ["packages/contracts/src", "packages/contracts/tests"];
    expect(inspectRepositoryModelReference(reference, "packages/contracts/src/index.ts", { directories: observedDirectories }))
      .toEqual(inspectRepositoryModelPath(config, "packages/contracts/src/index.ts", { directories: observedDirectories }));
    expect(inspectRepositoryModelReference(reference, "packages/contracts/src/index.ts").package!.roles).toEqual({});
    expect(reference.packages).toBe(originalPackages);
    expect(reference.packages.find(({ id }) => id === "contracts")).not.toHaveProperty("observedRoles");
  });

  it("resolves import requirements from the configured source layer independently of rule controls", () => {
    const config = repositoryModelConfig();
    const app = config.applications.storefront;
    const path = "apps/storefront/src/features/orders/ui/components/order-card.tsx";
    app.rules["BOUNDARY-006"] = { enabled: false, severity: "warning", exceptions: [path], options: {} };
    const inspection = inspectRepositoryModelPath(config, path);
    const rule = (id: string) => inspection.ruleApplications.find((entry) => entry.ruleId === id);
    expect(rule("BOUNDARY-006")).toMatchObject({ applicability: "applicable", unresolvedInputs: [],
      importSource: { sourceType: "feature-ui", policies: [{ id: "ui-depends-on-infrastructure" }] },
      controls: { enabled: false, severity: "warning", exceptions: [path] }, execution: { status: "not-run" } });
    expect(rule("BOUNDARY-022")).toMatchObject({ applicability: "out-of-scope" });
    expect(rule("BOUNDARY-023")!.importSource!.policies.map(({ id }) => id)).toEqual(["profile-ui-depends-on-shared-transport"]);
    expect(rule("STRUCTURE-003")).toMatchObject({ applicability: "unknown" });
  });

  it("projects owner-specific alias and double-assertion scope into path inspection", () => {
    const config = repositoryModelConfig();
    config.tooling.paths.source = "apps/storefront/src";
    config.tooling.alias = "@client/src";
    config.tooling.rules["IMPORT-002"] = { enabled: true, severity: null,
      options: { canonicalAlias: "@client/src", files: ["apps/storefront/src/**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}"] }, exceptions: [] };

    const storefront = inspectRepositoryModelPath(config,
      "apps/storefront/src/features/orders/domain/order.ts");
    const storefrontImport = storefront.ruleApplications.find(({ ruleId }) => ruleId === "IMPORT-002");
    expect(storefrontImport).toMatchObject({ applicability: "applicable", parameters: {
      canonicalAlias: "@client/src", relativePolicy: "forbid-all" },
      target: { paths: ["apps/storefront/src"] }, controls: { enabled: true } });
    expect(storefront.ruleApplications.find(({ ruleId }) => ruleId === "TYPESCRIPT-003")).toMatchObject({
      applicability: "applicable", target: { paths: ["apps/storefront/src"] },
    });

    const server = inspectRepositoryModelPath(config,
      "services/api/src/modules/orders/application/service.ts");
    expect(server.ruleApplications.find(({ ruleId }) => ruleId === "IMPORT-002")).toMatchObject({
      applicability: "unknown", target: { paths: ["services/api/src"] },
      unresolvedInputs: expect.arrayContaining([expect.objectContaining({ source: "owner-alias", status: "unknown" })]),
    });
    expect(server.context!.rules).toEqual(expect.arrayContaining(["IMPORT-002", "TYPESCRIPT-003"]));

    const pkg = inspectRepositoryModelPath(config, "packages/domain/src/index.ts");
    expect(pkg.ruleApplications.find(({ ruleId }) => ruleId === "TYPESCRIPT-003")).toMatchObject({
      applicability: "applicable", target: { paths: ["packages/domain"] },
      repositoryScope: { kind: "package", packageId: "domain" },
    });
  });
});
