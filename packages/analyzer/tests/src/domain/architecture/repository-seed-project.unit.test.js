import { describe, expect, it } from "vitest";

import { createSeedDesign, createSeedProject } from "#src/composition/architecture.js";
import { createRepositorySeedProject } from "#src/composition/repository-seed.js";
import { createSystemSeedProject } from "#src/composition/system-seed.js";
import { renderPackageBlueprint } from "#src/domain/architecture/package-blueprints.js";
import { createRepositoryDesign } from "#src/domain/architecture/repository-design.js";
import { createSystemSeedDesign } from "#src/domain/architecture/system-seed.js";

import { repositoryModelConfig } from "../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

function workspace(config, id, root) {
  config.workspaces[id] = { root, manifest: root + "/package.json" };
}

describe("repository design seed project", () => {
  it("composes multiple clients, servers, and explicit package blueprints deterministically", () => {
    const config = repositoryModelConfig({
      apps: [
        { id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] },
        { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["billing"] },
      ],
      servers: [
        { id: "api", workspaceId: "api", root: "services/api", units: ["orders"] },
        { id: "worker", workspaceId: "worker", root: "services/worker", units: ["jobs"] },
      ],
      packages: [],
      unmanaged: [],
    });
    const blueprint = renderPackageBlueprint({
      name: "@example/contracts", blueprint: "contracts", distribution: "publishable", examples: false,
    });
    workspace(config, "contracts", "packages/contracts");
    config.packages.contracts = { workspaceId: "contracts", name: "@example/contracts", capabilities: blueprint.capabilities,
      contract: blueprint.contract, policy: blueprint.policy };
    config.applications.storefront.rules = {
      "TYPECHECK-001": { enabled: false, severity: "warning", options: {}, exceptions: ["apps/storefront/src/generated/**"] },
    };
    Object.assign(config.packages.contracts.policy, {
      enabled: false, allowedDependencies: ["@example/shared"], enforcePublicImports: false, typeLocality: true,
    });

    const design = createRepositoryDesign(config);
    const first = createRepositorySeedProject(design);
    const second = createRepositorySeedProject(design);
    const byPath = new Map(first.entries.map((entry) => [entry.path, entry]));
    expect(second).toEqual(first);
    expect(new Set(first.entries.map((entry) => entry.path)).size).toBe(first.entries.length);
    expect(first.architecture).toEqual({ profile: "repository-model" });
    expect(first.config).toEqual(config);
    expect(JSON.parse(byPath.get(".repoatlas/config.yaml").content)).toEqual(config);
    expect(first.entries.filter(({ path }) => path.endsWith(".repoatlas/AGENTS.md")).map(({ path }) => path))
      .toEqual([".repoatlas/AGENTS.md"]);
    expect(byPath.has("apps/storefront/src/app/main.ts")).toBe(true);
    expect(byPath.has("apps/admin/src/app/main.ts")).toBe(true);
    expect(byPath.has("services/api/src/app/bootstrap/main.ts")).toBe(true);
    expect(byPath.has("services/worker/src/app/bootstrap/main.ts")).toBe(true);
    expect(byPath.has("packages/contracts/src/index.ts")).toBe(true);
    expect(byPath.has("client/src/app/main.ts")).toBe(false);
    expect(JSON.parse(byPath.get("package.json").content).workspaces).toEqual([
      "apps/admin", "apps/storefront", "packages/contracts", "services/api", "services/worker",
    ]);
    expect(byPath.get("apps/storefront/src/app/main.ts").repositoryOwners).toContainEqual({
      kind: "application", id: "storefront", workspaceId: "storefront",
    });
    expect(JSON.parse(byPath.get(".repoatlas/config.yaml").content).applications.storefront.rules).toEqual(config.applications.storefront.rules);
    expect(JSON.parse(byPath.get(".repoatlas/config.yaml").content).packages.contracts.policy).toEqual(config.packages.contracts.policy);
    for (const entry of first.entries.filter((item) => item.kind === "file")) {
      expect(entry.contentFingerprint).toEqual(expect.any(String));
      expect(entry.contentFingerprint).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("emits the one-app seed directly as the current repository model", () => {
    const singleApp = createSeedProject(createSeedDesign());
    const source = JSON.parse(singleApp.entries.find((entry) => entry.path === ".repoatlas/config.yaml").content);
    expect(source).not.toHaveProperty("configVersion");
    expect(source).toMatchObject({ catalogVersion: 1,
      workspaces: { client: { root: "client", manifest: "client/package.json" } },
      applications: { client: { workspaceId: "client", profile: { id: "react-client", version: 1 }, units: ["example"] } },
      packages: {}, unmanaged: {},
    });
    expect(source.applications.client.scaffolding).toEqual({ version: 1,
      selection: { starters: true, excluded: [], examples: [] }, runtime: "react-vite" });

    const seed = createRepositorySeedProject(createRepositoryDesign(source));
    const byPath = new Map(seed.entries.map((entry) => [entry.path, entry]));
    expect(seed.config.applications.client.scaffolding).toEqual(source.applications.client.scaffolding);
    expect(byPath.has("client/src/app/main.ts")).toBe(true);
    expect(JSON.parse(byPath.get("client/package.json").content).scripts.build).toBe("tsc --noEmit && vite build");
    const rootTypes = JSON.parse(byPath.get("tsconfig.json").content);
    expect(rootTypes.compilerOptions).toMatchObject({ module: "NodeNext", moduleResolution: "NodeNext", jsx: "react-jsx" });
    expect(rootTypes.include).toContain("client/**/*.tsx");
    expect(JSON.parse(byPath.get(".repoatlas/tsconfig.eslint.json").content).extends).toBe("../tsconfig.json");

    const withoutStarters = structuredClone(source);
    withoutStarters.applications.client.scaffolding.selection.starters = false;
    const selected = createRepositorySeedProject(createRepositoryDesign(withoutStarters));
    const selectedEntries = new Map(selected.entries.map((entry) => [entry.path, entry]));
    expect(selected.config.applications.client.scaffolding.selection.starters).toBe(false);
    expect(selectedEntries.get("client/src/shared/ui/styles/globals.css").content).not.toMatch(/@import/);
  });

  it("rejects only package source-layout fields the selected renderer cannot emit", () => {
    const config = repositoryModelConfig({ apps: [], servers: [], packages: [
      { id: "contracts", workspaceId: "contracts", root: "packages/contracts", name: "@example/contracts", capabilities: ["browser", "node"] },
    ], unmanaged: [] });
    const blueprint = renderPackageBlueprint({ name: "@example/contracts", blueprint: "contracts", distribution: "publishable", examples: false });
    config.packages.contracts.contract = blueprint.contract;
    config.packages.contracts.policy.sourceEntrypoints = ["src/public.ts"];
    expect(() => createRepositorySeedProject(createRepositoryDesign(config))).toThrow(/policy\.sourceEntrypoints.*source layout conflicts/i);
  });

  it("rejects stale designs, unrenderable ownership, missing package contracts, and custom system contracts", () => {
    const config = repositoryModelConfig({ apps: [], servers: [], packages: [], unmanaged: [] });
    const design = createRepositoryDesign(config);
    expect(() => createRepositorySeedProject({ ...design, fingerprint: "stale" })).toThrow(/fingerprint|invalid-design/i);

    const dotToolPath = repositoryModelConfig({ apps: [], servers: [], packages: [], unmanaged: [] });
    dotToolPath.tooling.tools.knip.config = ".";
    expect(() => createRepositorySeedProject(createRepositoryDesign(dotToolPath)))
      .toThrow(/entry path "\." must be a normalized repository-relative path/i);

    const unmanaged = repositoryModelConfig({ apps: [], servers: [], packages: [], unmanaged: [
      { id: "misc", workspaceId: "misc", root: "misc", reason: "Outside the seed." },
    ] });
    expect(() => createRepositorySeedProject(createRepositoryDesign(unmanaged))).toThrow(/unmanaged\.misc.*no generator/i);

    const technical = repositoryModelConfig({ apps: [], servers: [], packages: [], unmanaged: [] });
    technical.workspaces.tools = { root: "tools", manifest: null };
    technical.technical = { tools: { workspaceId: "tools", language: "python", reason: "Repository automation." } };
    expect(() => createRepositorySeedProject(createRepositoryDesign(technical))).toThrow(/technical.tools.*no seed renderer/i);

    const packageWithoutContract = repositoryModelConfig({ apps: [], servers: [], packages: [
      { id: "domain", workspaceId: "domain", root: "packages/domain", name: "@example/domain", capabilities: ["node"] },
    ], unmanaged: [] });
    expect(() => createRepositorySeedProject(createRepositoryDesign(packageWithoutContract))).toThrow(/contract.*no safe generator/i);

    const system = createSystemSeedProject(createSystemSeedDesign()).config;
    const canonical = createRepositorySeedProject(createRepositoryDesign(system));
    expect(canonical.architecture).toEqual({ profile: "full-system", version: 1 });
    system.system.operations["create-note"].path = "/api/v1/notes/new";
    expect(() => createRepositorySeedProject(createRepositoryDesign(system))).toThrow(/custom system.*not generically renderable/i);
  });
});
