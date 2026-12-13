/*
 * @scenario-id monoatlas-analyzer-changes-application-architecture-plan
 * @targets package:analyzer
 * @scenario uses effective feature selections when the feature inherits its enabling extension
 * @flow Open a temporary repository → plan or apply the declared change → inspect files and recovery evidence.
 * @expect The analyzer reports the verified result: uses effective feature selections when the feature inherits its enabling extension
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";

import { readFixtureYaml } from "#tests/support/changes-documents.js";
import { libraryIntegrationCatalog, materializeArchitecture, materializeRepositoryConfig } from "@monoatlas/analyzer/architecture";
import { planRepositoryChange, validateRepositoryChangePlan } from "@monoatlas/analyzer/workspace";

import { generatedBrowserPackageContracts } from "../../../src/features/architecture/domain/generated-external-packages.js";

import type { ExplicitArchitecture } from "@monoatlas/analyzer/architecture";

const roots: string[] = [];

describe("generated browser package declarations", () => {
  it("uses effective feature selections when the feature inherits its enabling extension", () => {
    const architecture = materializeArchitecture({
      extensions: { "ui-state": true },
      decisions: { "ui-state-engine": "react" },
      features: { orders: { decisions: { "ui-state-engine": "zustand" } } },
    }, { featureNames: ["orders"] });

    if (!architecture) throw new Error("Missing feature architecture");
    Reflect.deleteProperty(architecture.features.orders.extensions, "ui-state");
    expect(architecture.features.orders.extensions["ui-state"]).toBeUndefined();
    expect(generatedBrowserPackageContracts(architecture).zustand).toEqual(expect.objectContaining({
      version: expect.any(String), entries: expect.objectContaining({ ".": expect.any(Object) }),
    }));
  });
});

function write(root: string, relative: string, contents: string) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-application-architecture-"));
  roots.push(root);
  const apps = [
    { id: "storefront", units: ["orders"] },
    { id: "admin", units: ["users"] },
  ];
  const workspaces = Object.fromEntries(apps.map(({ id }) => [id, {
    root: `apps/${id}`, manifest: `apps/${id}/package.json`,
  }]));
  const applications = Object.fromEntries(apps.map(({ id, units }) => [id, {
    workspaceId: id,
    profile: { id: "react-client", version: 1 },
    units,
    architecture: materializeArchitecture({}, { featureNames: units }),
    testing: null,
    scaffolding: null,
    rules: {},
  }]));
  const config = materializeRepositoryConfig({ workspaces, applications, packages: {}, unmanaged: {} }) as {
    applications: typeof applications; externalPackages: Record<string, { version: string; entries: Record<string, object> }>;
  };
  config.applications.storefront.architecture = materializeArchitecture({
    extensions: { "backend-integration": true, "server-cache": true, "ui-state": false, "global-styles": false },
    decisions: { "api-operations": "flat", "server-cache-library": "none" },
  }, { featureNames: ["orders"] });
  write(root, ".monoatlas/config.yaml", stringify(config));
  write(root, "package.json", `${JSON.stringify({ name: "fixture", private: true, type: "module", workspaces: ["apps/*"] }, null, 2)}\n`);
  for (const id of ["storefront", "admin"]) {
    const unit = id === "storefront" ? "orders" : "users";
    write(root, `apps/${id}/package.json`, `${JSON.stringify({ name: `@example/${id}`, private: true, type: "module" }, null, 2)}\n`);
    write(root, `apps/${id}/tsconfig.json`, `${JSON.stringify({ compilerOptions: { composite: true, jsx: "react-jsx" }, include: ["src"] }, null, 2)}\n`);
    write(root, `apps/${id}/src/app/main.tsx`, "export {};\n");
    write(root, `apps/${id}/src/main.tsx`, "export {};\n");
    write(root, `apps/${id}/src/features/${unit}/index.ts`, "export {};\n");
  }
  write(root, "apps/storefront/src/features/orders/infrastructure/api/orders-api.ts", "export const getOrders = () => [];\n");
  return { root, config };
}

const appScope = { kind: "application", applicationId: "storefront" };

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("application-scoped architecture change plans", () => {
  it("requires an explicit application selector even when only one app exists", () => {
    const { root } = fixture();
    expect(() => planRepositoryChange({ root, change: {
      kind: "configure-state", feature: "orders", extensions: { "ui-state": true },
    } })).toThrow(/scope.*applicationId/);
  });

  it("plans application-wide architecture configuration against only the selected app", () => {
    const { root } = fixture();
    const before = readFixtureYaml<{ applications: { admin: unknown } }>(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8"));
    const change = { kind: "configure-architecture", scope: appScope, extensions: { "global-styles": true } };
    const plan = planRepositoryChange({ root, change });
    expect(plan.change).toEqual(change);
    expect(plan.scope).toMatchObject({ kind: "application", application: "storefront", module: "application" });
    expect((plan.targetContract.applications.storefront.architecture as ExplicitArchitecture).extensions["global-styles"]).toBe(true);
    expect(plan.targetContract.applications.admin).toEqual(before.applications.admin);
    expect(plan.operations).toContainEqual(expect.objectContaining({
      kind: "create-file", path: "apps/storefront/src/shared/ui/styles/globals.css",
    }));
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "update-config", path: ".monoatlas/config.yaml" }));
    expect(validateRepositoryChangePlan({ root, plan })).toMatchObject({ valid: true, issues: [] });
  });

  it("projects feature state and library changes into one app and retains semantic work", () => {
    const { root } = fixture();
    const before = readFixtureYaml<{ applications: { admin: unknown } }>(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8"));
    const state = planRepositoryChange({ root, change: {
      kind: "configure-state", scope: appScope, feature: "orders", extensions: { "ui-state": true },
    } });
    expect(state.scope).toMatchObject({ kind: "application", application: "storefront", feature: "orders" });
    expect((state.targetContract.applications.storefront.architecture as ExplicitArchitecture).features.orders.extensions["ui-state"]).toBe(true);
    expect(state.targetContract.applications.admin).toEqual(before.applications.admin);
    expect(state.tasks.some(({ code }) => code.startsWith("state-") || code === "review-state-usage")).toBe(true);

    const library = planRepositoryChange({ root, change: {
      kind: "configure-library", scope: appScope, feature: "orders", decisions: { "server-cache-library": "tanstack-query" },
    } });
    expect((library.targetContract.applications.storefront.architecture as ExplicitArchitecture).features.orders.decisions["server-cache-library"])
      .toBe("tanstack-query");
    expect(library.targetContract.applications.admin).toEqual(before.applications.admin);
    expect(library.architectureReview!.libraryIntegration?.transitions).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "tanstack-query", after: true }),
    ]));
    expect(library.tasks.some(({ code }) => code === "install-dependencies")).toBe(true);
  });

  it("authors exact selected-library package contracts while preserving unrelated declarations", () => {
    const { root, config } = fixture();
    const version = libraryIntegrationCatalog.integrations["tanstack-query"].packages
      .find(({ name }) => name === "@tanstack/react-query")!.version;
    config.externalPackages = {
      "@tanstack/react-query": { version, entries: { "./custom": { capabilities: ["node"], kind: "runtime" } } },
      "@fixture/other": { version: "1.2.3", entries: { ".": { capabilities: ["browser"], kind: "runtime" } } },
    };
    write(root, ".monoatlas/config.yaml", stringify(config));
    const plan = planRepositoryChange({ root, change: {
      kind: "configure-library", scope: appScope, feature: "orders", decisions: { "server-cache-library": "tanstack-query" },
    } });
    const selectedPackage = plan.libraryIntegration!.manifests.flatMap(({ packages }) => packages ?? [])
      .find(({ name }) => name === "@tanstack/react-query");
    expect(selectedPackage).toMatchObject({ action: "add", declaration: { range: version } });
    expect(plan.targetContract.externalPackages!["@tanstack/react-query"]).toEqual({ version, entries: {
      "./custom": { capabilities: ["node"], kind: "runtime" },
      ".": { capabilities: ["browser"], kind: "runtime" },
    } });
    expect(plan.targetContract.externalPackages!["@fixture/other"]).toEqual(config.externalPackages["@fixture/other"]);
    expect(plan.targetContract.applications.admin).toEqual(config.applications.admin);
  });

  it("keeps conflicting authored package contracts and requires explicit review", () => {
    const { root, config } = fixture();
    const version = libraryIntegrationCatalog.integrations["tanstack-query"].packages
      .find(({ name }) => name === "@tanstack/react-query")!.version;
    config.externalPackages = {
      "@tanstack/react-query": { version: "0.0.1", entries: { ".": { capabilities: ["node"], kind: "runtime" } } },
    };
    write(root, ".monoatlas/config.yaml", stringify(config));
    const plan = planRepositoryChange({ root, change: {
      kind: "configure-library", scope: appScope, feature: "orders", decisions: { "server-cache-library": "tanstack-query" },
    } });
    expect(plan.tasks).toContainEqual(expect.objectContaining({ code: "external-package-contract-review", path: "externalPackages.@tanstack/react-query" }));
    expect(plan.targetContract.externalPackages!["@tanstack/react-query"]).toEqual(config.externalPackages["@tanstack/react-query"]);

    config.externalPackages["@tanstack/react-query"] = { version, entries: {
      ".": { capabilities: ["node"], kind: "runtime" },
    } };
    write(root, ".monoatlas/config.yaml", stringify(config));
    const entryConflict = planRepositoryChange({ root, change: {
      kind: "configure-library", scope: appScope, feature: "orders", decisions: { "server-cache-library": "tanstack-query" },
    } });
    expect(entryConflict.tasks).toContainEqual(expect.objectContaining({
      code: "external-package-contract-review", path: 'externalPackages.@tanstack/react-query.entries["."]',
    }));
    expect(entryConflict.targetContract.externalPackages!["@tanstack/react-query"].entries["."])
      .toEqual({ capabilities: ["node"], kind: "runtime" });
  });

  it("plans API organization and validates explicit assignments within the selected app", () => {
    const { root } = fixture();
    const change = {
      kind: "organize-api", scope: appScope, feature: "orders",
      decisions: { "api-operations": "read-write" },
    };
    const plan = planRepositoryChange({ root, change });
    expect(plan.scope).toMatchObject({ kind: "application", application: "storefront", feature: "orders" });
    expect(plan.operations).toContainEqual(expect.objectContaining({
      kind: "reorganize-file", path: "apps/storefront/src/features/orders/infrastructure/api/orders-api.ts",
    }));
    expect(plan.tasks.map(({ code }) => code)).toContain("classify-api-file");
    expect(validateRepositoryChangePlan({ root, plan })).toMatchObject({ valid: true, issues: [] });
  });

  it("plans the application-scoped ports-and-adapters transition through the same owner projection", () => {
    const { root } = fixture();
    const change = { kind: "configure-ports-and-adapters", scope: appScope, feature: "orders",
      extensions: { "ports-and-adapters": true } };
    const plan = planRepositoryChange({ root, change });
    expect(plan.change).toEqual(change);
    expect((plan.targetContract.applications.storefront.architecture as ExplicitArchitecture).features.orders.extensions["ports-and-adapters"]).toBe(true);
    expect(plan.scope).toMatchObject({ kind: "application", application: "storefront", feature: "orders" });
    expect(validateRepositoryChangePlan({ root, plan })).toMatchObject({ valid: true, issues: [] });
  });
});
