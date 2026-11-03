import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { applyRepositoryChangePlan } from "@repoatlas/analyzer";
import { planRepositoryChange, recoverRepositoryChangePlan, validateRepositoryChangePlan } from "@repoatlas/analyzer/workspace";
import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots = [];

function write(root, relative, contents) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
}

function fixture({ apps = [{ id: "renderer", workspaceId: "renderer", root: "apps/renderer", units: ["orders"] }], packages = [] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-v2-feature-"));
  roots.push(root);
  const config = repositoryModelConfig({ apps, servers: [], packages, unmanaged: [] });
  write(root, ".repoatlas/config.yaml", stringify(config));
  write(root, "package.json", `${JSON.stringify({ name: "fixture", private: true, type: "module", packageManager: "npm@10.0.0",
    workspaces: ["apps/*", "packages/*"], scripts: {} }, null, 2)}\n`);
  write(root, "tsconfig.json", `${JSON.stringify({ files: [], references: apps.map(({ root: appRoot }) => ({ path: appRoot })) }, null, 2)}\n`);
  for (const app of apps) {
    write(root, `${app.root}/package.json`, `${JSON.stringify({ name: `@example/${app.id}`, private: true, type: "module" }, null, 2)}\n`);
    write(root, `${app.root}/tsconfig.json`, `${JSON.stringify({ compilerOptions: { composite: true, jsx: "react-jsx" }, include: ["src"] }, null, 2)}\n`);
    write(root, `${app.root}/src/app/main.ts`, "export {};\n");
    write(root, `${app.root}/src/shared/ui/styles/globals.css`, "/* app styles */\n");
    write(root, `${app.root}/src/main.tsx`, "export {};\n");
    fs.mkdirSync(path.join(root, app.root, "src/features"), { recursive: true });
  }
  for (const pkg of packages) {
    write(root, `${pkg.root}/package.json`, `${JSON.stringify({ name: pkg.name, private: true, type: "module" }, null, 2)}\n`);
    write(root, `${pkg.root}/tsconfig.json`, `${JSON.stringify({ compilerOptions: { composite: true }, include: ["src"] }, null, 2)}\n`);
    write(root, `${pkg.root}/src/index.ts`, "export {};\n");
  }
  return { root, config };
}

function request(applicationId = "renderer", feature = "billing") {
  return { kind: "add-feature", feature, scope: { kind: "application", applicationId } };
}

async function interruptAfterCreate(root, plan) {
  const file = plan.operations.find((operation) => operation.kind === "create-file");
  expect(file).toBeDefined();
  const apiEntry = fileURLToPath(new URL("../../src/public/index.js", import.meta.url));
  const script = `import fs from 'node:fs';
const original = fs.linkSync;
fs.linkSync = (from, to) => { const result = original(from, to); if (to.endsWith(${JSON.stringify(`/${file.path}`)})) process.exit(71); return result; };
const api = await import(${JSON.stringify(pathToFileURL(apiEntry).href)});
await api.applyRepositoryChangePlan({ root: ${JSON.stringify(root)}, plan: ${JSON.stringify(plan)} });`;
  const child = spawn(process.execPath, ["--input-type=module"], { stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.end(script);
  let stderr = "";
  child.stderr.on("data", (data) => { stderr += data; });
  const exit = await new Promise((resolve, reject) => { child.on("error", reject); child.on("exit", resolve); });
  expect(stderr).toBe("");
  expect(exit).toBe(71);
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("v2 application add-feature plans", () => {
  it("requires an explicit application selector even when there is one React application", () => {
    const { root } = fixture();
    expect(() => planRepositoryChange({ root, change: { kind: "add-feature", feature: "billing" } }))
      .toThrow(/v2 add-feature requires scope.*renderer/);
  });

  it("names the available applications when selection is ambiguous", () => {
    const { root } = fixture({ apps: [
      { id: "renderer", workspaceId: "renderer", root: "apps/renderer", units: ["orders"] },
      { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["users"] },
    ] });
    expect(() => planRepositoryChange({ root, change: { kind: "add-feature", feature: "billing" } }))
      .toThrow(/requires scope.*admin, renderer/);
  });

  it("rejects the v1 selector spelling in a v2 add-feature request", () => {
    const { root } = fixture();
    expect(() => planRepositoryChange({ root, change: {
      kind: "add-feature", feature: "billing", scope: { kind: "application", application: "renderer" },
    } })).toThrow(/v2 add-feature scope must be/);
  });

  it("plans, validates, dry-runs, applies and recovers a selected feature without changing siblings or packages", async () => {
    const { root } = fixture({ apps: [
      { id: "renderer", workspaceId: "renderer", root: "apps/renderer", units: ["orders"] },
      { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["users"] },
    ], packages: [{ id: "shared", workspaceId: "shared", root: "packages/shared", name: "@example/shared", capabilities: ["browser", "node"] }] });
    const change = request();
    const plan = planRepositoryChange({ root, change });
    const untouched = {
      admin: structuredClone(plan.targetContract.applications.admin),
      shared: structuredClone(plan.targetContract.packages.shared),
    };
    expect(plan).toMatchObject({ change, scope: { kind: "application", application: "renderer", module: "feature", path: "apps/renderer/src/features/billing" } });
    expect(plan.blockers).toEqual([]);
    expect(plan.targetContract.applications.renderer.units).toContain("billing");
    expect(plan.targetContract.applications.renderer.architecture.features.billing).toBeDefined();
    expect(plan.targetContract.applications.admin).toEqual(untouched.admin);
    expect(plan.targetContract.packages.shared).toEqual(untouched.shared);
    expect(plan.operations.some((operation) => operation.path.startsWith("apps/renderer/src/features/billing/"))).toBe(true);
    expect(plan.operations.some((operation) => operation.path.startsWith("apps/admin/") || operation.path.startsWith("packages/shared/"))).toBe(false);

    const validation = validateRepositoryChangePlan({ root, plan });
    expect(validation).toMatchObject({ valid: true, issues: [] });
    const configPath = path.join(root, ".repoatlas/config.yaml");
    const configBefore = fs.readFileSync(configPath, "utf8");
    const dryRun = await applyRepositoryChangePlan({ root, plan, dryRun: true });
    expect(dryRun).toMatchObject({ ok: true, status: "dry-run" });
    expect(fs.readFileSync(configPath, "utf8")).toBe(configBefore);

    const applied = await applyRepositoryChangePlan({ root, plan });
    expect(applied.ok).toBe(true);
    const persisted = parse(fs.readFileSync(configPath, "utf8"));
    expect(persisted.applications.renderer.units).toContain("billing");
    expect(persisted.applications.renderer.architecture.features.billing).toEqual(plan.targetContract.applications.renderer.architecture.features.billing);
    expect(persisted.applications.admin).toEqual(untouched.admin);
    expect(persisted.packages.shared).toEqual(untouched.shared);
    expect(fs.existsSync(path.join(root, "apps/renderer/src/features/billing"))).toBe(true);
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true });
  });

  it("declares a selected feature library in the selected application's manifest", () => {
    const { root } = fixture({ apps: [
      { id: "renderer", workspaceId: "renderer", root: "apps/renderer", units: ["orders"] },
      { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["users"] },
    ] });
    const plan = planRepositoryChange({ root, change: { ...request(), decisions: { "ui-state-engine": "zustand" } } });
    expect(plan.architectureReview.libraryIntegration.manifests).toContainEqual(expect.objectContaining({
      path: "apps/renderer/package.json", update: true,
      packages: expect.arrayContaining([expect.objectContaining({ name: "zustand", action: "add" })]),
    }));
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "update-file", path: "apps/renderer/package.json",
      reason: expect.objectContaining({ code: "library-package-declarations" }) }));
    expect(plan.operations.some((operation) => operation.path === "package.json" || operation.path === "apps/admin/package.json")).toBe(false);
  });

  it("invalidates and refuses to apply a plan when selected application inputs change", async () => {
    const { root } = fixture();
    const plan = planRepositoryChange({ root, change: request() });
    write(root, "apps/renderer/src/main.tsx", "export const changed = true;\n");
    const validation = validateRepositoryChangePlan({ root, plan });
    expect(validation.valid).toBe(false);
    expect(validation.issues.map(({ code }) => code)).toContain("files-changed");
    const applied = await applyRepositoryChangePlan({ root, plan });
    expect(applied).toMatchObject({ ok: false, status: "rejected", issues: [expect.objectContaining({ code: "files-changed" })] });
    expect(fs.existsSync(path.join(root, "apps/renderer/src/features/billing"))).toBe(false);
  });

  it("rolls back an interrupted feature application and rejects a modified recovery plan", async () => {
    const { root } = fixture();
    const plan = planRepositoryChange({ root, change: request() });
    await interruptAfterCreate(root, plan);
    const recovered = recoverRepositoryChangePlan({ root, plan });
    expect(recovered).toMatchObject({ ok: true, status: "rolled-back", issues: [] });
    expect(fs.existsSync(path.join(root, "apps/renderer/src/features/billing"))).toBe(false);
    const changed = { ...plan, id: "sha256:tampered" };
    expect(recoverRepositoryChangePlan({ root, plan: changed })).toMatchObject({ ok: false, status: "rejected" });
  });
});
