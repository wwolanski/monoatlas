/*
 * @scenario-id repoatlas-cli-api-migration
 * @targets package:cli
 * @scenario plans, validates, previews and applies explicit API file assignments through the CLI
 * @flow Invoke the RepoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: plans, validates, previews and applies explicit API file assignments through the CLI
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { seedWorkspace } from "@repoatlas/analyzer/workspace";
import { afterEach, describe, expect, it } from "vitest";

import { prepareReactPlatformFixture } from "../support/react-platform-fixture.js";

const roots = [];
const cli = fileURLToPath(new URL("../../bin/repoatlas.js", import.meta.url));
const source = (relative) => path.join("client", "src", "features", "orders", "infrastructure", "api", relative);

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-api-migration-cli-"));
  roots.push(root);
  seedWorkspace(root, {
    applications: { client: { kind: "react-client", root: "client" } },
    featureNames: ["orders", "billing"],
    architecture: {
      extensions: { "backend-integration": true },
      features: { orders: { decisions: { "api-operations": "flat" } } },
    },
  });
  prepareReactPlatformFixture(root, "client/src");
  fs.writeFileSync(path.join(root, "client/src/app/main.ts"), [
    'import { createElement } from "react";',
    'import { createRoot } from "react-dom/client";',
    'import "@/shared/ui/styles/globals.css";',
    "",
    'import { GreetingFeature } from "@migration/source/features/billing/index.js";',
    'createRoot(document.getElementById("root")!).render(createElement(GreetingFeature));',
    "",
  ].join("\n"));
  const rewriteSeededAliases = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) rewriteSeededAliases(absolute);
      else if (/\.(?:[cm]?[jt]sx?)$/.test(entry.name)) {
        fs.writeFileSync(absolute, fs.readFileSync(absolute, "utf8").replaceAll("@/", "@migration/source/"));
      }
    }
  };
  rewriteSeededAliases(path.join(root, "client/src"));
  rewriteSeededAliases(path.join(root, "client/tests"));

  const configPath = path.join(root, ".repoatlas/config.yaml");
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  // This migration fixture deliberately exercises a legacy colocated test.
  // Model the pre-adoption input explicitly; test-system adoption is a separate
  // migration, while this fixture verifies API moves and import rewriting.
  delete config.testingSystem;
  config.applications.client.testing = null;
  config.tooling.testing.roots = [{ path: "client/tests/src/features", ownership: "mirrored" }];
  config.applications.client.rules["BOUNDARY-007"] = { enabled: true, severity: null, options: { entrypoints: ["index.mjs", "index.ts"] }, exceptions: [] };
  config.tooling.alias = "@migration/source";
  fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);

  const applicationManifestPath = path.join(root, "client/package.json");
  const applicationManifest = JSON.parse(fs.readFileSync(applicationManifestPath, "utf8"));
  applicationManifest.name = "@migration/source";
  applicationManifest.exports = { "./*": "./src/*" };
  fs.writeFileSync(applicationManifestPath, `${JSON.stringify(applicationManifest, null, 2)}\n`);
  const tsconfigPath = path.join(root, "tsconfig.json");
  const tsconfig = JSON.parse(fs.readFileSync(tsconfigPath, "utf8"));
  tsconfig.compilerOptions.paths = { "@migration/source/*": ["./client/src/*"] };
  fs.writeFileSync(tsconfigPath, `${JSON.stringify(tsconfig, null, 2)}\n`);

  const feature = path.join(root, "client/src/features/orders");
  fs.rmSync(path.join(feature, "index.ts"));
  fs.writeFileSync(path.join(feature, "index.mjs"), [
    'export { loadOrder, saveOrder } from "@migration/source/features/orders/composition/feature.mjs";',
    "",
  ].join("\n"));
  fs.writeFileSync(path.join(root, "client/src/features/orders/composition/feature.mjs"), [
    'import { loadOrder as readOrder } from "@migration/source/features/orders/infrastructure/api/load.mjs";',
    'import { saveOrder as writeOrder } from "@migration/source/features/orders/infrastructure/api/save.mjs";',
    "export async function loadOrder(id) { return readOrder(String(id).trim()); }",
    "export function saveOrder(id) { return writeOrder(String(id).trim()); }",
    "",
  ].join("\n"));
  fs.writeFileSync(path.join(root, source("load.mjs")), "export const loadOrder = (id) => `order:${id}`;\n");
  fs.writeFileSync(path.join(root, source("shared.mjs")), "export const valueFor = (id) => `order:${id}`;\n");
  fs.writeFileSync(path.join(root, source("save.mjs")), "export const saveOrder = (id) => `saved:${id}`;\n");
  fs.writeFileSync(path.join(root, source("writer.mjs")), "export const saveOrder = (id) => `saved:${id}`;\n");
  fs.writeFileSync(path.join(root, source("order.types.ts")), "export interface Order { readonly id: string }\n");
  fs.writeFileSync(path.join(root, source("client.ts")), [
    'import type { Order } from "@migration/source/features/orders/infrastructure/api/order.types.js";',
    "export function orderId(order: Order): string { return order.id; }",
    "",
  ].join("\n"));
  fs.writeFileSync(path.join(root, source("load.ts")), [
    'import type { Order } from "@migration/source/features/orders/infrastructure/api/order.types.js";',
    'export const loadOrder = (order: Order): string => `order:${order.id}`;',
    'export const loadHelper = (): Promise<{ helper: boolean }> => import("@migration/source/features/orders/infrastructure/api/helper.js");',
    "",
  ].join("\n"));
  fs.writeFileSync(path.join(root, source("load.test.ts")), [
    'import { loadOrder } from "@migration/source/features/orders/infrastructure/api/load.js";',
    'import type { Order } from "@migration/source/features/orders/infrastructure/api/order.types.js";',
    "export const loadOrderTest = (order: Order): string => loadOrder(order);",
    "",
  ].join("\n"));
  fs.writeFileSync(path.join(root, source("helper.ts")), "export const helper = true;\n");
  return root;
}

function run(root, ...args) {
  return spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: "utf8", timeout: 30000, maxBuffer: 32 * 1024 * 1024 });
}

function snapshot(root) {
  return fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).map((entry) =>
    [entry.name, entry.isSymbolicLink() ? `symlink:${fs.readlinkSync(path.join(root, entry.name))}` : entry.isDirectory() ? snapshot(path.join(root, entry.name)) : fs.readFileSync(path.join(root, entry.name))]);
}

function publicBehavior(root) {
  const entry = path.join(root, "client/src/features/orders/index.mjs");
  return spawnSync(process.execPath, ["--input-type=module", "-e", [
    `const api = await import(${JSON.stringify(pathToFileURL(entry).href)});`,
    "console.log(JSON.stringify([await api.loadOrder(7), api.saveOrder(7)]));",
  ].join(" ")], { cwd: root, encoding: "utf8" });
}

const request = {
  kind: "organize-api",
  scope: { kind: "application", applicationId: "client" },
  feature: "orders",
  decisions: { "api-operations": "read-write" },
  moves: [
    { from: source("load.mjs"), to: source("read/load.mjs") },
    { from: source("shared.mjs"), to: source("read/shared/value.mjs") },
    { from: source("order.types.ts"), to: source("read/order.types.ts") },
    { from: source("load.test.ts"), to: source("read/test/load.test.ts") },
    { from: source("load.ts"), to: source("read/load.ts") },
    { from: source("helper.ts"), to: source("read/helper.ts") },
    { from: source("save.mjs"), to: source("write/save.mjs") },
    { from: source("writer.mjs"), to: source("write/writer.mjs") },
  ],
};

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { force: true, recursive: true })));

describe("CLI API migration", () => {
  // This scenario starts several real CLI processes and a full analysis; allow coverage instrumentation overhead.
  it("plans, validates, previews and applies explicit API file assignments through the CLI", () => {
    const root = fixture();
    const initialBehavior = publicBehavior(root);
    expect(initialBehavior.status, initialBehavior.stderr).toBe(0);
    expect(initialBehavior.stdout.trim()).toBe('["order:7","saved:7"]');
    const billing = path.join(root, "client/src/features/billing");
    const billingBefore = snapshot(billing);
    const manifestsBefore = ["package.json", "client/package.json", "tsconfig.json"].map((name) => [name, fs.readFileSync(path.join(root, name))]);
    fs.writeFileSync(path.join(root, "request.json"), JSON.stringify(request));

    const planned = run(root, "plan", "request.json", "--save", "migration.json", "--full");
    expect(planned.status, planned.stdout).toBe(0);
    expect(planned.stderr).toBe("");
    const plan = JSON.parse(planned.stdout);
    expect(plan.status).toBe("reviewable");
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "move-file", path: source("load.mjs"), to: source("read/load.mjs"), automatic: true }));
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "move-file", path: source("save.mjs"), to: source("write/save.mjs"), automatic: true }));
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "update-file", path: source("client.ts"), automatic: true }));
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "update-file", path: "client/src/features/orders/composition/feature.mjs", automatic: true }));
    expect(plan.impact.imports).toContainEqual(expect.objectContaining({
      path: "client/src/features/orders/index.mjs",
      specifier: "@migration/source/features/orders/composition/feature.mjs",
    }));
    expect(plan.operations.find(({ kind, path: file }) => kind === "move-file" && file === source("load.ts")).contents)
      .toContain("@migration/source/features/orders/infrastructure/api/read/order.types.js");
    expect(plan.operations.find(({ kind, path: file }) => kind === "move-file" && file === source("load.ts")).contents)
      .toContain("@migration/source/features/orders/infrastructure/api/read/helper.js");

    const validated = run(root, "validate-plan", "migration.json");
    expect(validated.status).toBe(0);
    expect(JSON.parse(validated.stdout)).toMatchObject({ apiVersion: "repoatlas.plan-validation/v1", valid: true });

    const beforePreview = snapshot(root);
    const preview = run(root, "apply", "migration.json", "--dry-run", "--full");
    expect(preview.status).toBe(0);
    expect(JSON.parse(preview.stdout)).toMatchObject({ apiVersion: "repoatlas.plan-application/v1", ok: true, dryRun: true });
    expect(snapshot(root)).toEqual(beforePreview);

    const applied = run(root, "apply", "migration.json", "--full");
    expect(applied.status, applied.stdout).toBe(0);
    expect(JSON.parse(applied.stdout)).toMatchObject({ apiVersion: "repoatlas.plan-application/v1", ok: true, dryRun: false });
    expect(publicBehavior(root).status).toBe(0);
    expect(publicBehavior(root).stdout.trim()).toBe('["order:7","saved:7"]');
    expect(fs.readFileSync(path.join(root, source("read/load.ts")), "utf8")).toContain("@migration/source/features/orders/infrastructure/api/read/order.types.js");
    expect(fs.readFileSync(path.join(root, source("read/test/load.test.ts")), "utf8")).toContain("@migration/source/features/orders/infrastructure/api/read/load.js");
    expect(fs.readFileSync(path.join(root, source("client.ts")), "utf8")).toContain("@migration/source/features/orders/infrastructure/api/read/order.types.js");
    expect(fs.readFileSync(path.join(root, "client/src/features/orders/index.mjs"), "utf8")).toContain("@migration/source/features/orders/composition/feature.mjs");
    expect(snapshot(billing)).toEqual(billingBefore);
    for (const [name, bytes] of manifestsBefore) expect(fs.readFileSync(path.join(root, name))).toEqual(bytes);

    const inspected = run(root, "inspect", "client/src/features/orders/infrastructure/api/read", "--format", "json", "--full");
    expect(inspected.status).toBe(0);
    expect(JSON.parse(inspected.stdout)).toMatchObject({ apiVersion: "repoatlas.repository-path-inspection/v1", status: "declared" });
    const checked = run(root, "check", "--format", "json", "--full");
    expect(checked.status).toBe(0);
    expect(JSON.parse(checked.stdout)).toMatchObject({ apiVersion: "repoatlas.analysis/v2", command: "check" });
  }, 60000);

  it.each(["ambiguous-import", "destination-collision"])("blocks %s without writing", (scenario) => {
    const root = fixture();
    if (scenario === "ambiguous-import") {
      fs.writeFileSync(path.join(root, source("order.types.js")), "export const conflicting = true;\n");
    } else {
      fs.mkdirSync(path.join(root, source("read")), { recursive: true });
      fs.writeFileSync(path.join(root, source("read/load.mjs")), "export const existing = true;\n");
    }
    fs.writeFileSync(path.join(root, "request.json"), JSON.stringify(request));
    const before = snapshot(root);
    const planned = run(root, "plan", "request.json", "--full");
    expect(planned.status).toBe(1);
    expect(JSON.parse(planned.stdout).status).toBe("blocked");
    expect(snapshot(root)).toEqual(before);
  });

  it("rejects edited and stale plans with failing statuses before writing", () => {
    const root = fixture();
    fs.writeFileSync(path.join(root, "request.json"), JSON.stringify(request));
    const planned = run(root, "plan", "request.json", "--save", "migration.json");
    expect(planned.status, planned.stdout).toBe(0);
    const planPath = path.join(root, "migration.json");
    const originalPlan = fs.readFileSync(planPath);
    const modified = JSON.parse(originalPlan.toString("utf8"));
    modified.description = "edited after review";
    fs.writeFileSync(planPath, JSON.stringify(modified));
    const beforeModifiedApply = snapshot(root);
    const edited = run(root, "apply", "migration.json");
    expect(edited.status).toBe(1);
    expect(JSON.parse(edited.stdout).issues).toContainEqual(expect.objectContaining({ code: "plan-modified" }));
    expect(snapshot(root)).toEqual(beforeModifiedApply);

    fs.writeFileSync(planPath, originalPlan);
    fs.appendFileSync(path.join(root, source("load.mjs")), "// changed after planning\n");
    const beforeStaleApply = snapshot(root);
    const stale = run(root, "apply", "migration.json");
    expect(stale.status).toBe(1);
    expect(JSON.parse(stale.stdout).ok).toBe(false);
    expect(snapshot(root)).toEqual(beforeStaleApply);
  }, 30000);
});
