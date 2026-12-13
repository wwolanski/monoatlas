/*
 * @scenario-id monoatlas-analyzer-workspace-library-integration-plan
 * @targets package:analyzer
 * @scenario plans declarations in both feature and application manifests without changing policies
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: plans declarations in both feature and application manifests without changing policies
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { readFixtureYaml, readManifest } from "#tests/support/changes-documents.js";
import { applyRepositoryChangePlan } from "@monoatlas/analyzer";
import { planRepositoryChange, recoverRepositoryChangePlan, seedWorkspace } from "@monoatlas/analyzer/workspace";

const roots: string[] = [];
const appScope = { kind: "application", applicationId: "client" };
function fixture(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-library-plan-"));
  roots.push(root);
  seedWorkspace(root, { featureName: "orders", applications: { client: { kind: "react-client", root: "client" } }, ...options });
  return root;
}
function writeJson(root: string, relative: string, value: unknown) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`);
}
const queryArchitecture = {
  extensions: { "backend-integration": true, "server-cache": true },
  decisions: { "server-cache-library": "tanstack-query" },
};

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("controlled library integration lifecycle", () => {
  it("plans declarations in both feature and application manifests without changing policies", async () => {
    const root = fixture();
    writeJson(root, "client/src/features/orders/package.json", { name: "orders-feature", dependencies: { existing: "^1.0.0" } });
    writeJson(root, "client/src/app/package.json", { name: "application", devDependencies: { tooling: "^2.0.0" } });
    const contract = readFixtureYaml<{ tooling: { rules: unknown }; rules?: unknown }>(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8"));
    const plan = planRepositoryChange({ root, change: {
      extensions: { "backend-integration": true, "server-cache": true },
      kind: "configure-library", scope: appScope, feature: "orders", decisions: { "server-cache-library": "tanstack-query" },
    } });

    expect(plan).toMatchObject({ status: "requires-work", blockers: [] });
    expect(plan.targetContract.tooling.rules).toEqual(contract.tooling.rules);
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "create-file", path: "client/src/shared/http/client.ts",
      reason: expect.objectContaining({ code: "activated-repository-requirement" }) }));
    const updates = plan.operations.filter((operation) => operation.kind === "update-file");
    expect(updates.map((operation) => operation.path).sort()).toEqual([
      "client/src/app/package.json", "client/src/features/orders/package.json",
    ]);
    for (const operation of updates) {
      const manifest = readManifest(operation.contents!);
      expect(manifest.dependencies["@tanstack/query-core"]).toBe("5.104.5");
      expect(manifest.dependencies["@tanstack/react-query"]).toBe("5.104.5");
    }
    expect(plan.libraryIntegration?.manifests.map(({ path: manifestPath }) => manifestPath).sort()).toEqual([
      "client/src/app/package.json", "client/src/features/orders/package.json",
    ]);
    expect(fs.existsSync(path.join(root, "node_modules"))).toBe(false);
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
    expect(fs.readFileSync(path.join(root, "client/src/shared/http/client.ts"), "utf8")).toContain("Configure technical HTTP transport");
    for (const manifestPath of ["client/src/app/package.json", "client/src/features/orders/package.json"]) {
      const savedManifest = readManifest(fs.readFileSync(path.join(root, manifestPath), "utf8"));
      expect(savedManifest.dependencies["@tanstack/query-core"]).toBe("5.104.5");
      expect(savedManifest.dependencies["@tanstack/react-query"]).toBe("5.104.5");
    }
    expect(readFixtureYaml(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).rules).toEqual(contract.rules);
    expect(fs.existsSync(path.join(root, "node_modules"))).toBe(false);
  });

  it("plans required architecture layers from the selected option when a layer directory is missing", () => {
    const root = fixture();
    const compositionPath = path.join(root, "client/src/features/orders/composition");
    fs.rmSync(compositionPath, { recursive: true, force: true });
    expect(fs.existsSync(compositionPath)).toBe(false);

    const plan = planRepositoryChange({ root, change: {
      kind: "configure-library", scope: appScope, feature: "orders", decisions: { "server-cache-library": "tanstack-query" },
    } });

    expect(plan.status).toBe("requires-work");
    expect(plan.operations).toContainEqual(expect.objectContaining({
      kind: "create-directory", path: "client/src/features/orders/composition", automatic: true,
    }));
  });

  it("plans an inherited integration when adding a feature with no explicit local override", async () => {
    const architecture = {
      ...queryArchitecture,
      features: { orders: { decisions: { "server-cache-library": "none" } } },
    };
    const root = fixture({ architecture, runtime: "react-vite" });
    writeJson(root, "client/package.json", { name: "application", private: true });

    const plan = planRepositoryChange({ root, change: { kind: "add-feature", scope: appScope, feature: "billing" } });

    expect(plan).toMatchObject({ status: "requires-work", blockers: [] });
    expect(plan.libraryIntegration?.transitions).toContainEqual(expect.objectContaining({
      id: "tanstack-query", before: false, after: true,
    }));
    expect(plan.libraryIntegration?.manifests).toContainEqual(expect.objectContaining({ path: "client/package.json", update: true }));
    expect(plan.operations).toContainEqual(expect.objectContaining({
      kind: "update-file", path: "client/package.json", reason: expect.objectContaining({ code: "library-package-declarations" }),
    }));
    const manifestUpdate = plan.operations.find((operation) => operation.path === "client/package.json");
    expect(readManifest(manifestUpdate!.contents!).dependencies).toMatchObject({
      "@tanstack/query-core": "5.104.5", "@tanstack/react-query": "5.104.5",
    });
    expect(plan.tasks.length).toBeGreaterThan(0);

    const dryRun = await applyRepositoryChangePlan({ root, plan, dryRun: true });
    expect(dryRun).toMatchObject({ ok: true, status: "dry-run", dryRun: true });
    expect(fs.existsSync(path.join(root, "client/src/features/billing"))).toBe(false);
    expect(readManifest(fs.readFileSync(path.join(root, "package.json"), "utf8"))).not.toHaveProperty("dependencies");

    const applied = await applyRepositoryChangePlan({ root, plan });
    expect(applied).toMatchObject({ ok: true, status: "requires-work", verification: { status: "not-run", tasks: plan.tasks } });
    expect(fs.existsSync(path.join(root, "client/src/features/billing"))).toBe(true);
    expect(readManifest(fs.readFileSync(path.join(root, "client/package.json"), "utf8")).dependencies).toMatchObject({
      "@tanstack/query-core": "5.104.5", "@tanstack/react-query": "5.104.5",
    });
  });

  it("preserves compatible manifest ranges and blocks incompatible declarations without replacing them", () => {
    const root = fixture();
    writeJson(root, "client/src/features/orders/package.json", { dependencies: {
      "@tanstack/query-core": "^5.10.0", "@tanstack/react-query": "~5.104.0",
    } });
    writeJson(root, "client/src/app/package.json", { dependencies: {
      "@tanstack/query-core": "^5.0.0", "@tanstack/react-query": "5.x",
    } });
    const request = { kind: "configure-library", scope: appScope, feature: "orders", decisions: { "server-cache-library": "tanstack-query" } };
    const compatible = planRepositoryChange({ root, change: request });
    expect(compatible.status).toBe("requires-work");
    expect(compatible.operations.filter((operation) => operation.reason?.code === "library-package-declarations")).toEqual([]);
    expect(compatible.libraryIntegration?.manifests.flatMap(({ packages }) => packages.map(({ action }) => action)))
      .toEqual(["preserve", "preserve", "preserve", "preserve"]);

    writeJson(root, "client/src/features/orders/package.json", { dependencies: { "@tanstack/query-core": "^4.0.0" } });
    const incompatible = planRepositoryChange({ root, change: request });
    expect(incompatible).toMatchObject({ status: "blocked", blockers: expect.arrayContaining([
      expect.objectContaining({ code: "dependency-declaration-conflict", path: "client/src/features/orders/package.json", package: "@tanstack/query-core" }),
    ]) });
    expect(readManifest(fs.readFileSync(path.join(root, "client/src/features/orders/package.json"), "utf8")))
      .toEqual({ dependencies: { "@tanstack/query-core": "^4.0.0" } });
  });

  it.each(["dependencies", "peerDependencies", "optionalDependencies", "devDependencies"])(
    "blocks a non-string package declaration in %s instead of treating it as missing",
    (field) => {
      const root = fixture();
      const manifestPath = "client/src/features/orders/package.json";
      const original = { [field]: { "@tanstack/query-core": { version: "5.104.5" } } };
      writeJson(root, manifestPath, original);

      const plan = planRepositoryChange({ root, change: {
        kind: "configure-library", scope: appScope, feature: "orders", decisions: { "server-cache-library": "tanstack-query" },
      } });

      expect(plan.status).toBe("blocked");
      expect(plan.blockers).toContainEqual(expect.objectContaining({
        code: "dependency-declaration-conflict", path: manifestPath, package: "@tanstack/query-core",
      }));
      expect(readManifest(fs.readFileSync(path.join(root, manifestPath), "utf8"))).toEqual(original);
      expect(plan.libraryIntegration?.manifests.flatMap(({ path: entryPath, packages }) =>
        packages.filter(({ name, action }) => entryPath === manifestPath && name === "@tanstack/query-core" && action === "blocked"))).toHaveLength(1);
    },
  );

  it("rejects apply when a planned package manifest changes after review", async () => {
    const root = fixture();
    writeJson(root, "client/src/features/orders/package.json", { name: "orders-feature" });
    const plan = planRepositoryChange({ root, change: {
      kind: "configure-library", scope: appScope, feature: "orders", decisions: { "server-cache-library": "tanstack-query" },
    } });
    writeJson(root, "client/src/features/orders/package.json", { name: "orders-feature", private: true });
    const result = await applyRepositoryChangePlan({ root, plan });
    expect(result.ok).toBe(false);
    expect(result.issues.some((entry: { code: string }) => ["files-changed", "plan-outdated"].includes(entry.code))).toBe(true);
    expect(readManifest(fs.readFileSync(path.join(root, "client/src/features/orders/package.json"), "utf8")))
      .toEqual({ name: "orders-feature", private: true });
  });

  it("retires only the selected seed example and retains its source for manual migration", async () => {
    const root = fixture({ runtime: "react-vite", architecture: queryArchitecture,
      selection: { examples: [{ id: "tanstack-query-orders", owner: "orders" }] } });
    const exampleSource = "client/src/features/orders/infrastructure/api/cache/_invalidate-orders.example.ts";
    const request = { kind: "configure-library", scope: appScope, feature: "orders", decisions: { "server-cache-library": "none" } };
    const plan = planRepositoryChange({ root, change: request });

    expect(plan.status).toBe("requires-work");
    expect(plan.targetContract.applications.client.scaffolding).toHaveProperty("selection.examples", []);
    expect(plan.tasks.some((task) => task.code === "migrate-library-import" && task.path === exampleSource)).toBe(true);
    expect(plan.operations.some((operation) => ["remove-file"].includes(operation.kind))).toBe(false);
    const result = await applyRepositoryChangePlan({ root, plan });
    expect(result).toMatchObject({ ok: true, status: "requires-work", verification: { status: "not-run" } });
    const savedConfig = readFixtureYaml<{ applications: { client: { scaffolding: unknown } } }>(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8"));
    expect(savedConfig.applications.client.scaffolding).toHaveProperty("selection.examples", []);
    expect(fs.existsSync(path.join(root, exampleSource))).toBe(true);
  });

  it("preserves requires-work status and semantic tasks across interrupted finalization and reapply", async () => {
    const root = fixture();
    const plan = planRepositoryChange({ root, change: {
      kind: "configure-library", scope: appScope, feature: "orders", decisions: { "server-cache-library": "tanstack-query" },
    } });
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
    const journalDirectory = path.join(root, ".monoatlas/changes");
    const receipt = fs.readdirSync(journalDirectory).find((entry) => entry !== "active.json");
    expect(receipt).toBeTruthy();
    fs.renameSync(path.join(journalDirectory, receipt!), path.join(journalDirectory, "active.json"));

    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({
      ok: true, status: "requires-work", verification: { status: "not-run", tasks: plan.tasks },
    });
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({
      ok: true, status: "requires-work", verification: { status: "not-run", tasks: plan.tasks },
    });
  });

  it("retains packages and source used by another feature when disabling one selection", async () => {
    const root = fixture({ featureNames: ["orders", "billing"], architecture: queryArchitecture });
    const ordersImport = "client/src/features/orders/application/orders-query.ts";
    const billingImport = "client/src/features/billing/application/billing-query.ts";
    fs.writeFileSync(path.join(root, ordersImport), 'import { useQuery } from "@tanstack/react-query";\nvoid useQuery;\n');
    fs.writeFileSync(path.join(root, billingImport), 'import { useQuery } from "@tanstack/react-query";\nvoid useQuery;\n');
    const plan = planRepositoryChange({ root, change: {
      kind: "configure-library", scope: appScope, feature: "orders", decisions: { "server-cache-library": "none" },
    } });

    expect(plan.status).toBe("requires-work");
    expect(plan.tasks).toContainEqual(expect.objectContaining({ code: "migrate-library-import", path: ordersImport, feature: "orders" }));
    expect(plan.tasks).not.toContainEqual(expect.objectContaining({ code: "migrate-library-import", path: billingImport }));
    expect(plan.tasks).toContainEqual(expect.objectContaining({ code: "retain-shared-library-dependencies", features: ["billing"] }));
    expect(plan.libraryIntegration?.manifests.flatMap(({ packages }) => packages)
      .every(({ requiredBy }) => requiredBy.includes("billing"))).toBe(true);
    expect(plan.operations.some((operation) => ["remove-file"].includes(operation.kind) ||
      operation.reason?.code === "library-package-declarations")).toBe(false);
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
    expect(fs.readFileSync(path.join(root, ordersImport), "utf8")).toContain("@tanstack/react-query");
    expect(fs.readFileSync(path.join(root, billingImport), "utf8")).toContain("@tanstack/react-query");
  });
});
