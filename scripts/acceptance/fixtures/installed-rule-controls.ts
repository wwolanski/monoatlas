import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  authorRepositoryConfiguration, createPortableArchitecture, getRuleGuide, getRuleInspection,
  inspectRepositoryModelPath, packageLayerDefaults, readRepositoryConfiguration,
} from "@monoatlas/analyzer/architecture";
import { getRuleControl, isRuleEnabled, isRuleExcepted } from "@monoatlas/analyzer/extension";
import { lintMessageRegistry, validateRuleConfiguration } from "@monoatlas/analyzer/registry";

// Run inside the installed consumer. This checks the public configuration
// contract independently of which providers can observe this consumer.
const guide = getRuleGuide();
assert.deepEqual(guide.filter(({ kind }) => kind === "project-validation").map(({ code }) => code), ["TYPECHECK-001"]);
assert.equal(new Set(guide.map(({ code }) => code)).size, guide.length);
for (const [index, entry] of guide.entries()) {
  const { code, kind, severity, possibleWorkspaces } = entry;
  const { rule, configuration } = getRuleInspection(code);
  assert.equal(rule.id, code);
  assert.equal(rule.kind, kind, code);
  assert.equal(configuration.defaults.severity, severity, code);
  assert.equal(configuration.defaults.enabled, true, code);
  assert.ok(rule.reason && rule.fix && rule.executors.length, code);
  const neighbor = guide[(index + 1) % guide.length].code;
  const disabled = validateRuleConfiguration(lintMessageRegistry, { [code]: false });
  assert.equal(isRuleEnabled(disabled, code), false, code);
  assert.equal(isRuleEnabled(disabled, neighbor), true, neighbor);
  if (kind === "project-validation") continue;

  const schema = configuration.options.schema;
  const options = "default" in schema ? schema.default : {};
  for (const owner of possibleWorkspaces.length ? possibleWorkspaces : ["repository"]) {
    const target = owner + "/orders/index.ts";
    const control = { enabled: true, options, exceptions: [owner + "/orders/**"],
      severity: severity === "warning" ? "error" : "warning" };
    const rules = validateRuleConfiguration(lintMessageRegistry, { [code]: control });
    assert.deepEqual(getRuleControl(rules, code), control, code);
    assert.equal(isRuleEnabled(rules, code), true, code);
    assert.equal(isRuleExcepted(rules, code, target), true, code);
    assert.equal(isRuleEnabled(rules, code, target), false, code);
    assert.equal(isRuleEnabled(rules, code, owner + "/billing/index.ts"), true, code);
    assert.equal(isRuleEnabled(rules, code, "another/owner/orders/index.ts"), true, code);
    assert.equal(isRuleExcepted(rules, neighbor, target), false, neighbor);
  }
  assert.deepEqual(getRuleInspection(code).configuration.defaults, configuration.defaults, code);
}

// Use the installed package's authoring and inspection APIs for two independent
// owners with the same module name, and a sibling with no workflow selection.
const model = readRepositoryConfiguration(JSON.parse(readFileSync("owners.json", "utf8")));
const workflow = createPortableArchitecture({ "workflow-state": true }, { "workflow-engine": "xstate" });
const off = { portsAndAdapters: false, portsAndAdaptersLayout: null };
const api = model.applications.api;
assert.ok(api.architecture && "modules" in api.architecture);
Object.assign(api.architecture.modules.orders, { portable: workflow });
Object.assign(model.packages.domain.policy, {
  layout: "feature-layered", layers: packageLayerDefaults(true),
  features: { orders: { ...off, portable: workflow }, users: off },
});
const authored = authorRepositoryConfiguration(model);
assert.equal(authored.architectureVersion, 3);
const restored = readRepositoryConfiguration(authored);
assert.deepEqual(authorRepositoryConfiguration(restored), authored);
const ids = new Set<string>();
for (const root of ["services/api/src/modules/orders", "packages/domain/src/features/orders", "packages/domain/src/features/users"]) {
  const inspected = inspectRepositoryModelPath(restored, root + "/application/state/workflows/order.ts");
  for (const id of ["BOUNDARY-025", "STATE-001", "XSTATE-001"]) {
    const applications = inspected.ruleApplications.filter((entry) => entry.ruleId === id && entry.applicability === "applicable");
    assert.equal(applications.length, root.endsWith("/orders") ? 1 : 0, root + " " + id);
    for (const application of applications) {
      assert.ok(application.target.paths.every((file) => file === root || file.startsWith(root + "/")));
      assert.ok(!ids.has(application.id), "Duplicate application " + application.id);
      ids.add(application.id);
    }
  }
}
