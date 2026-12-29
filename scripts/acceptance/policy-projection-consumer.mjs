import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { packageArchive } from "./package-archive.mjs";
import { loadSeedConfiguration } from "./fixtures/seeded-configuration.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-policy-consumer-"));
const consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
fs.mkdirSync(consumer);
let passed = false;

function run(executable, args, cwd = consumer) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 180_000,
    env: { ...process.env, CI: "1", NO_COLOR: "1" },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${executable} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

function synchronous(value, label) {
  assert.notEqual(typeof value?.then, "function", `${label} must be synchronous`);
  return value;
}

try {
  fs.writeFileSync(path.join(consumer, "package.json"), JSON.stringify({ name: "packed-policy-consumer", private: true, type: "module" }));
  const { filename: tarball } = packageArchive("analyzer", scratch);
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), tarball]);

  const consumerRequire = createRequire(path.join(consumer, "package.json"));
  const architectureEntry = consumerRequire.resolve("@monoatlas/analyzer/architecture");
  const expectedEntry = path.join(consumer, "node_modules/@monoatlas/analyzer/dist/public/architecture.js");
  assert.equal(architectureEntry, expectedEntry, "the test must load the installed tarball without workspace aliases");
  const architecture = await import(pathToFileURL(architectureEntry).href);
  const configApi = consumerRequire("@monoatlas/analyzer/config");
  const sample = architecture.exploreArchitecture({ featureName: "orders" });
  const withCache = architecture.changeExploration(sample, { kind: "extension", id: "server-cache", value: true });
  assert.equal(withCache.controls.find(({ id }) => id === "backend-integration").enabled, true);
  assert.ok(architecture.compareExplorations(sample, withCache).added.includes("src/features/orders/infrastructure/api/cache"));
  assert.equal(architecture.getRoleGuide("domain").label, "Domain");
  assert.ok(architecture.getRuleGuide().some(({ code }) => code === "BOUNDARY-001"));
  const decisions = (localState) => ({
    "ui-hooks": "directory",
    "ui-local-state": localState,
  });
  const beforeReference = synchronous(architecture.createReferenceArchitecture({
    featureName: "orders", architecture: { decisions: decisions("components") },
  }), "createReferenceArchitecture(before)");
  const afterReference = synchronous(architecture.createReferenceArchitecture({
    featureName: "orders", architecture: { decisions: decisions("components-and-hooks") },
  }), "createReferenceArchitecture(after)");
  const tree = (reference) => reference.nodes.map(({ path: nodePath, rules }) => ({ path: nodePath, rules }));
  assert.deepEqual(tree(beforeReference), tree(afterReference), "local-state choice must preserve the declared tree and rule IDs");

  const model = (reference) => synchronous(architecture.resolveArchitecturePolicyModel({ references: [reference] }), "resolveArchitecturePolicyModel");
  const before = model(beforeReference);
  const after = model(afterReference);
  const localEffect = (value) => value.effects.find(({ definitionId }) => definitionId === "ui-local-state");
  const hookStateEffect = (value) => value.effects.find(({ definitionId }) => definitionId === "ui-hook-local-state");
  assert.deepEqual(localEffect(before).checks.map(({ rule }) => rule), ["STATE-011"]);
  assert.deepEqual(localEffect(after).checks.map(({ rule }) => rule), ["STATE-011"]);
  assert.equal(localEffect(before).applicability, "applicable", "STATE-011 remains active for the same UI responsibility under components-only");
  assert.equal(localEffect(after).applicability, "applicable", "STATE-011 remains active for the same UI responsibility when presentation hooks may own state");
  assert.deepEqual(hookStateEffect(before).checks.map(({ rule }) => rule), ["STATE-012"]);
  assert.deepEqual(hookStateEffect(after).checks.map(({ rule }) => rule), ["STATE-012"]);
  assert.equal(hookStateEffect(before).applicability, "applicable", "components-only activates the separate hook-state prohibition");
  assert.equal(hookStateEffect(after).applicability, "out-of-scope", "allowing presentation-hook state deactivates only STATE-012");
  assert.deepEqual(localEffect(before).parameters, localEffect(after).parameters, "STATE-011 parameters stay independent of the hook-state prohibition");
  assert.equal(Object.hasOwn(localEffect(before).parameters, "mode"), false);

  const projection = (value) => synchronous(architecture.getArchitecturePolicyProjection(value, { effectId: "ui-local-state" }), "getArchitecturePolicyProjection");
  const beforeProjection = projection(before);
  const afterProjection = projection(after);
  assert.deepEqual(beforeProjection.nodes.map(({ path: nodePath }) => nodePath), afterProjection.nodes.map(({ path: nodePath }) => nodePath));
  const featureNode = (uiRole) => beforeReference.nodes.find((node) => node.owner === "orders" && node.uiRole === uiRole);
  const componentPath = featureNode("components").path;
  const hookPath = featureNode("hooks").path;
  const inspectComponent = (value) => synchronous(architecture.getArchitecturePolicyInspection(value, { path: componentPath, kind: "directory" }), "getArchitecturePolicyInspection");
  const componentInspectionBefore = inspectComponent(before);
  const componentInspectionAfter = inspectComponent(after);
  const localEffectFromInspection = (inspection) => inspection.effects.find(({ effect }) => effect.definitionId === "ui-local-state");
  assert.equal(localEffectFromInspection(componentInspectionBefore).effect.applicability, "applicable",
    "the same components directory keeps the STATE-011 responsibility under components-only");
  assert.equal(localEffectFromInspection(componentInspectionAfter).effect.applicability, "applicable",
    "the same components directory keeps the STATE-011 responsibility when presentation hooks may own state");
  const inspectHook = (value) => synchronous(architecture.getArchitecturePolicyInspection(value, { path: hookPath, kind: "directory" }), "getArchitecturePolicyInspection");
  const hookInspectionBefore = inspectHook(before);
  const hookInspectionAfter = inspectHook(after);
  const hookEffectFromInspection = (inspection) => inspection.effects.find(({ effect }) => effect.definitionId === "ui-hook-local-state");
  assert.equal(hookEffectFromInspection(hookInspectionBefore).effect.applicability, "applicable");
  assert.equal(hookEffectFromInspection(hookInspectionAfter), undefined,
    "the hook-specific inspection entry disappears when STATE-012 is out of scope");
  const comparison = synchronous(architecture.comparePolicyEffects(before, after), "comparePolicyEffects");
  const localDifference = comparison.changes.find(({ definitionId }) => definitionId === "ui-local-state");
  const hookDifference = comparison.changes.find(({ definitionId }) => definitionId === "ui-hook-local-state");
  assert.equal(localDifference?.semanticChange ?? false, false, "STATE-011 has no semantic change when only the hook-state prohibition changes");
  assert.equal(hookDifference.semanticChange, true, "the independent STATE-012 effect records the activation change");
  assert.ok(hookDifference.changed.some((field) => ["parameters", "conditions", "origins"].includes(field)),
    "the independent STATE-012 effect records the policy decision that activates or deactivates it");

  const { createConfig } = await import(pathToFileURL(consumerRequire.resolve("@monoatlas/analyzer/eslint")).href);
  const { ESLint } = await import(pathToFileURL(consumerRequire.resolve("eslint")).href);
  const snippet = 'import { useState } from "react";\nexport function useOrderState() { const [value] = useState(""); return value; }\n';
  const lintPolicy = async (localState) => {
    const seed = architecture.createSeedProject(architecture.createSeedDesign({
      featureNames: ["orders"], architecture: { decisions: decisions(localState) },
    }));
    const root = path.join(scratch, `lint-${localState}`);
    fs.mkdirSync(root);
    for (const entry of seed.entries.filter(({ path: entryPath, kind }) => kind === "file" && entryPath.startsWith(".monoatlas/config"))) {
      const filename = path.join(root, entry.path);
      fs.mkdirSync(path.dirname(filename), { recursive: true });
      fs.writeFileSync(filename, entry.content);
    }
    const config = { ...loadSeedConfiguration(configApi, root).parsed, root };
    const eslint = new ESLint({ cwd: root, overrideConfig: createConfig({ config }), overrideConfigFile: true });
    const filePath = path.join(root, "client/src/features/orders/ui/hooks/use-order-state.js");
    const [result] = await eslint.lintText(snippet, { filePath });
    assert.equal(result.fatalErrorCount, 0, "both policy variants must parse and execute successfully");
    return result.messages.filter(({ ruleId }) => ruleId === "local/state-012");
  };
  const beforeLint = await lintPolicy("components");
  const afterLint = await lintPolicy("components-and-hooks");
  assert.equal(beforeLint.length, 1,
    `the checker must reject hook-local state under components-only policy: ${JSON.stringify(beforeLint)}`);
  assert.equal(beforeLint[0].messageId, "violation");
  assert.deepEqual(afterLint, [], "the same hook-local state must pass when hooks are allowed");
  assert.equal(beforeProjection.status, afterProjection.status, "policy projection should remain spatially available in both configurations");

  const withState = (subscriptions) => architecture.createReferenceArchitecture({
    featureName: "orders",
    architecture: {
      extensions: { "client-state": true },
      decisions: {
        "state-engine": "zustand",
        "state-binding": "hooks",
        "state-access": "actions",
        "state-subscriptions": subscriptions,
      },
    },
  });
  const selectedModel = model(withState("selected"));
  const atomicModel = model(withState("atomic"));
  const subscriptions = (value) => value.effects.find(({ definitionId, owner }) =>
    definitionId === "client-state-subscriptions" && owner === "orders");
  assert.ok(Object.values(subscriptions(selectedModel).parameters).includes("selected"));
  assert.ok(Object.values(subscriptions(atomicModel).parameters).includes("atomic"));
  const subscriptionDifference = synchronous(architecture.comparePolicyEffects(selectedModel, atomicModel), "comparePolicyEffects(state)")
    .changes.find(({ definitionId, owner }) => definitionId === "client-state-subscriptions" && owner === "orders");
  assert.equal(subscriptionDifference.semanticChange, true, "subscription strategy changes must remain visible through the public projection contract");

  const hookInspection = hookInspectionBefore;
  const explained = hookEffectFromInspection(hookInspection);
  assert.equal(explained.execution, null, "a static policy inspection must not invent execution evidence");
  assert.ok(explained.coverage.every((entry) => entry === null), "missing checker evidence must stay unknown");
  const hookStateControl = hookInspection.controls.find(({ ruleId }) => ruleId === "STATE-012");
  assert.ok(hookStateControl, "the public inspection should link the hook-specific effect to STATE-012");
  assert.ok(hookStateControl.effects.every(({ execution, coverage }) => execution === null && coverage.every((entry) => entry === null)),
    "linked control explanations must preserve absent execution evidence");
  const explanation = synchronous(architecture.explainArchitectureControl(before, {
    path: hookPath, kind: "directory", ruleId: "STATE-012",
  }), "explainArchitectureControl");
  assert.equal(explanation.status, "available");
  assert.equal(explanation.execution, null);
  const choicePreview = synchronous(architecture.previewArchitectureDecision({ architecture: { decisions: decisions("components") },
    featureName: "orders", decision: "ui-local-state", value: "components-and-hooks" }), "previewArchitectureDecision");
  assert.ok(choicePreview.candidateModel.applications.some(({ ruleId, owner, applicability }) =>
    ruleId === "STATE-012" && owner === "orders" && applicability === "out-of-scope"), "candidate observations retain inactive checks for the unified list");
  assert.ok(choicePreview.candidateModel.effects.some(({ definitionId }) => definitionId === "ui-hook-local-state"));
  assert.deepEqual(choicePreview.applications.unresolved, [], "known activation changes are not duplicated as unresolved runtime context");
  for (const value of [before, after, beforeProjection, afterProjection, comparison, componentInspectionBefore, componentInspectionAfter, hookInspectionBefore, hookInspectionAfter, explanation, choicePreview]) {
    assert.deepEqual(JSON.parse(JSON.stringify(value)), value, "packed public results must round-trip through JSON");
  }

  const browserProbe = `
    import assert from "node:assert/strict";
    import { registerHooks } from "node:module";
    registerHooks({ resolve(specifier, context, next) {
      if (/^(node:|eslint|typescript|knip|ajv)/.test(specifier)) throw new Error("Forbidden browser dependency: " + specifier);
      return next(specifier, context);
    } });
    const api = await import("@monoatlas/analyzer/architecture");
    const { lintMessageRegistry } = await import("@monoatlas/analyzer/registry");
    assert.match(import.meta.resolve("@monoatlas/analyzer/registry"), /registry-browser\\.js$/);
    const reference = api.createReferenceArchitecture({ featureName: "orders" });
    const model = api.resolveArchitecturePolicyModel({ references: [reference] });
    assert.equal(api.getArchitecturePolicyProjection(model, { effectId: "ui-local-state" }).status, "ready");
    const hookPath = reference.nodes.find(({ owner, uiRole }) => owner === "orders" && uiRole === "hooks").path;
    const inspection = api.getArchitecturePolicyInspection(model, { path: hookPath, kind: "directory" });
    const hookEffect = inspection.effects.find(({ effect }) => effect.definitionId === "ui-hook-local-state");
    assert.deepEqual(hookEffect.effect.checks.map(({ rule }) => rule), ["STATE-012"]);
    assert.deepEqual(inspection.effects.find(({ effect }) => effect.definitionId === "ui-local-state").effect.checks.map(({ rule }) => rule), ["STATE-011"]);
    assert.equal(api.comparePolicyEffects(model, model).status, "unchanged");
    const message = Object.values(lintMessageRegistry.architecture).find(({ code }) => code === "STATE-012");
    assert.equal(typeof message?.summary, "string");
    process.stdout.write(JSON.stringify({ code: message.code, summary: message.summary }));
  `;
  const browserResult = JSON.parse(run(process.execPath, ["--conditions=browser", "--input-type=module", "--eval", browserProbe]));
  assert.equal(browserResult.code, "STATE-012");
  console.log("PASS packed analyzer public architecture reads, policy projections, and browser registry consumer contract");
  passed = true;
} finally {
  if (process.env.MONOATLAS_ACCEPTANCE_KEEP === "1" || !passed) console.log(`Consumer and evidence retained at ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
