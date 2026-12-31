import { describe, expect, it } from "vitest";

import { createSeedDesignStore } from "@web/features/seed-design/application/state/store/seed-design-store.js";
import { createSeedDocument } from "@web/features/seed-design/application/use-cases/project-seed-design.js";
import {
  addRepositoryApplication,
  addRepositoryPackage,
  repositoryNavigation,
  updateRepositoryChoice,
  updateRepositoryUnits,
} from "@web/features/seed-design/domain/repository-draft.js";

import { relocateWorkspace } from "@web/features/seed-design/domain/workspace-location.js";

import { authorRepositoryConfiguration, createRepositoryDesign, createRepositorySeedProject, createServerSeedDesign, createServerSeedProject, createSystemSeedDesign, createSystemSeedProject, readRepositoryConfiguration } from "@monoatlas/analyzer/architecture";
import type { RepositoryModelConfig } from "@monoatlas/analyzer/architecture";

const addedOwnerReason = "The owner was added by the repository editor without an established primary test suite; " +
  "declare its suite before treating testing as managed.";

function createStarterSeedDesignStore() {
  const document = createSeedDocument();
  return createSeedDesignStore({ ...document, selection: { ...document.selection, starters: true } });
}

function addReactApplication(config: RepositoryModelConfig, id: string): RepositoryModelConfig {
  return updateRepositoryUnits(addRepositoryApplication(config, id, "react-client"), id, ["orders"]);
}

function addServerAndPackage(config: RepositoryModelConfig): RepositoryModelConfig {
  const withServer = updateRepositoryUnits(addRepositoryApplication(config, "api", "node-server"), "api", ["jobs"]);
  return addRepositoryPackage(withServer, "contracts", "contracts");
}

