import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

import { loadInstalledAnalyzer } from "./fixtures/installed-analyzer.mjs";
import { installedSeedFixture, runNode } from "./fixtures/installed-seed.mjs";
import { verifyPortableRealization } from "./fixtures/portable-realization.mjs";
import { verifyRealizedIntegrations } from "./fixtures/realized-integrations.mjs";
import { verifyRealizedState } from "./fixtures/realized-state.mjs";
import { verifyRealizedPorts } from "./fixtures/realized-ports.mjs";
import { verifySeedArtifactAudit } from "./fixtures/seed-artifact-audit.mjs";
import { verifyStateSelector } from "./fixtures/state-selector-consumer.mjs";
import { verifyUiTransforms } from "./fixtures/ui-transform-consumer.mjs";
import { verifyStateOwnership } from "./fixtures/state-ownership.mjs";
import { updateSeedConfiguration } from "./fixtures/seeded-configuration.mjs";

const { scratch, install } = installedSeedFixture("architecture-enforcement");
const installer = path.join(scratch, "installer");
const consumer = path.join(scratch, "consumer");
let passed = false;

function write(root, relative, contents) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return target;
}
const json = (root, relative, value) => write(root, relative, `${JSON.stringify(value, null, 2)}\n`);

try {
  fs.mkdirSync(installer, { recursive: true });
  fs.mkdirSync(consumer, { recursive: true });
  json(installer, "package.json", { name: "architecture-enforcement-installer", private: true, type: "module" });
  install(installer);
  await verifyPortableRealization({ installer, install });
  console.log("PASS installed portable UI and React realization, inspection and exception");
  const portAcceptance = await verifyRealizedPorts({ installer });
  console.log("PASS installed port realization, use, binding and exceptions", JSON.stringify(portAcceptance));
  await verifyUiTransforms({ installer });
  console.log("PASS installed UI mapper and formatter responsibilities and controls");
  await verifyStateOwnership({ installer });
  console.log("PASS installed state ownership warnings, disabled control and exception");
  const architecture = await loadInstalledAnalyzer(installer, "@monoatlas/analyzer/architecture");
  const configApi = await loadInstalledAnalyzer(installer, "@monoatlas/analyzer/config");
  const cli = path.join(installer, "node_modules/@monoatlas/cli/bin/matlas.js");
  assert.ok(fs.existsSync(cli));
  await verifyStateSelector({ installer, cli });
  console.log("PASS installed direct state selector and owner controls");
  await verifyRealizedState({ installer, cli, install });
  console.log("PASS installed UI and global state realization and exceptions");
  const command = (args, statuses = [0]) => JSON.parse(runNode([cli, ...args, "--format", "json", "--full"], consumer, statuses));
  const check = () => command(["check", "--checks-only"], [0, 1]);
  const findings = (report, rule) => report.diagnostics.filter(({ ruleId }) => ruleId === rule);
  const ordersFindings = (report, rule) => findings(report, rule).filter(({ evidence }) => evidence?.owner?.unitId === "orders");
  const design = architecture.createSeedDesign({ featureNames: ["orders"], selection: { starters: false }, architecture: {
    extensions: { "client-state": true }, decisions: { "state-engine": "zustand", "state-binding": "direct" },
  } });
  json(consumer, "design.json", design);
  const preview = command(["seed", "--design", "design.json", "--dry-run"]);
  const seed = command(["seed", "--design", "design.json"]);
  assert.deepEqual(seed.projection, preview.projection);
  install(consumer);
  await verifySeedArtifactAudit({ installer, cli, consumerRoot: consumer });
  console.log("PASS installed seed marker and starter audit");
  await verifyRealizedIntegrations({ installer, cli, install });
  console.log("PASS installed integration realization, owner scope and exception");
  const installed = createRequire(path.join(consumer, "package.json"));
  assert.ok(installed.resolve("@monoatlas/analyzer/architecture").startsWith(path.join(consumer, "node_modules")));
  assert.ok(!fs.lstatSync(path.join(consumer, "node_modules/@monoatlas/analyzer")).isSymbolicLink());
  assert.ok(!fs.lstatSync(path.join(consumer, "node_modules/@monoatlas/cli")).isSymbolicLink());

  json(consumer, "add-feature.json", { kind: "add-feature", feature: "billing", scope: { kind: "application", applicationId: "client" } });
  const plan = command(["plan", "add-feature.json", "--save", "add-feature.plan.json"]);
  assert.ok(plan.operations.some(({ path: file }) => file.startsWith("client/src/features/billing/")));
  assert.equal(command(["validate-plan", "add-feature.plan.json"]).valid, true);
  assert.equal(command(["apply", "add-feature.plan.json", "--dry-run"]).ok, true);
  assert.equal(command(["apply", "add-feature.plan.json"]).ok, true);

  const feature = "client/src/features/orders";
  const store = `${feature}/application/state/store/model.ts`;
  const hook = `${feature}/ui/hooks/use-model.ts`;
  write(consumer, store, "export {};\n");
  const missing = check();
  assert.deepEqual(missing.errors, []);
  assert.ok(ordersFindings(missing, "STATE-014").some(({ location }) => location.file === `${feature}/application/state/store`));
  const inspected = command(["inspect", store]);
  assert.ok(inspected.ruleApplications.some(({ ruleId, applicability }) => ruleId === "STATE-014" && applicability === "applicable"));
  write(consumer, store, 'import { createStore } from "zustand/vanilla"; export const makeStore = () => createStore(() => ({ count: 0 }));\n');
  write(consumer, hook, 'import { makeStore } from "../../application/state/store/model.js"; export const useModel = () => makeStore();\n');
  const unused = check();
  assert.deepEqual(unused.errors, []);
  assert.equal(ordersFindings(unused, "STATE-014").length, 0);
  assert.ok(ordersFindings(unused, "STATE-015").some(({ location }) => location.file === store));
  write(consumer, hook, 'import { makeStore } from "../../application/state/store/model.js"; const state = makeStore(); export const readCount = () => state.getState().count;\n');
  const repaired = check();
  assert.deepEqual(repaired.errors, []);
  assert.equal(ordersFindings(repaired, "STATE-014").length, 0);
  assert.equal(ordersFindings(repaired, "STATE-015").length, 0);
  // A computed curried initializer defines state, but an unrelated subscription
  // must not stand in for a subscription to the resulting instance.
  write(consumer, store, 'import { createStore } from "zustand/vanilla"; const initial = () => ({ count: 0 }); export const makeStore = () => createStore<{ count: number }>()(() => initial());\n');
  write(consumer, hook, 'import { makeStore } from "../../application/state/store/model.js"; const state = makeStore(); const other = { subscribe() {} }; other.subscribe();\n');
  const disconnectedState = check();
  assert.deepEqual(disconnectedState.errors, []);
  assert.equal(ordersFindings(disconnectedState, "STATE-014").length, 0);
  assert.ok(ordersFindings(disconnectedState, "STATE-015").some(({ location }) => location.file === store));
  write(consumer, hook, 'import { useState } from "react"; import { makeStore } from "../../application/state/store/model.js"; export function useModel() { const [state] = useState(() => makeStore()); state.subscribe(() => {}); }\n');
  const subscribedState = check();
  assert.deepEqual(subscribedState.errors, []);
  assert.equal(ordersFindings(subscribedState, "STATE-014").length, 0);
  assert.equal(ordersFindings(subscribedState, "STATE-015").length, 0);
  write(consumer, store, 'import { createStore } from "zustand/vanilla"; export const makeStore = (port: { getSnapshot(): { count: number } }) => Object.assign(createStore(() => port.getSnapshot()), { port });\n');
  write(consumer, hook, 'import { useMemo } from "react"; import { makeStore } from "../../application/state/store/model.js"; export function useModel() { const composition = useMemo(() => { const store = makeStore({ getSnapshot: () => ({ count: 0 }) }); return { store }; }, []); composition.store.subscribe(() => {}); }\n');
  const assignedState = check();
  assert.deepEqual(assignedState.errors, []);
  assert.equal(ordersFindings(assignedState, "STATE-014").length, 0);
  assert.equal(ordersFindings(assignedState, "STATE-015").length, 0);
  write(consumer, store, 'import { createStore } from "zustand/vanilla"; export const makeStore = () => createStore(() => ({ count: 0 }));\n');
  assert.ok(findings(repaired, "STATE-014").some(({ evidence }) => evidence?.owner?.unitId === "billing"),
    "an unsatisfied sibling owner must remain visible after repairing orders");
  assert.ok(repaired.execution.records.some(({ ruleId, owner, status, evidence }) => ruleId === "STATE-015" &&
    owner?.unitId === "orders" && status === "completed" && evidence?.assessment?.outcome === "satisfied"));

  write(consumer, hook, "export {};\n");
  updateSeedConfiguration(configApi, consumer, (config) => {
    config.tooling.rules["STATE-015"] = { enabled: true, severity: "error", exceptions: [store], options: {} };
  });
  const excepted = check();
  assert.deepEqual(excepted.errors, []);
  assert.equal(ordersFindings(excepted, "STATE-015").length, 0);
  assert.ok(excepted.execution.records.some(({ ruleId, owner, status }) => ruleId === "STATE-015" && owner?.unitId === "orders" && status === "excepted"));
  updateSeedConfiguration(configApi, consumer, (config) => {
    config.tooling.rules["STATE-015"] = { enabled: true, severity: "error", exceptions: [], options: {} };
  });
  write(consumer, hook, 'import { makeStore } from "../../application/state/store/model.js"; const state = makeStore(); export const readCount = () => state.getState().count;\n');
  const before = json(scratch, "before.json", check());
  updateSeedConfiguration(configApi, consumer, (config) => {
    config.tooling.rules["STATE-015"] = { enabled: false, severity: "error", exceptions: [], options: {} };
  });
  const after = check();
  assert.deepEqual(after.errors, []);
  const afterFile = json(scratch, "after.json", after);
  const review = command(["review", before, afterFile]);
  assert.ok(review.policyChanges.changed.some(({ before: previous, after: next }) => previous.ruleId === "STATE-015" && next.ruleId === "STATE-015"),
    "review must expose the changed control even when both reports have no STATE-015 findings");
  assert.ok(after.execution.records.some(({ ruleId, status }) => ruleId === "STATE-015" && status === "disabled"));
  updateSeedConfiguration(configApi, consumer, (config) => {
    config.tooling.rules["STATE-015"] = { enabled: true, severity: "error", exceptions: [], options: {} };
  });
  const rolledBack = check();
  assert.deepEqual(rolledBack.errors, []);
  assert.equal(rolledBack.configuration.fingerprint, JSON.parse(fs.readFileSync(before, "utf8")).configuration.fingerprint);
  assert.ok(rolledBack.execution.records.some(({ ruleId, owner, status, evidence }) => ruleId === "STATE-015" &&
    owner?.unitId === "orders" && status === "completed" && evidence?.assessment?.outcome === "satisfied"));
  const restored = json(scratch, "restored.json", rolledBack);
  const rollbackReview = command(["review", before, restored]);
  assert.equal(rollbackReview.policyChanges.changed.some(({ before: previous }) => previous.ruleId === "STATE-015"), false);
  assert.equal(rollbackReview.verification.completedRulePaths.lost.some(({ ruleId }) => ruleId === "STATE-015"), false);
  updateSeedConfiguration(configApi, consumer, (config) => {
    config.tooling.rules["STATE-015"] = { enabled: false, severity: "error", exceptions: [], options: {} };
  });
  const reapplied = check();
  assert.deepEqual(reapplied.errors, []);
  assert.equal(reapplied.configuration.fingerprint, after.configuration.fingerprint);
  assert.ok(reapplied.execution.records.some(({ ruleId, status }) => ruleId === "STATE-015" && status === "disabled"));
  updateSeedConfiguration(configApi, consumer, (config) => {
    config.tooling.rules["STATE-015"] = { enabled: true, severity: "error", exceptions: [], options: {} };
  });



  const host = `${feature}/application/host.ts`;
  const view = `${feature}/ui/components/order-panel.tsx`;
  const ignoredView = `${feature}/ui/hooks/use-host.ts`;
  write(consumer, host, "export interface Host { confirm(): void }\n");
  write(consumer, view, 'import type { Host } from "../../application/host.js"; export function OrderPanel({ host }: { host: Pick<Host, "confirm"> }) { host.confirm(); return null; }\n');
  write(consumer, ignoredView, 'import type { Host } from "../../application/host.js"; export function useHost(host: Host) { host.confirm(); }\n');
  updateSeedConfiguration(configApi, consumer, (config) => {
    config.tooling.rules["BOUNDARY-064"] = { enabled: true, severity: "error", exceptions: [ignoredView], options: { entries: [{
      uiOwner: { applicationId: "client", feature: "orders" }, hostOperations: [{ file: host, type: "Host", methods: ["confirm"] }],
    }] } };
  });
  const boundary = check();
  assert.deepEqual(boundary.errors, []);
  assert.deepEqual(findings(boundary, "BOUNDARY-064").map(({ location }) => location.file), [view]);
  assert.ok(boundary.execution.records.some(({ ruleId, status }) => ruleId === "BOUNDARY-064" && status === "excepted"));
  assert.ok(command(["inspect", view]).ruleApplications.some(({ ruleId, applicability }) => ruleId === "BOUNDARY-064" && applicability === "applicable"));
  write(consumer, view, 'export function OrderPanel({ onConfirm }: { onConfirm(): void }) { onConfirm(); return null; }\n');
  const boundaryRepaired = check();
  assert.deepEqual(boundaryRepaired.errors, []);
  assert.equal(findings(boundaryRepaired, "BOUNDARY-064").length, 0);

  console.log("PASS installed architecture enforcement: seed, plan, missing state, production use, repair, inspection, policy review and typed UI host protection");
  passed = true;
} finally {
  if (passed && process.env.MONOATLAS_ACCEPTANCE_KEEP !== "1") fs.rmSync(scratch, { recursive: true, force: true });
  else console.error(`Architecture enforcement consumer retained at ${scratch}`);
}
