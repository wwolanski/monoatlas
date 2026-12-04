import Ajv from "ajv";
import { describe, expect, it } from "vitest";

import {
  createRepositoryDesign,
  getRepositoryModelReference,
  inspectRepositoryModelPath,
  inspectRepositoryModelReference,
  readRepositoryDesign,
  repositoryModelConfigSchema,
  resolveRepositoryModel,
  resolveRepositoryOwner,
  validateRepositoryModelConfig,
} from "@repoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const invalid = (config, code, field) => {
  const issues = validateRepositoryModelConfig(config);
  expect(issues).toEqual(expect.arrayContaining([expect.objectContaining({ code, field })]));
  expect(() => resolveRepositoryModel(config)).toThrow();
};

describe("explicit repository ownership model", () => {
  it("does not expose the reference catalog's illustrative feature for an empty client", () => {
    const config = repositoryModelConfig({ apps: [{ id: "empty", workspaceId: "empty", root: "apps/empty", units: [] }], servers: [], packages: [], unmanaged: [] });
    const reference = getRepositoryModelReference(config);
    expect(JSON.stringify(reference).includes("features/example")).toBe(false);
    expect(reference.applications[0].units).toEqual([]);
    expect(reference.applications[0].policy.effects.every(({ owner }) => owner === "repository")).toBe(true);
  });
  it("projects clients, explicit server architectures, packages, and repeated unit IDs without collisions", () => {
    const config = repositoryModelConfig();
    const reference = getRepositoryModelReference(config);
    const storefront = reference.applications.find(({ id }) => id === "storefront");
    const admin = reference.applications.find(({ id }) => id === "admin");
    const api = reference.applications.find(({ id }) => id === "api");
    const worker = reference.applications.find(({ id }) => id === "worker");

    expect(storefront.units[0]).toMatchObject({
      id: "orders", path: "apps/storefront/src/features/orders",
      owner: { kind: "business-unit", applicationId: "storefront", unitId: "orders", workspaceId: "storefront" },
    });
    expect(admin.units[0]).toMatchObject({
      id: "orders", path: "apps/admin/src/features/orders",
      owner: { kind: "business-unit", applicationId: "admin", unitId: "orders", workspaceId: "admin" },
    });
    expect(storefront.ruleApplications.length).toBeGreaterThan(0);
    expect(storefront.ruleApplications.every(({ id, repositoryScope }) =>
      id.startsWith("storefront:") && repositoryScope.applicationId === "storefront")).toBe(true);
    expect(admin.ruleApplications.every(({ id, repositoryScope }) =>
      id.startsWith("admin:") && repositoryScope.applicationId === "admin")).toBe(true);
    expect(api).toMatchObject({ support: "architecture", references: [], policy: null,
      server: { profile: "module-layered", roles: { domain: "domain", presentation: "presentation" } } });
    expect(api.ruleApplications.some(({ ruleId }) => ruleId === "BOUNDARY-037")).toBe(true);
    expect(worker).toMatchObject({ support: "architecture", units: [{ id: "orders", kind: "module",
      owner: { kind: "business-unit", applicationId: "worker", unitId: "orders", workspaceId: "worker" } }] });
    expect(worker.ruleApplications.some(({ ruleId }) => ruleId === "BOUNDARY-038")).toBe(true);
    expect(worker.units[0].path).not.toBe(api.units[0].path);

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
    expect(() => resolveRepositoryOwner({ ...reference, catalogVersion: 9 },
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
    const localChoice = (app) => app.references[0].decisionRecord
      .find(({ id, owner }) => id === "ui-local-state" && owner === "orders")?.value;
    expect(localChoice(storefront)).toBe("components");
    expect(localChoice(admin)).toBe("components-and-hooks");

    const storefrontControl = storefront.ruleApplications.find(({ ruleId }) => ruleId === "BOUNDARY-001").controls;
    const adminControl = admin.ruleApplications.find(({ ruleId }) => ruleId === "BOUNDARY-001").controls;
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
    delete missing.applications.storefront.testing;
    expect(validateRepositoryModelConfig(missing)).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "applications.storefront.testing" }),
    ]));

    const unknown = repositoryModelConfig();
    unknown.applications.storefront.defaultFromSeed = true;
    expect(validateRepositoryModelConfig(unknown)).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "applications.storefront.defaultFromSeed" }),
    ]));

    const oldVersion = repositoryModelConfig();
    oldVersion.configVersion = 1;
    expect(validateRepositoryModelConfig(oldVersion)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "additionalProperties", field: "configVersion" }),
    ]));

    const catalogVersion = repositoryModelConfig();
    catalogVersion.catalogVersion = 9;
    expect(validateRepositoryModelConfig(catalogVersion)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "unsupported-version", field: "catalogVersion" }),
    ]));

    const malformedToolPath = repositoryModelConfig();
    malformedToolPath.tooling.paths.source = "../outside";
    expect(validateRepositoryModelConfig(malformedToolPath)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "invalid-path", field: "tooling.paths.source" }),
    ]));

    const repoAtlasTraversal = repositoryModelConfig();
    repoAtlasTraversal.tooling.paths.tsconfig = ".repoatlas/../../outside/tsconfig.json";
    expect(validateRepositoryModelConfig(repoAtlasTraversal)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "invalid-path", field: "tooling.paths.tsconfig" }),
    ]));
    const repoAtlasToolPath = repositoryModelConfig();
    repoAtlasToolPath.tooling.paths.tsconfig = ".repoatlas/tsconfig.json";
    expect(validateRepositoryModelConfig(repoAtlasToolPath)).toEqual([]);

    const profileVersion = repositoryModelConfig();
    profileVersion.applications.storefront.profile.version = 2;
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
    staleArchitectureVersion.applications.storefront.architecture.version = 1;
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
    expect(getRepositoryModelReference(serverControls).applications.find(({ id }) => id === "api")
      .ruleApplications.find(({ ruleId }) => ruleId === "BOUNDARY-001").controls.enabled).toBe(true);
  });

  it("keeps the published schema aligned with runtime validation for key contract errors", () => {
    const validateSchema = new Ajv({ allErrors: true, strict: false }).compile(repositoryModelConfigSchema);
    const cases = [
      ["unknown field", (config) => { config.applications.storefront.extra = true; }],
      ["duplicate unit", (config) => { config.applications.storefront.units.push("orders"); }],
      ["unsupported profile version", (config) => { config.applications.storefront.profile.version = 2; }],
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
    expect(readRepositoryDesign(design)).toEqual(config);
    expect(() => readRepositoryDesign({ ...design, catalogVersion: 99 })).toThrow();
    expect(() => readRepositoryDesign({ ...design, fingerprint: "stale" })).toThrow();
    expect(() => readRepositoryDesign({ ...design, extra: true })).toThrow();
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
    expect(inspectRepositoryModelReference(reference, "packages/contracts/src/index.ts").package.roles).toEqual({});
    expect(reference.packages).toBe(originalPackages);
    expect(reference.packages.find(({ id }) => id === "contracts")).not.toHaveProperty("observedRoles");
  });

  it("resolves import requirements from the configured source layer independently of rule controls", () => {
    const config = repositoryModelConfig();
    const app = config.applications.storefront;
    const path = "apps/storefront/src/features/orders/ui/components/order-card.tsx";
    app.rules["BOUNDARY-006"] = { enabled: false, severity: "warning", exceptions: [path], options: {} };
    const inspection = inspectRepositoryModelPath(config, path);
    const rule = (id) => inspection.ruleApplications.find((entry) => entry.ruleId === id);
    expect(rule("BOUNDARY-006")).toMatchObject({ applicability: "applicable", unresolvedInputs: [],
      importSource: { sourceType: "feature-ui", policies: [{ id: "ui-depends-on-infrastructure" }] },
      controls: { enabled: false, severity: "warning", exceptions: [path] }, execution: { status: "not-run" } });
    expect(rule("BOUNDARY-022")).toMatchObject({ applicability: "out-of-scope" });
    expect(rule("BOUNDARY-023").importSource.policies.map(({ id }) => id)).toEqual(["profile-ui-depends-on-shared-transport"]);
    expect(rule("STRUCTURE-003")).toMatchObject({ applicability: "unknown" });
  });
});