describe("Structure workspace seed design store", () => {
  it("keeps Fastify discovery seedable when adding the first module and removing the last", () => {
    const initial = readRepositoryConfiguration(createServerSeedProject(createServerSeedDesign({ registration: "autoload" })).config);
    const added = updateRepositoryUnits(initial, "api", ["billing"]);
    const generated = createRepositorySeedProject(createRepositoryDesign(added));
    expect(generated.entries.some(({ path }) => path === "server/src/modules/billing/index.ts")).toBe(true);
    expect(added.applications.api.architecture).toMatchObject({ fastify: {
      autoloadEntries: ["src/app/plugins/health.ts", "src/modules/*/register-http.ts"],
    } });
    const removed = updateRepositoryUnits(added, "api", []);
    expect(removed).toEqual(initial);
    const system = readRepositoryConfiguration(createSystemSeedProject(createSystemSeedDesign()).config);
    expect(() => updateRepositoryUnits(system, "api", [])).toThrow(/implements.*list-notes.*create-note/);
  });

  it("preserves imported role directories through detailed edits and seed recipes", () => {
    const store = createStarterSeedDesignStore();
    const config = store.getState().repository.config;
    const architecture = config.applications.client.architecture;
    if (architecture?.profile !== "feature-layered") throw new Error("Expected a React architecture.");
    store.getState().repositoryActions.importText(JSON.stringify({ ...config,
      applications: { ...config.applications, client: { ...config.applications.client,
        architecture: { ...architecture, layers: { ...architecture.layers, domain: "business" } } } },
    }));
    store.getState().actions.updateDecision("ui-model", "directory");
    expect(store.getState().projection.error).toBeNull();
    expect(store.getState().repository.config.applications.client.architecture).toMatchObject({ layers: { domain: "business" } });
    expect(store.getState().repository.seedProject?.entries.some(({ path }) => path === "client/src/features/orders/business")).toBe(true);
    store.getState().actions.applySeedPreset("warehouse-management");
    expect(store.getState().projection.error).toBeNull();
    expect(store.getState().repository.config.applications.client.architecture).toMatchObject({ layers: { domain: "business" } });
  });

  it("resets only the selected application's baseline and retains other owners' edits", () => {
    const store = createSeedDesignStore();
    const initial = store.getState().document;
    const repository = store.getState().repositoryActions;
    repository.edit((config) => addReactApplication(config, "admin"));
    repository.selectPath("apps/admin");
    store.getState().actions.updateDecision("use-case-organization", "read-write");
    const admin = store.getState().repository.config.applications.admin;
    repository.selectPath("client");
    store.getState().actions.renameFeature("orders", "billing");
    store.getState().actions.setApplicationIdentity("storefront");
    store.getState().actions.reset();

    const state = store.getState();
    expect(state.document).toEqual(initial);
    expect(state.repository.config.applications.admin).toEqual(admin);
    expect(state.repository.config.applications.client.units).toEqual(["orders"]);
    expect(state.repository.config.applications).not.toHaveProperty("storefront");
    expect(state.repository.config.workspaces.admin.root).toBe("apps/admin");
    expect(state.repository.config.testingSystem?.owners.map(({ owner }) => owner)).toContain("application:admin");
    expect(state.repository.config.testingSystem?.owners.map(({ owner }) => owner)).toContain("application:client");
    expect(state.repository.config.testingSystem?.owners.map(({ owner }) => owner)).not.toContain("application:storefront");
    expect(state.repository.seedProject?.config).toEqual(authorRepositoryConfiguration(state.repository.config));
  });

  it("starts from the canonical orders config and exposes its full repository seed", () => {
    const state = createSeedDesignStore().getState();
    const seedConfig = readRepositoryConfiguration(state.projection.project.config);
    const repositorySeed = state.repository.seedProject;

    expect(state.document.featureNames).toEqual(["orders"]);
    expect(state.repository.config).toEqual(seedConfig);
    expect(JSON.parse(state.repository.text)).toEqual(state.repository.authoredConfig);
    expect(state.repository.authoredConfig?.architectureVersion).toBe(4);
    expect(readRepositoryConfiguration(state.repository.authoredConfig)).toEqual(seedConfig);
    expect(repositorySeed).not.toBeNull();
    expect(repositorySeed?.config).toEqual(authorRepositoryConfiguration(seedConfig));
    expect(repositorySeed?.entries.some(({ path }) => path === "client/src/features/orders")).toBe(true);
    expect(repositoryNavigation(state.repository.reference)).toContainEqual({
      path: "client/src/features/orders/domain", label: "domain", kind: "role", depth: 3,
    });
  });

  it("commits React identity, root, and decision edits into canonical JSON and the full seed", () => {
    const store = createStarterSeedDesignStore();
    const { actions } = store.getState();
    const baseline = store.getState().repository.baseline;

    actions.updateDecision("ui-hooks", "directory");
    actions.setApplicationIdentity("storefront");
    actions.setApplicationRoot("apps/storefront");

    const { repository } = store.getState();
    const canonical = readRepositoryConfiguration(JSON.parse(repository.text) as unknown);
    expect(repository.config).toEqual(canonical);
    expect(repository.baseline).toEqual(baseline);
    expect(canonical.applications.storefront.workspaceId).toBe("client");
    expect(canonical.applications.storefront.architecture && "features" in canonical.applications.storefront.architecture
      ? Object.keys(canonical.applications.storefront.architecture.features) : []).toEqual(["orders"]);
    expect(canonical.applications.storefront.architecture).toMatchObject({
      profile: "feature-layered",
      features: { orders: { decisions: { "ui-hooks": "directory" } } },
    });
    expect(canonical.workspaces.client).toEqual({ root: "apps/storefront", manifest: "apps/storefront/package.json" });
    expect(canonical.testingSystem?.owners.map(({ owner }) => owner)).toContain("application:storefront");
    expect(canonical.testingSystem?.owners.map(({ owner }) => owner)).not.toContain("application:client");
    expect(repository.seedProject).not.toBeNull();
    expect(repository.seedProject?.config).toEqual(authorRepositoryConfiguration(canonical));
    expect(repository.seedProject?.entries.some(({ path }) => path === "apps/storefront/src/app/main.ts")).toBe(true);
  });

  it("rehydrates the active owner from edited and imported canonical JSON", () => {
    const store = createStarterSeedDesignStore();
    const actions = store.getState().repositoryActions;
    const originalClientArchitecture = structuredClone(store.getState().repository.config.applications.client.architecture);
    actions.edit((config) => addReactApplication(config, "admin"));
    actions.selectPath("apps/admin/src/features/orders");

    const edited = updateRepositoryChoice(store.getState().repository.config, "admin", "orders", "decisions", "ui-hooks", "directory");
    actions.replaceText(JSON.stringify(edited, null, 2));

    let state = store.getState();
    expect(state.repository.activeApplicationId).toBe("admin");
    expect(state.repository.config.testingSystem?.owners.map(({ owner }) => owner)).toContain("application:admin");
    expect(state.document.configuration.featureConfigurations.orders.decisions["ui-hooks"]).toBe("directory");
    state.actions.updateDecision("ui-model", "directory");
    expect(store.getState().repository.config.applications.admin.architecture).toMatchObject({
      profile: "feature-layered",
      features: { orders: { decisions: { "ui-model": "directory" } } },
    });

    const imported = updateRepositoryChoice(store.getState().repository.config, "admin", "orders", "extensions", "ui-state", true);
    const workspaces = Object.fromEntries([
      ["admin", imported.workspaces.admin],
      ...Object.entries(imported.workspaces).filter(([id]) => id !== "admin"),
    ]) as RepositoryModelConfig["workspaces"];
    actions.importText(JSON.stringify({ ...imported, workspaces }, null, 2));

    state = store.getState();
    expect(state.repository.activeApplicationId).toBe("admin");
    expect(state.repository.notice).toBe("Design imported.");
    expect(state.repository.baseline).toEqual(imported);
    expect(state.document.configuration.featureConfigurations.orders).toMatchObject({
      decisions: { "ui-hooks": "directory", "ui-model": "directory" },
      extensions: { "ui-state": true },
    });
    expect(state.repository.config.applications.client.architecture).toMatchObject({ profile: "feature-layered" });
    expect(state.repository.config.applications.client.architecture).toEqual(originalClientArchitecture);

    state.actions.setStartersIncluded(false);
    expect(store.getState().repository.baseline).toEqual(imported);
    store.getState().actions.reset();
    const resetState = store.getState();
    expect(resetState.repository.baseline).toEqual(resetState.repository.config);
    expect(resetState.repository.seedProject?.config).toEqual(authorRepositoryConfiguration(resetState.repository.config));
  });

  it("keeps repeated unit IDs isolated and retains each owner’s changes across selection", () => {
    const store = createStarterSeedDesignStore();
    const actions = store.getState().repositoryActions;
    actions.edit((config) => addReactApplication(config, "admin"));
    const clientArchitecture = structuredClone(store.getState().repository.config.applications.client.architecture);

    actions.selectPath("apps/admin/src/features/orders");
    expect(store.getState().repository.activeApplicationId).toBe("admin");
    store.getState().actions.updateDecision("ui-model", "directory");
    let config = store.getState().repository.config;
    expect(config.applications.admin.architecture).toMatchObject({
      profile: "feature-layered",
      features: { orders: { decisions: { "ui-model": "directory" } } },
    });
    expect(config.applications.client.architecture).toEqual(clientArchitecture);
    const adminFeatureConfiguration = structuredClone(store.getState().document.configuration.featureConfigurations.orders);

    actions.selectPath("client/src/features/orders");
    expect(store.getState().repository.activeApplicationId).toBe("client");
    store.getState().actions.updateDecision("ui-hooks", "directory");
    config = store.getState().repository.config;
    expect(config.applications.client.architecture).toMatchObject({
      profile: "feature-layered",
      features: { orders: { decisions: { "ui-hooks": "directory" } } },
    });
    expect(config.applications.admin.architecture).toMatchObject({
      profile: "feature-layered",
      features: { orders: { decisions: { "ui-model": "directory" } } },
    });
    const clientFeatureConfiguration = structuredClone(store.getState().document.configuration.featureConfigurations.orders);

    actions.selectPath("apps/admin/src/features/orders");
    expect(store.getState().document.configuration.featureConfigurations.orders).toEqual(adminFeatureConfiguration);
    actions.selectPath("client/src/features/orders");
    expect(store.getState().document.configuration.featureConfigurations.orders).toEqual(clientFeatureConfiguration);
  });

  it("preserves server and package declarations when rich React controls commit", () => {
    const store = createStarterSeedDesignStore();
    store.getState().repositoryActions.edit(addServerAndPackage);
    const before = store.getState().repository.config;
    expect(before.testingSystem?.owners.find(({ owner }) => owner === "application:api")).toMatchObject({
      sourceRoots: ["src"], testRoot: "tests", management: "unmanaged", reason: addedOwnerReason,
    });
    expect(before.testingSystem?.owners.find(({ owner }) => owner === "package:contracts")).toMatchObject({
      sourceRoots: ["src"], testRoot: "tests", management: "unmanaged", reason: addedOwnerReason,
    });

    store.getState().actions.setApplicationIdentity("storefront");
    store.getState().actions.setApplicationRoot("apps/storefront");
    store.getState().actions.updateDecision("ui-hooks", "directory");

    const { repository } = store.getState();
    expect(repository.seedError).toBeNull();
    expect(repository.config.testingSystem?.owners.map(({ owner }) => owner)).toContain("application:storefront");
    expect(repository.config.testingSystem?.owners.map(({ owner }) => owner)).toContain("application:api");
    expect(repository.config.testingSystem?.owners.map(({ owner }) => owner)).toContain("package:contracts");
    expect(repository.config.applications.api).toEqual(before.applications.api);
    expect(repository.config.packages.contracts).toEqual(before.packages.contracts);
    expect(repository.seedProject?.config.applications.api).toEqual(authorRepositoryConfiguration(before).applications.api);
    expect(repository.seedProject?.config.packages.contracts).toEqual(authorRepositoryConfiguration(before).packages.contracts);
    expect(repository.seedProject?.entries.some(({ path }) => path === "apps/api/src/app/bootstrap/main.ts")).toBe(true);
    expect(repository.seedProject?.entries.some(({ path }) => path === "packages/contracts/src/index.ts")).toBe(true);
  });

  it("keeps a requested target path when the edit callback preserves the current config", () => {
    const store = createStarterSeedDesignStore();
    store.getState().repositoryActions.edit(addServerAndPackage);
    const server = store.getState().repository.reference.applications.find(({ profile }) => profile.id === "node-server");
    if (!server?.units[0]) throw new Error("Expected the fixture server to contain a module.");

    store.getState().repositoryActions.edit((config) => config, server.units[0].path);

    expect(store.getState().repository.selectedPath).toBe(server.units[0].path);
    expect(store.getState().repository.activeApplicationId).toBe(server.id);
  });

  it("keeps the last valid config and blocks rich edits while canonical JSON is invalid", () => {
    const store = createStarterSeedDesignStore();
    const actions = store.getState().repositoryActions;
    const valid = store.getState();
    const config = valid.repository.config;
    const document = valid.document;
    const project = valid.repository.seedProject;

    actions.replaceText("{");
    let state = store.getState();
    expect(state.repository.error).toEqual(expect.any(String));
    expect(state.repository.config).toBe(config);
    expect(state.repository.seedProject).toBe(project);

    state.actions.updateDecision("ui-hooks", "directory");
    actions.edit((current) => ({ ...current, applications: {} }));
    actions.importText("{");

    state = store.getState();
    expect(state.repository.config).toBe(config);
    expect(state.repository.text).toBe("{");
    expect(state.repository.error).toEqual(expect.any(String));
    expect(state.repository.notice).toContain("Import rejected:");
    expect(state.repository.seedProject).toBe(project);
    expect(state.document).toEqual(document);

    actions.replaceText(JSON.stringify(config, null, 2));
    expect(store.getState().repository.error).toBeNull();
    store.getState().actions.updateDecision("ui-hooks", "directory");
    expect(store.getState().repository.config.applications.client.architecture).toMatchObject({
      profile: "feature-layered",
      features: { orders: { decisions: { "ui-hooks": "directory" } } },
    });
  });

  it("rejects an invalid repository-design fingerprint without replacing the active document", () => {
    const store = createStarterSeedDesignStore();
    const actions = store.getState().repositoryActions;
    const before = store.getState();
    const design = createRepositoryDesign(before.repository.config);
    const invalid = JSON.stringify({ ...design, fingerprint: "stale-fingerprint" });

    actions.importText(invalid);
    let state = store.getState();
    expect(state.repository.notice).toContain("Import rejected:");
    expect(state.repository.config).toBe(before.repository.config);
    expect(state.document).toBe(before.document);

    actions.replaceText(invalid);
    state = store.getState();
    expect(state.repository.error).toEqual(expect.any(String));
    expect(state.repository.config).toBe(before.repository.config);
    expect(state.document).toBe(before.document);
  });

  it("rejects an edit that assigns an already-owned workspace to another application", () => {
    const store = createSeedDesignStore();
    const before = store.getState();
    store.getState().repositoryActions.edit((config) => ({
      ...config,
      applications: { ...config.applications, duplicate: { ...config.applications.client } },
    }));

    const after = store.getState();
    expect(after.repository.config).toBe(before.repository.config);
    expect(after.document).toBe(before.document);
    expect(after.repository.notice).toContain("more than one owner");
    expect(after.repository.error).toBeNull();
  });

  it("keeps imported inactive extension choices consistent through disable and re-enable", () => {
    const store = createSeedDesignStore();
    const actions = store.getState().repositoryActions;
    const config = store.getState().repository.config;
    const client = config.applications.client;
    const architecture = client.architecture;
    if (!architecture || architecture.profile !== "feature-layered") throw new Error("Expected React feature architecture.");
    const uiStateDecisions = new Set([
      "ui-state-engine", "ui-state-binding", "ui-state-access", "ui-state-selectors", "ui-state-actions", "ui-state-subscriptions",
    ]);
    const imported: RepositoryModelConfig = {
      ...config,
      applications: {
        ...config.applications,
        client: {
          ...client,
          architecture: {
            ...architecture,
            decisions: Object.fromEntries(Object.entries(architecture.decisions).map(([id, value]) => [id, uiStateDecisions.has(id) ? null : value])),
            extensions: { ...architecture.extensions, "ui-state": false },
          },
        },
      },
    };
    actions.importText(JSON.stringify(imported));

    let state = store.getState();
    expect(state.repository.notice).toBe("Design imported.");
    expect(state.repository.config.applications.client.architecture).toMatchObject({ extensions: { "ui-state": false } });
    expect(state.document.configuration.options.extensions["ui-state"]).toBe(false);
    state.actions.updateExtension("ui-state", false);
    state.actions.updateExtension("ui-state", true);

    state = store.getState();
    expect(state.projection.error).toBeNull();
    expect(state.projection.design.architecture.extensions["ui-state"]).toBe(true);
    expect(state.repository.config.applications.client.architecture).toMatchObject({
      profile: "feature-layered",
      extensions: { "ui-state": true },
    });
    expect(state.repository.seedProject?.config).toEqual(authorRepositoryConfiguration(state.repository.config));
    expect(readRepositoryConfiguration(state.repository.seedProject?.config)).toEqual(state.repository.config);
  });

  it("keeps unsupported seed owners editable and reports the seed limitation", () => {
    const store = createSeedDesignStore();
    store.getState().repositoryActions.edit((config) => ({
      ...config,
      workspaces: { ...config.workspaces, misc: { root: "misc", manifest: "misc/package.json" } },
      unmanaged: { misc: { workspaceId: "misc", reason: "Owned outside the supported seed renderers." } },
    }));

    let state = store.getState();
    expect(state.repository.error).toBeNull();
    expect(state.repository.clientEditable).toBe(true);
    expect(state.repository.seedProject).toBeNull();
    expect(state.repository.seedError).toContain("unmanaged.misc");
    expect(state.repository.config.unmanaged.misc.reason).toContain("supported seed renderers");

    state.actions.updateDecision("ui-hooks", "directory");
    state = store.getState();
    expect(state.repository.config.unmanaged.misc).toEqual({ workspaceId: "misc", reason: "Owned outside the supported seed renderers." });
    expect(state.repository.config.applications.client.architecture).toMatchObject({
      profile: "feature-layered",
      features: { orders: { decisions: { "ui-hooks": "directory" } } },
    });
    expect(state.repository.seedProject).toBeNull();
    expect(state.repository.seedError).toContain("unmanaged.misc");
  });
});

