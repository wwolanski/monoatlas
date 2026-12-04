/*
 * @scenario-id repoatlas-analyzer-contracts-public-api-contract
 * @targets package:analyzer
 * @scenario preserves every M0 binding at its planned public destination
 * @flow Read the declared public contract → inspect or exercise the consumer-facing package boundary → compare its result.
 * @expect The analyzer reports the verified result: preserves every M0 binding at its planned public destination
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { analyzeRepository, applyRepositoryChangePlan, inspectRepositoryPath } from "@repoatlas/analyzer";
import { comparePolicyEffects, createReferenceArchitecture, createSeedDesign, createSeedProject,
  explainArchitectureControl, getArchitecturePolicyInspection, getArchitecturePolicyProjection,
  getRuleArchitectureMetadata, resolveArchitecturePolicyModel, previewArchitectureDecision,
  reconcileArchitectureDecision, resolveRuleApplications, compareRuleApplications } from "@repoatlas/analyzer/architecture";
import { loadConfig, readRepositoryConfig, resolveRepositoryConfig, validateExplicitRepositoryConfig,
  validateRepositoryConfigValues, validateRepositoryLayout } from "@repoatlas/analyzer/config";
import { createConfig } from "@repoatlas/analyzer/eslint";
import { loadWorkspaceCustomization, planRepositoryChange, recoverRepositoryChangePlan, saveRepositoryChangePlan,
  seedWorkspace, syncWorkspace, validateRepositoryChangePlan } from "@repoatlas/analyzer/workspace";

const roots = [];
const repository = fileURLToPath(new URL("../../../../..", import.meta.url));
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

describe("public API contracts", () => {
  it("preserves every M0 binding at its planned public destination", () => {
    const readInventory = (phase) => JSON.parse(fs.readFileSync(path.join(repository,
      `packages/analyzer/tests/fixtures/baselines/restructuring/analyzer-${phase}-inventory.json`), "utf8"));
    const baseline = readInventory("m0");
    const current = readInventory("m2").publicExports;
    for (const entry of baseline.publicExports) {
      for (const binding of entry.exports) {
        const target = current.find((candidate) => candidate.subpath === binding.targetSubpath &&
          !(candidate.conditions.length === 1 && candidate.conditions[0] === "browser"));
        expect(target?.exports.find(({ name }) => name === binding.name), `${entry.subpath}: ${binding.name}`)
          .toMatchObject({ name: binding.name, kind: binding.kind, callStyle: binding.callStyle });
      }
    }
  });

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
    expect(Array.isArray(synchronous(createConfig({ config, applicationId: "client" })))).toBe(true);
    expect(synchronous(inspectRepositoryPath({ root, target: "client/src/features/example" })).apiVersion)
      .toBe("repoatlas.repository-path-inspection/v1");

    const design = synchronous(createSeedDesign({ selection: { starters: false } }));
    expect(synchronous(createSeedProject(design)).apiVersion).toBe("repoatlas.seed-project/v1");
    const reference = synchronous(createReferenceArchitecture());
    expect(reference.nodes.length).toBeGreaterThan(0);
    const applications = synchronous(resolveRuleApplications({ references: [reference] }));
    expect(synchronous(compareRuleApplications(applications, applications)).enable).toEqual([]);
    expect(synchronous(previewArchitectureDecision({ architecture: {}, featureName: "example", decision: "ui-model", value: "directory" })))
      .toMatchObject({ apiVersion: "repoatlas.decision-preview/v1", execution: { status: "not-run" } });
    expect(synchronous(reconcileArchitectureDecision({ architecture: {}, featureName: "example", decision: "ui-model", value: "directory" })).status).toBe("ready");
    const policyModel = synchronous(resolveArchitecturePolicyModel({ references: [reference], nodes: reference.nodes }));
    expect(policyModel).toMatchObject({ apiVersion: "repoatlas.policy-model/v1", status: "ready" });
    const effect = policyModel.effects.find(({ definitionId }) => definitionId === "ui-local-state");
    expect(effect).toMatchObject({ label: expect.any(String), description: expect.any(String),
      projection: { support: "spatial" } });
    expect(effect.locations).toEqual(expect.arrayContaining([expect.objectContaining({ path: expect.any(String),
      nodeId: expect.any(String), permission: expect.any(String), presence: expect.any(String),
      conditions: expect.any(Array), reason: expect.any(String) })]));
    expect(synchronous(getArchitecturePolicyProjection(policyModel, { effectId: effect.instanceId })).status).toBe("ready");
    const effectLocation = effect.locations.find(({ permission, presence }) =>
      permission !== "out-of-scope" || presence !== "out-of-scope");
    const inspected = synchronous(getArchitecturePolicyInspection(policyModel, { path: effectLocation.path }));
    expect(inspected.apiVersion).toBe("repoatlas.policy-inspection/v1");
    const explanation = inspected.effects.find(({ effect: candidate }) => candidate.instanceId === effect.instanceId);
    expect(explanation).toMatchObject({ effect, evaluation: { permission: expect.any(String),
      presence: expect.any(String), conditions: expect.any(Array), reason: expect.any(String) }, execution: null });
    expect(explanation.coverage).toEqual(effect.checks.map(() => null));
    expect(synchronous(explainArchitectureControl(policyModel, { ruleId: effect.checks[0].rule,
      path: effectLocation.path })).execution).toBeNull();
    expect(synchronous(comparePolicyEffects(policyModel, policyModel))).toMatchObject({
      apiVersion: "repoatlas.policy-comparison/v1", status: "unchanged", semanticChange: false,
    });
    expect(getRuleArchitectureMetadata(effect.checks[0].rule)).toMatchObject({
      apiVersion: "repoatlas.rule-architecture-metadata/v3", projection: { support: expect.any(String) },
    });
    expect(synchronous(syncWorkspace(root, { dryRun: true })).dryRun).toBe(true);
    const plan = synchronous(planRepositoryChange({ root, change: { kind: "add-feature", scope: { kind: "application", applicationId: "client" }, feature: "billing" } }));
    expect(synchronous(validateRepositoryChangePlan({ root, plan })).valid).toBe(true);
    synchronous(recoverRepositoryChangePlan({ root, plan, dryRun: true }));
    synchronous(saveRepositoryChangePlan({ root, plan, target: "reviewed-plan.json" }));
    expect(fs.existsSync(path.join(root, "reviewed-plan.json"))).toBe(true);
  });

  it("returns promises from analysis, apply and extension loading", async () => {
    const empty = temporaryRoot();
    const analysis = analyzeRepository({ root: empty });
    expect(typeof analysis.then).toBe("function");
    expect(await analysis).toMatchObject({ ok: false, errors: [expect.objectContaining({ stage: "configuration" })] });
    const extension = loadWorkspaceCustomization(empty);
    expect(typeof extension.then).toBe("function");
    expect(await extension).toHaveProperty("extension");

    const root = temporaryRoot();
    seedWorkspace(root, { selection: { starters: false } });
    const plan = planRepositoryChange({ root, change: { kind: "add-feature", scope: { kind: "application", applicationId: "client" }, feature: "billing" } });
    const application = applyRepositoryChangePlan({ root, plan, dryRun: true });
    expect(typeof application.then).toBe("function");
    expect(await application).toMatchObject({ dryRun: true });
    expect(fs.existsSync(path.join(root, "client/src/features/billing"))).toBe(false);
  });
});
