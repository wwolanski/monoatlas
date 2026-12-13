import { describe, expect, it } from "vitest";

import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import {
  architectureDecisionCatalog,
  createReferenceArchitecture,
  normalizeArchitecture,
  setArchitectureExtension,
  validateArchitectureCatalog,
} from "#src/public/architecture.js";
import { mutableFixture } from "#tests/support/mutable-fixture.js";

const featureName = "orders";

function resolve(overrides = {}) {
  const architecture = normalizeArchitecture({ version: 2, ...overrides })!;
  return createReferenceArchitecture({ architecture, paths: { source: "src", features: "src/features", packages: null, tests: null }, featureName });
}

function nodeMap(reference: ReturnType<typeof createReferenceArchitecture>) {
  return new Map(reference.nodes.map((node) => [node.path, node]));
}

describe("module-aware architecture composition", () => {
  it("maps every module and optional starter area into the ordered settings categories", () => {
    expect(Object.keys(architectureDecisionCatalog.configurationCategories)).toEqual([
      "project", "application", "backend", "state", "ui", "seed",
    ]);
    expect(architectureDecisionCatalog.configurationCategories).toEqual({
      project: expect.objectContaining({ label: "Project", identity: { icon: "folder-tree", color: "slate" }, modules: ["core"],
        starterAreas: ["repository.app-routes", "repository.app-providers", "repository.assets", "repository.shared-domain-dir", "repository.shared-lib", "repository.shared-ui"] }),
      application: expect.objectContaining({ label: "Application", identity: { icon: "workflow", color: "blue" }, modules: ["application", "ports-and-adapters", "domain", "composition"], starterAreas: [] }),
      backend: expect.objectContaining({ label: "Backend", identity: { icon: "network", color: "violet" }, modules: ["backend-integration", "transport"], starterAreas: [] }),
      state: expect.objectContaining({ label: "State", identity: { icon: "database", color: "teal" }, modules: ["global-state", "client-state", "ui-state", "workflow-state", "server-cache"], starterAreas: [] }),
      ui: expect.objectContaining({ label: "UI", identity: { icon: "panels", color: "amber" }, modules: ["ui", "styling", "global-styles"],
        starterAreas: ["repository.app-layout", "repository.shared-ui-components", "repository.shared-ui-hooks"] }),
      seed: expect.objectContaining({ label: "Seed", identity: { icon: "file-code", color: "slate" }, modules: [], starterAreas: [] }),
    });
  });

  it("rejects malformed settings category identities and module or starter-area references", () => {
    const badIdentity = mutableFixture(architectureDecisionCatalog);
    badIdentity.configurationCategories.project.identity.icon = "Folder Tree";
    expect(() => validateArchitectureCatalog(badIdentity)).toThrow(/configurationCategories\.project\.identity.*semantic icon and color/);

    const unknownModule = mutableFixture(architectureDecisionCatalog);
    unknownModule.configurationCategories.application.modules.push("missing-module");
    expect(() => validateArchitectureCatalog(unknownModule)).toThrow(/unknown reference "missing-module"/);

    const duplicateModule = mutableFixture(architectureDecisionCatalog);
    duplicateModule.configurationCategories.project.modules.push("application");
    expect(() => validateArchitectureCatalog(duplicateModule)).toThrow(/module "application" must belong to exactly one category/);

    const missingModule = mutableFixture(architectureDecisionCatalog);
    missingModule.configurationCategories.application.modules = ["application", "composition"];
    expect(() => validateArchitectureCatalog(missingModule)).toThrow(/module "domain" must belong to exactly one category/);

    const requiredArea = mutableFixture(architectureDecisionCatalog);
    requiredArea.configurationCategories.project.starterAreas.push("repository.source");
    expect(() => validateArchitectureCatalog(requiredArea)).toThrow(/unknown reference "repository.source"/);

    const duplicateArea = mutableFixture(architectureDecisionCatalog);
    duplicateArea.configurationCategories.ui.starterAreas.push("repository.shared-ui");
    expect(() => validateArchitectureCatalog(duplicateArea)).toThrow(/starter area "repository\.shared-ui" must belong to exactly one category/);

    const movedArea = mutableFixture(architectureDecisionCatalog);
    movedArea.configurationCategories.project.starterAreas = movedArea.configurationCategories.project.starterAreas
      .filter((area) => area !== "repository.shared-domain-dir");
    movedArea.configurationCategories.state.starterAreas.push("repository.shared-domain-dir");
    expect(() => validateArchitectureCatalog(movedArea)).not.toThrow();

    const missingArea = mutableFixture(architectureDecisionCatalog);
    for (const category of Object.values(missingArea.configurationCategories)) {
      category.starterAreas = category.starterAreas.filter((area) => area !== "repository.shared-domain-dir");
    }
    expect(() => validateArchitectureCatalog(missingArea)).toThrow(/starter area "repository\.shared-domain-dir" must belong to exactly one category/);
  });

  it("rejects contributions whose advertised role disagrees with import classification", () => {
    const catalog = mutableFixture(architectureDecisionCatalog);
    catalog.extensions["backend-integration"].nodes[0].role = "ui";
    expect(() => validateArchitectureCatalog(catalog)).toThrow(/does not match its infrastructure import boundary/);
    catalog.extensions["backend-integration"].nodes[0].role = "infrastructure";
    catalog.extensions["backend-integration"].nodes[0].path = "{infrastructure}/../ui";
    expect(() => validateArchitectureCatalog(catalog)).toThrow(/parent traversal/);
  });

  it("limits nodeId policy selectors to known nodes and review-only obligations", () => {
    const unknown = mutableFixture(architectureDecisionCatalog);
    unknown.policies["public-consumer-contract-review"].nodeIds = ["missing-node"];
    expect(() => validateArchitectureCatalog(unknown)).toThrow(/unknown reference "missing-node"/);

    const duplicate = mutableFixture(architectureDecisionCatalog);
    duplicate.policies["public-consumer-contract-review"].nodeIds!.push("feature.public-entry");
    expect(() => validateArchitectureCatalog(duplicate)).toThrow(/contains duplicate references/);

    const executable = mutableFixture(architectureDecisionCatalog);
    executable.policies["public-consumer-contract-review"].checks.push({ kind: "imports", rules: ["BOUNDARY-001"], description: "Executable check." });
    expect(() => validateArchitectureCatalog(executable)).toThrow(/nodeId selectors are limited to review-only policies/);
  });
  it("keeps module ownership distinct from structural role and records incoming impacts", () => {
    const reference = resolve({ extensions: { "backend-integration": true }, decisions: { "http-client": "feature" } });
    const modules = architectureDecisionCatalog.modules;
    expect(modules).toEqual(expect.objectContaining({
      application: expect.any(Object), transport: expect.any(Object), "backend-integration": expect.any(Object),
      "client-state": expect.any(Object), ui: expect.any(Object), "server-cache": expect.any(Object), composition: expect.any(Object),
    }));

    const apiContracts = architectureDecisionCatalog.decisions["api-contracts"];
    expect(apiContracts.module).toBe("backend-integration");
    expect(apiContracts.affects).toContain("backend-integration");
    const record = reference.decisionRecord.find(({ id }) => id === "http-client");
    expect(record).toMatchObject({ module: "transport", affectedModules: expect.arrayContaining(["backend-integration"]) });
    const moduleRecord = reference.moduleRecord.find(({ id }) => id === "transport");
    expect(moduleRecord).toMatchObject({ id: "transport", decisions: expect.arrayContaining(["http-client"]) });
    expect(reference.moduleRecord.find(({ id }) => id === "backend-integration")!.affectedBy).toContain("http-client");
    expect(reference.nodes.find(({ path }) => path === "src/features/orders/infrastructure/http")!.role).toBe("infrastructure");
  });

  it("allows one module to own several decisions and one decision to affect several modules", () => {
    const owned = Object.entries(architectureDecisionCatalog.decisions)
      .filter(([, definition]) => definition.module === "backend-integration").map(([id]) => id);
    expect(owned.length).toBeGreaterThan(1);
    const crossCutting = Object.entries(architectureDecisionCatalog.decisions)
      .filter(([, definition]) => (definition.affects ?? []).length > 1);
    expect(crossCutting.length).toBeGreaterThan(0);
    expect(crossCutting[0][1].affects).toEqual(expect.arrayContaining([crossCutting[0][1].module]));
  });

  it("resolves server cache only with backend integration and removes it on inherited opt-out", () => {
    expect(architectureDecisionCatalog.extensions["server-cache"]).toMatchObject({ module: "server-cache", requires: ["backend-integration"] });
    expect(() => normalizeArchitecture({ version: 2, extensions: { "server-cache": true } })).toThrow(/backend-integration/);
    expect(() => normalizeArchitecture({ version: 2, decisions: { "cache-invalidation": "events" } })).toThrow(/server-cache/);
    expect(() => normalizeArchitecture({ version: 2, features: { offline: { decisions: { "cache-invalidation": "events" } } } })).toThrow(/server-cache/);

    const architecture = {
      version: 2 as const,
      extensions: { "backend-integration": true, "server-cache": true },
      decisions: { "cache-invalidation": "events" },
      features: { offline: { extensions: { "backend-integration": false } } },
    };
    const online = createReferenceArchitecture({ architecture: normalizeArchitecture(architecture)!, featureName: "online", paths: { source: "src", features: "src/features", packages: null, tests: null } });
    const offline = createReferenceArchitecture({ architecture: normalizeArchitecture(architecture)!, featureName: "offline", paths: { source: "src", features: "src/features", packages: null, tests: null } });
    expect(online.extensionRecord.find(({ id }) => id === "server-cache")).toMatchObject({ enabled: true, module: "server-cache" });
    expect(offline.extensionRecord.find(({ id }) => id === "server-cache")).toMatchObject({ enabled: false, blockedBy: expect.arrayContaining(["backend-integration"]) });
    expect(offline.decisionRecord.find(({ id }) => id === "cache-invalidation")).toMatchObject({ active: false, value: "events" });
    expect(offline.nodes.some(({ path }) => path.includes("/api/cache"))).toBe(false);
    expect(online.nodes.some(({ path }) => path.includes("/api/cache"))).toBe(true);
  });

  it("validates catalog references and extension dependency cycles", () => {
    expect(() => validateArchitectureCatalog({ ...mutableFixture(architectureDecisionCatalog), decisions: {
      ...mutableFixture(architectureDecisionCatalog.decisions), misplaced: { ...mutableFixture(architectureDecisionCatalog.decisions["api-contracts"]), module: "missing-module" },
    } })).toThrow(/unknown reference "missing-module"/);
    const cyclic = mutableFixture(architectureDecisionCatalog);
    cyclic.extensions["backend-integration"].requires = ["server-cache"];
    expect(() => validateArchitectureCatalog(cyclic)).toThrow(/dependency cycle/);

    const unknownGenerationDependency = mutableFixture(architectureDecisionCatalog);
    unknownGenerationDependency.generationDependencies = [{
      when: { extension: "backend-integration", enabled: true, decision: "api-operations", value: "read-write" },
      requires: { nodeId: "feature.domain-model", owner: "feature" },
      message: "A synthetic dependency exercises catalog reference validation.",
    }];
    unknownGenerationDependency.generationDependencies[0].requires.nodeId = "missing.seed-node";
    expect(() => validateArchitectureCatalog(unknownGenerationDependency)).toThrow(/must reference a known seed node with matching ownership/);

    const unknownDependencyOption = mutableFixture(architectureDecisionCatalog);
    unknownDependencyOption.generationDependencies = [{
      when: { extension: "backend-integration", enabled: true, decision: "api-operations", value: "read-write" },
      requires: { nodeId: "feature.domain-model", owner: "feature" },
      message: "A synthetic dependency exercises catalog reference validation.",
    }];
    unknownDependencyOption.generationDependencies[0].when.value = "missing-option";
    expect(() => validateArchitectureCatalog(unknownDependencyOption)).toThrow(/unknown reference "missing-option"/);

    const wrongDependencyOwner = mutableFixture(architectureDecisionCatalog);
    wrongDependencyOwner.generationDependencies = [{
      when: { extension: "backend-integration", enabled: true, decision: "api-operations", value: "read-write" },
      requires: { nodeId: "feature.domain-model", owner: "feature" },
      message: "A synthetic dependency exercises catalog reference validation.",
    }];
    wrongDependencyOwner.generationDependencies[0].requires.owner = "repository";
    expect(() => validateArchitectureCatalog(wrongDependencyOwner)).toThrow(/must reference a known seed node with matching ownership/);
  });

  it("allows seed exclusion metadata only for optional independent areas and base files", () => {
    const catalog = mutableFixture(architectureDecisionCatalog);
    const contribution = catalog.extensions["backend-integration"].nodes[0];
    contribution.seedSelection = "area";
    contribution.presence = "optional";
    expect(() => validateArchitectureCatalog(catalog)).toThrow(/independent repository skeleton directory/);

    const invalidKind = mutableFixture(architectureDecisionCatalog);
    Object.assign(invalidKind.extensions["backend-integration"].nodes[0], { seedSelection: "unsupported" });
    expect(() => validateArchitectureCatalog(invalidKind)).toThrow(/seedSelection must be area or file/);

    const wrongKind = mutableFixture(architectureDecisionCatalog);
    wrongKind.decisions["use-case-organization"].options.flat.nodes[0].seedSelection = "file";
    expect(() => validateArchitectureCatalog(wrongKind)).toThrow(/file seedSelection requires an optional starter file/);

    const invalidPresence = mutableFixture(architectureDecisionCatalog);
    invalidPresence.extensions["backend-integration"].nodes[0].seedSelection = "file";
    invalidPresence.extensions["backend-integration"].nodes[0].presence = "required";
    expect(() => validateArchitectureCatalog(invalidPresence)).toThrow(/seedSelection requires optional presence/);
  });

  it("rejects contradictory module links, missing identities and unregistered executable coverage", () => {
    const mismatched = mutableFixture(architectureDecisionCatalog);
    mismatched.modules["backend-integration"].extension = "server-cache";
    expect(() => validateArchitectureCatalog(mismatched)).toThrow(/reference each other/);
    const wrongScope = mutableFixture(architectureDecisionCatalog);
    wrongScope.extensions["server-cache"].scope = "repository";
    expect(() => validateArchitectureCatalog(wrongScope)).toThrow(/share their scope/);
    const noIdentity = mutableFixture(architectureDecisionCatalog);
    Reflect.deleteProperty(noIdentity.modules.application, "identity");
    expect(() => validateArchitectureCatalog(noIdentity)).toThrow(/semantic icon and color/);
    const missingOptionIdentity = mutableFixture(architectureDecisionCatalog);
    Reflect.deleteProperty(missingOptionIdentity.decisions["cache-invalidation"].options.events, "identity");
    expect(() => validateArchitectureCatalog(missingOptionIdentity)).toThrow(/semantic icon and color/);
    const unknownRule = mutableFixture(architectureDecisionCatalog);
    unknownRule.policies["event-invalidation"].checks[0].rules = ["ARCH-999"];
    const ruleIds = Object.values(lintMessageRegistry).flatMap((category) => Object.values(category).map(({ code }) => code));
    expect(() => validateArchitectureCatalog(unknownRule, { ruleIds })).toThrow(/unregistered rule "ARCH-999"/);
  });

  it("removes dormant impacts, flows and cache policies after a feature opts out", () => {
    const architecture = { version: 2 as const,
      extensions: { "backend-integration": true, "server-cache": true },
      decisions: { "cache-invalidation": "events" },
      features: { offline: { extensions: { "backend-integration": false } } },
    };
    const offline = createReferenceArchitecture({ architecture, featureName: "offline" });
    expect(offline.flows).toEqual([]);
    expect(offline.policyBindings.map((policy) => policy.id)).not.toContain("event-invalidation");
    expect(offline.decisionRecord.find((decision) => decision.id === "cache-invalidation")!.affectedModules).toEqual([]);
    expect(offline.moduleRecord.find((module) => module.id === "server-cache")).toMatchObject({ enabled: false, paths: [] });
    expect(offline.decisionRecord.find((decision) => decision.id === "http-client")!.affectedModules).toEqual(["transport"]);
  });

  it("combines cache strategies with both API dimensions and application and transport choices", () => {
    for (const api of ["flat", "read-write"]) for (const contracts of ["colocated", "dto"]) for (const useCases of ["flat", "read-write"]) for (const http of ["shared", "feature"]) for (const cache of [null, "colocated", "events"]) {
      const reference = resolve({
        extensions: { "backend-integration": true, "server-cache": cache !== null },
        decisions: { "api-operations": api, "api-contracts": contracts, "use-case-organization": useCases, "http-client": http,
          ...(cache ? { "cache-invalidation": cache } : {}) },
      });
      const paths = new Set(reference.nodes.map((node) => node.path));
      expect(paths.size).toBe(reference.nodes.length);
      expect(paths.has("src/features/orders/application/events")).toBe(cache === "events");
      expect(paths.has("src/features/orders/infrastructure/api/dto")).toBe(contracts === "dto");
      expect(paths.has("src/features/orders/infrastructure/api/read")).toBe(api === "read-write");
      expect(reference.flows.some((flow) => flow.kind === "event")).toBe(cache === "events");
    }
  });

  it("updates extension choices immutably and clears dependent extensions and decisions", () => {
    const choices = {
      extensions: { "backend-integration": true, "server-cache": true },
      decisions: { "cache-invalidation": "events" },
    };
    const before = structuredClone(choices);
    expect(() => setArchitectureExtension({ extensions: {}, decisions: {} }, "server-cache", true)).toThrow(/requires enabled extension/);
    const next = setArchitectureExtension(choices, "backend-integration", false);
    expect(choices).toEqual(before);
    expect(next.extensions).toMatchObject({ "backend-integration": false, "server-cache": false });
    expect(next.decisions).not.toHaveProperty("cache-invalidation");
    const backend = setArchitectureExtension(next, "backend-integration", true);
    const cache = setArchitectureExtension(backend, "server-cache", true);
    expect(cache.decisions["cache-invalidation"]).toBe("colocated");
    expect(() => normalizeArchitecture({ version: 2, ...cache })).not.toThrow();
  });

  it("composes event invalidation nodes beneath their declared parents without collisions", () => {
    const reference = resolve({
      extensions: { "backend-integration": true, "server-cache": true },
      decisions: { "cache-invalidation": "events" },
    });
    const nodes = nodeMap(reference);
    for (const path of [
      "src/features/orders/application/events",
      "src/features/orders/composition/cache",
      "src/features/orders/infrastructure/api/cache",
      "src/features/orders/infrastructure/api/cache/invalidation",
    ]) expect(nodes.has(path), path).toBe(true);
    expect(nodes.size).toBe(reference.nodes.length);
    const parentChecks = reference.nodes.map(({ path }) => ({ path, parent: path.slice(0, path.lastIndexOf("/")) }))
      .filter(({ path }) => !["src", "src/features", "src/features/orders"].includes(path));
    expect(parentChecks.length).toBeGreaterThan(0);
    expect(parentChecks.map(({ path, parent }) => [path, nodes.has(parent)])).toEqual(parentChecks.map(({ path }) => [path, true]));
    expect(reference.flows).toEqual(expect.arrayContaining([expect.objectContaining({
      from: "application", via: "composition", to: "server-cache",
    })]));
  });

  it("binds selected policies only to registered checks and marks review as guidance", () => {
    const reference = resolve({ extensions: { "backend-integration": true, "server-cache": true }, decisions: { "cache-invalidation": "events" } });
    expect(reference.policyBindings.length).toBeGreaterThan(0);
    const registered = new Set(Object.values(lintMessageRegistry).flatMap((category) => Object.values(category).map(({ code }) => code)));
    const checks = reference.policyBindings.flatMap(({ checks: bindingChecks }) => bindingChecks.map((check) => ({
      kind: check.kind,
      rules: check.rules,
      registered: check.rules.map((rule) => registered.has(rule)),
    })));
    expect(checks.length).toBeGreaterThan(0);
    expect(checks.map(({ kind, rules, registered: registeredRules }) =>
      kind === "review" ? rules.length === 0 : rules.length > 0 && registeredRules.every(Boolean))).toEqual(checks.map(() => true));
    for (const binding of reference.policyBindings) {
      expect(binding.checks.length).toBeGreaterThan(0);
    }
    expect(reference.policyBindings.some(({ checks }) => checks.some(({ kind }) => kind === "review"))).toBe(true);
  });
});