describe("workspace location edits", () => {
  it("moves server API sources and tooling paths while retaining public route and package identities", () => {
    const original = readRepositoryConfiguration(createSystemSeedProject(createSystemSeedDesign()).config);
    const updated = relocateWorkspace(original, "api", "services/http");
    expect(updated.workspaces.api).toEqual({ root: "services/http", manifest: "services/http/package.json" });
    expect(updated.system?.operations["create-note"]).toMatchObject({
      path: "/api/v1/notes", source: "services/http/src/modules/notes/presentation/http/notes-routes.ts",
    });
    expect(updated.tooling.typescript).toMatchObject({ projects: expect.arrayContaining(["services/http/tsconfig.json", "packages/core/tsconfig.json"]) });
    expect(updated.system?.contracts).toEqual(original.system?.contracts);
  });
});

describe("Structure project edits", () => {
  it("enables prerequisites in one edit and returns to a surviving parent on undo", () => {
    const store = createStarterSeedDesignStore();
    const { actions, repositoryActions } = store.getState();
    const start = store.getState().repository.config;
    actions.updateExtension("server-cache", true);
    expect(store.getState().document.configuration.options.extensions["backend-integration"]).toBe(true);
    const cache = "client/src/features/orders/infrastructure/api/cache";
    expect(store.getState().projection.project.entries.some((node) => node.path === cache)).toBe(true);
    repositoryActions.selectPath(cache);
    expect(store.getState().history).toHaveLength(1);
    store.getState().undo();
    expect(store.getState().repository.config).toBe(start);
    expect(store.getState().repository.selectedPath).toBe("client/src/features/orders/infrastructure");
    expect(store.getState().history).toHaveLength(0);
  });
});
