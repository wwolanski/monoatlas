/*
 * @scenario-id monoatlas-analyzer-changes-application-feature-plan
 * @targets package:analyzer
 * @scenario rejects unknown repository change kinds without invoking a second planner model
 * @flow Open a temporary repository → plan or apply the declared change → inspect files and recovery evidence.
 * @expect The analyzer reports the verified result: rejects unknown repository change kinds without invoking a second planner model
 */

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";

import { generatedBrowserPackageContracts } from "#src/features/architecture/domain/generated-external-packages.js";
import { makeSteps } from "#src/features/changes/infrastructure/workspace/change-execution.js";
import { createChangePlanningOperations } from "#src/features/changes/infrastructure/workspace/change-planning-operations.js";
import { syncWorkspace } from "#src/features/seed/composition/operations/sync-workspace.js";
import { readChangePlanConfig } from "#tests/support/change-plan-config.js";
import { readFixtureYaml } from "#tests/support/changes-documents.js";
import { linkWorkspaceNodeModules } from "#tests/support/link-workspace-node-modules.js";
import { analyzeRepository, applyRepositoryChangePlan } from "@monoatlas/analyzer";
import { authorRepositoryConfiguration, createRepositoryDesign, renderPackageBlueprint } from "@monoatlas/analyzer/architecture";
import { planRepositoryChange, recoverRepositoryChangePlan, seedWorkspace, validateRepositoryChangePlan } from "@monoatlas/analyzer/workspace";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

import type { ExplicitArchitecture } from "@monoatlas/analyzer/architecture";


const roots: string[] = [];

function write(root: string, relative: string, contents: string) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
}

