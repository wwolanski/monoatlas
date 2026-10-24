import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-policy-consumer-"));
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
  const packed = JSON.parse(run(npm, ["pack", "--json", "--pack-destination", scratch], path.join(repository, "packages/analyzer")));
  const tarball = path.join(scratch, packed[0].filename);
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.REPOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), tarball]);

  const consumerRequire = createRequire(path.join(consumer, "package.json"));
  const architectureEntry = consumerRequire.resolve("@repoatlas/analyzer/architecture");
  const expectedEntry = path.join(consumer, "node_modules/@repoatlas/analyzer/src/public/architecture.js");
  assert.equal(architectureEntry, expectedEntry, "the test must load the installed tarball without workspace aliases");
  const architecture = await import(pathToFileURL(architectureEntry).href);
  const decisions = (localState) => ({
    "ui-hooks": "colocated",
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
  assert.deepEqual(localEffect(before).checks.map(({ rule }) => rule), ["ARCH-032"]);
  assert.deepEqual(localEffect(after).checks.map(({ rule }) => rule), ["ARCH-032"]);
  assert.equal(localEffect(before).parameters.mode, "components");
  assert.equal(localEffect(after).parameters.mode, "components-and-hooks");

  const projection = (value) => synchronous(architecture.getArchitecturePolicyProjection(value, { effectId: "ui-local-state" }), "getArchitecturePolicyProjection");
  const beforeProjection = projection(before);
  const afterProjection = projection(after);
  assert.deepEqual(beforeProjection.nodes.map(({ path: nodePath }) => nodePath), afterProjection.nodes.map(({ path: nodePath }) => nodePath));
  const componentsPath = beforeReference.nodes.find(({ uiRole }) => uiRole === "components").path;
  const inspectHook = (value) => synchronous(architecture.getArchitecturePolicyInspection(value, { path: componentsPath, kind: "directory" }), "getArchitecturePolicyInspection");
  const conditionIds = (inspection) => inspection.effects.find(({ effect }) => effect.definitionId === "ui-local-state").evaluation.conditions.map(({ id }) => id);
  assert.ok(conditionIds(inspectHook(before)).includes("component-function"));
  assert.ok(conditionIds(inspectHook(after)).includes("component-or-presentation-hook-function"));
  const comparison = synchronous(architecture.comparePolicyEffects(before, after), "comparePolicyEffects");
  const localDifference = comparison.changes.find(({ definitionId }) => definitionId === "ui-local-state");
  assert.equal(localDifference.semanticChange, true);
  assert.ok(localDifference.changed.includes("parameters"));
  assert.ok(localDifference.changed.includes("conditions"));

  const { createConfig } = await import(pathToFileURL(consumerRequire.resolve("@repoatlas/analyzer/eslint")).href);
  const { ESLint } = await import(pathToFileURL(consumerRequire.resolve("eslint")).href);
  const snippet = 'import { useState } from "react";\nexport function useOrderState() { const [value] = useState(""); return value; }\n';
  const lintPolicy = async (localState) => {
    const seed = architecture.createSeedProject(architecture.createSeedDesign({
      featureNames: ["orders"], architecture: { decisions: decisions(localState) },
    }));
    const configEntry = seed.entries.find(({ path: entryPath }) => entryPath === ".repoatlas/config.yaml");
    assert.ok(configEntry?.content, "the generated seed must include its resolved repository configuration");
    const root = path.join(scratch, `lint-${localState}`);
    fs.mkdirSync(root);
    const config = { ...JSON.parse(configEntry.content), root };
    const eslint = new ESLint({ cwd: root, overrideConfig: createConfig({ config }), overrideConfigFile: true });
    const filePath = path.join(root, "client/src/features/orders/ui/components/use-order-state.js");
    const [result] = await eslint.lintText(snippet, { filePath });
    assert.equal(result.fatalErrorCount, 0, "both policy variants must parse and execute successfully");
    return result.messages.filter(({ ruleId }) => ruleId === "local/ui-local-state");
  };
  const beforeLint = await lintPolicy("components");
  const afterLint = await lintPolicy("components-and-hooks");
  assert.equal(beforeLint.length, 1, "the checker must reject hook-local state under components-only policy");
  assert.equal(beforeLint[0].messageId, "boundary");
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

  const hookInspection = inspectHook(after);
  const explained = hookInspection.effects.find(({ effect }) => effect.definitionId === "ui-local-state");
  assert.equal(explained.execution, null, "a static policy inspection must not invent execution evidence");
  assert.ok(explained.coverage.every((entry) => entry === null), "missing checker evidence must stay unknown");
  const localStateControl = hookInspection.controls.find(({ ruleId }) => ruleId === "ARCH-032");
  assert.ok(localStateControl, "the public inspection should link the effect to its checker");
  assert.ok(localStateControl.effects.every(({ execution, coverage }) => execution === null && coverage.every((entry) => entry === null)),
    "linked control explanations must preserve absent execution evidence");
  const explanation = synchronous(architecture.explainArchitectureControl(after, {
    path: componentsPath, kind: "directory", ruleId: "ARCH-032",
  }), "explainArchitectureControl");
  assert.equal(explanation.status, "available");
  assert.equal(explanation.execution, null);
  for (const value of [before, after, beforeProjection, afterProjection, comparison, hookInspection, explanation]) {
    assert.deepEqual(JSON.parse(JSON.stringify(value)), value, "packed public results must round-trip through JSON");
  }

  const browserProbe = `
    import assert from "node:assert/strict";
    import { registerHooks } from "node:module";
    registerHooks({ resolve(specifier, context, next) {
      if (/^(node:|eslint|typescript|knip|ajv)/.test(specifier)) throw new Error("Forbidden browser dependency: " + specifier);
      return next(specifier, context);
    } });
    const api = await import("@repoatlas/analyzer/architecture");
    const { lintMessageRegistry } = await import("@repoatlas/analyzer/registry");
    assert.match(import.meta.resolve("@repoatlas/analyzer/registry"), /registry-browser\\.js$/);
    const model = api.resolveArchitecturePolicyModel({ references: [api.createReferenceArchitecture({ featureName: "orders" })] });
    assert.equal(api.getArchitecturePolicyProjection(model, { effectId: "ui-local-state" }).status, "ready");
    assert.equal(api.comparePolicyEffects(model, model).status, "unchanged");
    const message = Object.values(lintMessageRegistry.architecture).find(({ code }) => code === "ARCH-032");
    assert.equal(typeof message?.summary, "string");
    process.stdout.write(JSON.stringify({ code: message.code, summary: message.summary }));
  `;
  const browserResult = JSON.parse(run(process.execPath, ["--conditions=browser", "--input-type=module", "--eval", browserProbe]));
  assert.equal(browserResult.code, "ARCH-032");
  console.log("PASS packed analyzer public architecture reads, policy projections, and browser registry consumer contract");
  passed = true;
} finally {
  if (process.env.REPOATLAS_ACCEPTANCE_KEEP === "1" || !passed) console.log(`Consumer and evidence retained at ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
