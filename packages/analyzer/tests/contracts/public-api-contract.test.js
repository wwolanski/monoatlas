import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { analyzeRepository, applyRepositoryChangePlan, inspectRepositoryPath } from "@repoatlas/analyzer";
import { createConfig, loadConfig, readRepositoryConfig, resolveRepositoryConfig, validateExplicitRepositoryConfig,
  validateRepositoryConfigValues, validateRepositoryLayout } from "@repoatlas/analyzer/config";
import { createReferenceArchitecture, createSeedDesign, createSeedProject } from "@repoatlas/analyzer/architecture";
import { loadWorkspaceCustomization, planRepositoryChange, recoverRepositoryChangePlan, saveRepositoryChangePlan,
  seedWorkspace, syncWorkspace, validateRepositoryChangePlan } from "@repoatlas/analyzer/workspace";

const roots = [];
const repository = fileURLToPath(new URL("../../../../", import.meta.url));
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-m0-api-"));
  roots.push(root);
  return root;
}

function synchronous(value) {
  expect(typeof value?.then).not.toBe("function");
  return value;
}

describe("M0 public API contracts", () => {
  it("keeps every runtime export condition and recorded sync/async classification", () => {
    const child = spawnSync(process.execPath, ["scripts/restructuring/inventory.mjs", "--check"], {
      cwd: repository, encoding: "utf8", timeout: 20_000,
    });
    expect(child.error).toBeUndefined();
    expect(child.stderr).toBe("");
    expect(child.status, child.stdout).toBe(0);
    expect(child.stdout).toContain("Public export contracts match");
  });

  it("returns values synchronously from configuration, projections, inspection and workspace APIs", () => {
    const root = temporaryRoot();
    const drySeed = synchronous(seedWorkspace(root, { dryRun: true, selection: { starters: false } }));
    expect(drySeed.dryRun).toBe(true);
    expect(fs.readdirSync(root)).toEqual([]);
    synchronous(seedWorkspace(root, { selection: { starters: false } }));

    const state = synchronous(readRepositoryConfig(root));
    const config = synchronous(loadConfig(root));
    expect(config.root).toBe(root);
    synchronous(resolveRepositoryConfig(state.parsed, root));
    synchronous(validateExplicitRepositoryConfig(state.parsed));
    synchronous(validateRepositoryConfigValues(state.parsed));
    expect(synchronous(validateRepositoryLayout(config))).toEqual([]);
    expect(Array.isArray(synchronous(createConfig({ config })))).toBe(true);
    expect(synchronous(inspectRepositoryPath({ root, target: "client/src/features/example" })).apiVersion)
      .toBe("repoatlas.path-inspection/v1");

    const design = synchronous(createSeedDesign({ selection: { starters: false } }));
    expect(synchronous(createSeedProject(design)).apiVersion).toBe("repoatlas.seed-project/v1");
    expect(synchronous(createReferenceArchitecture()).nodes.length).toBeGreaterThan(0);
    expect(synchronous(syncWorkspace(root, { dryRun: true })).dryRun).toBe(true);
    const plan = synchronous(planRepositoryChange({ root, change: { kind: "add-feature", feature: "billing" } }));
    expect(synchronous(validateRepositoryChangePlan({ root, plan })).valid).toBe(true);
    synchronous(recoverRepositoryChangePlan({ root, plan, dryRun: true }));
    synchronous(saveRepositoryChangePlan({ root, plan, target: "reviewed-plan.json" }));
    expect(fs.existsSync(path.join(root, "reviewed-plan.json"))).toBe(true);
  });

  it("returns promises from analysis, the non-async apply wrapper and extension loading", async () => {
    const empty = temporaryRoot();
    const analysis = analyzeRepository({ root: empty });
    expect(typeof analysis.then).toBe("function");
    expect(await analysis).toMatchObject({ ok: false, errors: [expect.objectContaining({ stage: "configuration" })] });
    const extension = loadWorkspaceCustomization(empty);
    expect(typeof extension.then).toBe("function");
    expect(await extension).toHaveProperty("extension");

    const root = temporaryRoot();
    seedWorkspace(root, { selection: { starters: false } });
    const plan = planRepositoryChange({ root, change: { kind: "add-feature", feature: "billing" } });
    const application = applyRepositoryChangePlan({ root, plan, dryRun: true });
    expect(typeof application.then).toBe("function");
    expect(await application).toMatchObject({ dryRun: true });
    expect(fs.existsSync(path.join(root, "client/src/features/billing"))).toBe(false);
  });
});