function fixture({ apps = [{ id: "renderer", workspaceId: "renderer", root: "apps/renderer", units: ["orders"] }], packages = [], scaffolding }:
  Pick<NonNullable<Parameters<typeof repositoryModelConfig>[0]>, "apps" | "packages"> & { scaffolding?: Record<string, unknown> | null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-application-feature-"));
  roots.push(root);
  const config = repositoryModelConfig({ apps, servers: [], packages, unmanaged: [] });
  if (scaffolding !== undefined) config.applications[apps[0].id].scaffolding = scaffolding as typeof config.applications[typeof apps[number]["id"]]["scaffolding"];
  Object.assign(config, { externalPackages: generatedBrowserPackageContracts(config.applications[apps[0].id].architecture) });
  for (const pkg of packages) {
    const generated = renderPackageBlueprint({ name: pkg.name, blueprint: "browser", distribution: "source", examples: false });
    const { contract, capabilities, policy } = generated;
    Object.assign(config.packages[pkg.id], { contract, capabilities, policy });
  }
  const projects = [
    ...apps.map((app) => `${app.root}/tsconfig.json`),
    ...packages.map((pkg) => `${pkg.root}/tsconfig.json`),
  ].sort();
  config.tooling.paths.tsconfig = ".monoatlas/tsconfig.json";
  config.tooling.typescript.projects = projects;
  config.tooling.typescript.lintProject = null;
  config.tooling.typescript.manifest = ["apps/*/**/*.ts", "apps/*/**/*.tsx", "packages/*/**/*.ts", "packages/*/**/*.tsx"];
  config.tooling.tools.typecheck.projects = projects;
  seedWorkspace(root, { design: createRepositoryDesign(config) });
  write(root, ".monoatlas/tsconfig.json", `${JSON.stringify({ files: [], references: [] }, null, 2)}\n`);
  const appProject = {
    compilerOptions: {
      target: "ES2022", module: "ESNext", moduleResolution: "Bundler", jsx: "react-jsx",
      lib: ["ES2022", "DOM", "DOM.Iterable"], noEmit: true, strict: true, skipLibCheck: true,
      types: ["vite/client"], paths: { "@/*": ["./src/*"] },
    },
    include: ["src/**/*.ts", "src/**/*.tsx", "tests/**/*.ts", "tests/**/*.tsx"],
    exclude: ["node_modules/**", "dist/**"],
  };
  for (const app of apps) write(root, `${app.root}/tsconfig.json`, `${JSON.stringify(appProject, null, 2)}\n`);
  const packageTestPath = "packages/shared/tests/src/public-entry.unit.test.mjs";
  if (packages.length && fs.existsSync(path.join(root, packageTestPath))) {
    const contents = fs.readFileSync(path.join(root, packageTestPath), "utf8");
    write(root, packageTestPath, contents.replace(/;\n(import \* as entry)/, ";\n\n$1"));
  }
  linkWorkspaceNodeModules(root);
  return { root, config };
}

function request(applicationId = "renderer", feature = "billing") {
  return { kind: "add-feature", feature, scope: { kind: "application", applicationId } };
}

async function interruptAfterCreate(root: string, plan: { operations: { kind: string; path: string }[] }) {
  const file = plan.operations.find((operation) => operation.kind === "create-file");
  expect(file).toBeDefined();
  const apiEntry = fileURLToPath(new URL("../../../dist/index.js", import.meta.url));
  const script = `import fs from 'node:fs';
const original = fs.linkSync;
fs.linkSync = (from, to) => { const result = original(from, to); if (to.endsWith(${JSON.stringify(`/${file!.path}`)})) process.exit(71); return result; };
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

describe("application-scoped add-feature plans", () => {
  it("keeps a new feature minimal, adds no optional marker, and records active implementation work", () => {
    const { root, config } = fixture();
    config.applications.renderer.architecture.extensions["ports-and-adapters"] = true;
    config.applications.renderer.architecture.decisions["ports-and-adapters-layout"] = "flat";
    write(root, ".monoatlas/config.yaml", stringify(config));
    const plan = planRepositoryChange({ root, change: request() });
    const featureOperations = plan.operations.filter((operation) => operation.path.startsWith("apps/renderer/src/features/billing/"));

    expect(featureOperations.filter((operation) => operation.kind === "create-file").map(({ path: target }) => target))
      .toEqual(["apps/renderer/src/features/billing/index.ts"]);
    expect(featureOperations.some(({ path: target }) => target.includes("/application/ports") || target.includes("/infrastructure/adapters"))).toBe(false);
    expect(plan.tasks).toContainEqual(expect.objectContaining({
      code: "realize-extension",
      path: "apps/renderer/src/features/billing",
      automatic: false,
      message: expect.stringContaining("ports-and-adapters responsibility"),
    }));
  });

  it("preserves explicit starter choices for a new feature plan", () => {
    const { root } = fixture({ scaffolding: { version: 1, runtime: "react-vite", selection: { starters: true, excluded: [], examples: [] } } });
    const plan = planRepositoryChange({ root, change: request() });

    expect(plan.operations.some((operation) => operation.path === "apps/renderer/src/features/billing/domain/model.ts")).toBe(true);
    expect(plan.operations.some((operation) => operation.path.endsWith("/.gitkeep"))).toBe(false);
    expect(plan.tasks.filter((task) => task.code === "realize-extension")).toEqual([]);
  });

  it("keeps a minimal feature plan stable in a fresh Git checkout and does not restore optional branches on sync", () => {
    const { root } = fixture();
    const git = (cwd: string, args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
    git(root, ["init", "--quiet"]);
    git(root, ["config", "user.name", "MonoAtlas Test"]);
    git(root, ["config", "user.email", "monoatlas-test@example.invalid"]);
    git(root, ["add", "--all"]);
    git(root, ["commit", "--quiet", "-m", "initial server and client projects"]);

    const plan = planRepositoryChange({ root, change: request() });
    for (const step of makeSteps(root, plan)) {
      const target = path.join(root, step.path);
      if (step.kind === "create-directory") {
        fs.mkdirSync(target, { recursive: true });
      } else if (["create-file", "update-file", "update-config"].includes(step.kind)) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, step.after ?? "");
      } else {
        throw new Error(`Unexpected add-feature operation ${step.kind}.`);
      }
    }
    git(root, ["add", "--all"]);
    git(root, ["commit", "--quiet", "-m", "add minimal billing feature"]);

    const checkout = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-feature-checkout-"));
    roots.push(checkout);
    fs.rmSync(checkout, { recursive: true, force: true });
    git(os.tmpdir(), ["clone", "--quiet", root, checkout]);
    const trackedFeature = (directory: string) => git(directory, ["ls-files", "apps/renderer/src/features/billing"]).trim().split("\n").filter(Boolean);
    const expected = ["apps/renderer/src/features/billing/index.ts"];
    expect(trackedFeature(root)).toEqual(expected);
    expect(trackedFeature(checkout)).toEqual(expected);

    syncWorkspace(checkout);
    expect(fs.existsSync(path.join(checkout, "apps/renderer/src/features/billing/application/ports"))).toBe(false);
    expect(fs.existsSync(path.join(checkout, "apps/renderer/src/features/billing/ui/model"))).toBe(false);
    const secondSync = syncWorkspace(checkout);
    expect(secondSync.changes).toEqual([]);
    expect(trackedFeature(checkout)).toEqual(expected);
  });

  it("rejects unknown repository change kinds without invoking a second planner model", () => {
    const { root } = fixture();
    expect(() => planRepositoryChange({ root, change: { kind: "configure-unknown" } }))
      .toThrow(/Unsupported repository change kind: configure-unknown/);
  });

  it("requires an explicit application selector even when there is one React application", () => {
    const { root } = fixture();
    expect(() => planRepositoryChange({ root, change: { kind: "add-feature", feature: "billing" } }))
      .toThrow(/add-feature requires scope.*renderer/);
  });

  it("names the available applications when selection is ambiguous", () => {
    const { root } = fixture({ apps: [
      { id: "renderer", workspaceId: "renderer", root: "apps/renderer", units: ["orders"] },
      { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["users"] },
    ] });
    expect(() => planRepositoryChange({ root, change: { kind: "add-feature", feature: "billing" } }))
      .toThrow(/requires scope.*admin, renderer/);
  });

  it("rejects an application selector without the canonical applicationId field", () => {
    const { root } = fixture();
    expect(() => planRepositoryChange({ root, change: {
      kind: "add-feature", feature: "billing", scope: { kind: "application", application: "renderer" },
    } })).toThrow(/add-feature scope must be/);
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
    expect(plan.targetContract.applications.renderer).not.toHaveProperty("units");
    expect((plan.targetContract.applications.renderer.architecture as ExplicitArchitecture).features.billing).toBeDefined();
    expect(plan.targetContract.applications.admin).toEqual(untouched.admin);
    expect(plan.targetContract.packages.shared).toEqual(untouched.shared);
    expect(plan.operations.some((operation) => operation.path.startsWith("apps/renderer/src/features/billing/"))).toBe(true);
    expect(plan.operations.some((operation) => operation.path.startsWith("apps/admin/") || operation.path.startsWith("packages/shared/"))).toBe(false);

    const validation = validateRepositoryChangePlan({ root, plan });
    expect(validation).toMatchObject({ valid: true, issues: [] });
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const configBefore = fs.readFileSync(configPath, "utf8");
    const dryRun = await applyRepositoryChangePlan({ root, plan, dryRun: true });
    expect(dryRun).toMatchObject({ ok: true, status: "dry-run" });
    expect(fs.readFileSync(configPath, "utf8")).toBe(configBefore);

    const baseline = await analyzeRepository({ root, command: "check", write: () => {}, writeOutput: () => {} });
    expect(baseline.ok, JSON.stringify({ diagnostics: baseline.diagnostics, errors: baseline.errors, unknown: baseline.unknown }, null, 2)).toBe(true);
    expect(baseline.errors).toEqual([]);
    expect(baseline.unknown).toEqual([]);

    const applied = await applyRepositoryChangePlan({ root, plan });
    expect(applied.ok, JSON.stringify(applied, null, 2)).toBe(true);
    expect(applied.status).toBe("completed");
    expect(applied.verification).toMatchObject({ status: "passed", command: "check", errors: [] });
    expect((applied.verification.execution as { records: { status: string }[] }).records.filter(({ status }: { status: string }) => status === "unknown")).toEqual([]);
    const expectedDeadFiles = plan.operations.filter((operation) => operation.kind === "create-file" &&
      /^\s*\/\*\*[\s\S]*\*\/\s*$/.test(operation.contents!)).map(({ path }) => path).sort();
    expect((applied.verification.diagnostics as { ruleId: string; severity: string; location?: { file?: string } }[]).map(({ ruleId, severity, location }) => [ruleId, severity, location?.file]))
      .toEqual(expectedDeadFiles.map((file) => ["DEAD-001", "warning", file]));
    const persisted = readChangePlanConfig<{ applications: Record<string, { architecture: ExplicitArchitecture }>; packages: Record<string, unknown> }>(root);
    expect(persisted.applications.renderer).not.toHaveProperty("units");
    expect(persisted.applications.renderer.architecture.features.billing).toEqual((plan.targetContract.applications.renderer.architecture as ExplicitArchitecture).features.billing);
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
    expect(plan.architectureReview!.libraryIntegration!.manifests).toContainEqual(expect.objectContaining({
      path: "apps/renderer/package.json", update: true,
      packages: expect.arrayContaining([expect.objectContaining({ name: "zustand", action: "add" })]),
    }));
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "update-file", path: "apps/renderer/package.json",
      reason: expect.objectContaining({ code: "library-package-declarations" }) }));
    expect(plan.operations.some((operation) => operation.path === "package.json" || operation.path === "apps/admin/package.json")).toBe(false);
  });

  it("adds feature membership to the canonical owner map and patches its include with canonical review paths", () => {
    const { root, config } = fixture();
    const authored = authorRepositoryConfiguration(config);
    const { applications, ...rootConfiguration } = authored;
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), `# Canonical owner map stays included.\n${stringify(rootConfiguration)}applications: !include config/applications.yaml\n`);
    write(root, ".monoatlas/config/applications.yaml", `# React features belong to this owner.\n${JSON.stringify(applications, null, 2)}\n`);

    const plan = planRepositoryChange({ root, change: request("renderer", "billing") });

    expect(plan.blockers).toEqual([]);
    expect(plan.targetContract.applications.renderer).not.toHaveProperty("units");
    expect((plan.targetContract.applications.renderer.architecture as ExplicitArchitecture).features.billing).toBeDefined();
    expect(plan.monorepoChange!.configurationPaths).toContainEqual([
      "applications", "renderer", "architecture", "features", "billing",
    ]);
    expect(plan.architectureReview!.choices.explicit.every(({ field }: { field: string }) => !field.includes("applications.renderer.applications"))).toBe(true);
    expect(plan.architectureReview!.comparison.configurationChanges.every(({ path: field }) => !field.includes("applications.renderer.applications"))).toBe(true);
    expect(plan.architectureReview!.choices.explicit.some(({ field }: { field: string }) => field.startsWith("architecture.features.billing."))).toBe(true);

    const configStep = makeSteps(root, plan).find(({ path: target }) => target === ".monoatlas/config/applications.yaml");
    expect(configStep!.after!).toContain("# React features belong to this owner.");
    const updated = readFixtureYaml<Record<string, { architecture: ExplicitArchitecture }>>(configStep!.after!);
    expect(updated.renderer).not.toHaveProperty("units");
    expect(updated.renderer.architecture.features.billing).toBeDefined();
  });

  it("invalidates and refuses to apply a plan when selected application inputs change", async () => {
    const { root } = fixture();
    const plan = planRepositoryChange({ root, change: request() });
    write(root, "apps/renderer/package.json", `${JSON.stringify({ name: "@example/renderer", private: true, type: "module", changed: true }, null, 2)}\n`);
    const validation = validateRepositoryChangePlan({ root, plan });
    expect(validation.valid).toBe(false);
    expect(validation.issues.map(({ code }) => code)).toContain("files-changed");
    const applied = await applyRepositoryChangePlan({ root, plan });
    expect(applied).toMatchObject({ ok: false, status: "rejected", issues: [expect.objectContaining({ code: "files-changed" })] });
    expect(fs.existsSync(path.join(root, "apps/renderer/src/features/billing"))).toBe(false);
  });

  it("invalidates a plan when repository path selection rules change", () => {
    const { root } = fixture();
    const plan = planRepositoryChange({ root, change: request() });
    write(root, ".gitignore", "/apps/renderer/src/features/billing/\n");
    const validation = validateRepositoryChangePlan({ root, plan });
    expect(validation.valid).toBe(false);
    expect(validation.issues.map(({ code }) => code)).toContain("selection-changed");
  });

  it("rejects apply after tracked membership changes without changing file bytes", async () => {
    const { root } = fixture();
    execFileSync("git", ["init", "--quiet"], { cwd: root });
    write(root, "notes.txt", "same bytes\n");
    const plan = planRepositoryChange({ root, change: request() });
    execFileSync("git", ["add", "--force", "--", "notes.txt"], { cwd: root });
    const validation = validateRepositoryChangePlan({ root, plan });
    expect(validation.valid).toBe(false);
    expect(validation.issues.map(({ code }) => code)).toContain("selection-changed");
    const applied = await applyRepositoryChangePlan({ root, plan });
    expect(applied).toMatchObject({ ok: false, status: "rejected", issues: [expect.objectContaining({ code: "selection-changed" })] });
    expect(fs.existsSync(path.join(root, "apps/renderer/src/features/billing"))).toBe(false);
    const refreshed = planRepositoryChange({ root, change: request() });
    expect(validateRepositoryChangePlan({ root, plan: refreshed }).valid).toBe(true);
  });

  it("reports ignored predicted create targets and evaluates virtual ignore-file updates", () => {
    const { root } = fixture();
    write(root, ".gitignore", "/apps/renderer/src/features/billing/\n");
    const plan = planRepositoryChange({ root, change: request() });
    expect(plan.selectionEvidence?.targets).toContainEqual(expect.objectContaining({
      path: "apps/renderer/src/features/billing",
      automatic: true,
      exists: false,
      required: true,
      decision: expect.objectContaining({ visible: false, reason: "gitignore" }),
    }));

    const operations = createChangePlanningOperations();
    write(root, "move-source.ts", "export {};\n");
    const config = operations.loadConfigurationFiles(root).parsed as Parameters<typeof operations.observePlanSelection>[1];
    const preview = operations.observePlanSelection(root, config, config, [
      { kind: "update-file", path: ".gitignore", automatic: true, reason: { code: "fixture" }, contents: "/virtual-output.ts\n/moved-output.ts\n" },
      { kind: "create-file", path: "virtual-output.ts", automatic: true, reason: { code: "fixture" }, contents: "export {};\n" },
      { kind: "move-file", path: "move-source.ts", to: "moved-output.ts", automatic: true, reason: { code: "fixture" } },
    ]);
    expect(preview.digest).not.toBe(preview.currentDigest);
    expect(preview.targets).toContainEqual(expect.objectContaining({
      path: "virtual-output.ts",
      automatic: true,
      exists: false,
      required: true,
      decision: expect.objectContaining({ visible: false, reason: "gitignore" }),
    }));
    expect(preview.ruleFiles).toContain(".gitignore");
    expect(preview.targets.find(({ path: target }) => target === "virtual-output.ts")?.decision.rule?.path).toBe(".gitignore");
    expect(preview.targets).toContainEqual(expect.objectContaining({
      operation: "move-target",
      path: "moved-output.ts",
      automatic: true,
      exists: false,
      required: true,
      decision: expect.objectContaining({ visible: false, reason: "gitignore" }),
    }));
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
