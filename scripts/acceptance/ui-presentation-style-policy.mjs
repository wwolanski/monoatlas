import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { packageArchive } from "./package-archive.mjs";
import { assertViteCssModuleBrowser } from "./fixtures/ui-presentation-cascade.mjs";
import { createUiPolicyConsumer, uiPolicyIds } from "./fixtures/ui-policy-consumer.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-ui-policy-acceptance-"));
const consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const node = process.execPath;
let passed = false;

function run(executable, args, cwd = consumer, status = 0) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 240_000,
    env: { ...process.env, CI: "1", NO_COLOR: "1", MONOATLAS_TEST_WORKERS: "1" },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, status, `${executable} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

let reportNumber = 0;
function saveReport(label, report) {
  fs.writeFileSync(path.join(scratch, `${String(++reportNumber).padStart(2, "0")}-${label}.json`), JSON.stringify(report, null, 2));
}

try {
  fs.mkdirSync(consumer);
  const archives = [packageArchive("analyzer", scratch), packageArchive("cli", scratch)];
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []),
    ...archives.map(({ filename }) => filename), "@typescript/native@npm:typescript@7.0.2", "react@19", "react-dom@19"]);
  const consumerRequire = createRequire(path.join(consumer, "package.json"));
  const cli = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
  const architectureEntry = consumerRequire.resolve("@monoatlas/analyzer/architecture");
  assert.equal(architectureEntry, path.join(consumer, "node_modules/@monoatlas/analyzer/dist/public/architecture.js"),
    "policy architecture must load from the installed analyzer archive");
  const architecture = await import(pathToFileURL(architectureEntry).href);
  assert.equal(typeof architecture.createReferenceArchitecture, "function",
    "the installed public architecture entry must expose its consumer API");
  assert.equal(typeof architecture.getRuleGuide, "function",
    "the installed public architecture entry must expose the shared rule guide");
  const analyzer = await import(pathToFileURL(consumerRequire.resolve("@monoatlas/analyzer")).href);
  const requiredIds = [
    "STYLE-007", "STYLE-008", "STYLE-009", "STYLE-010", "STYLE-011", "STYLE-012", "STYLE-013", "STYLE-014",
    "STYLE-015", "STYLE-016", "STYLE-017", "BOUNDARY-074", "BOUNDARY-075", "TYPESCRIPT-008",
  ];
  const guide = architecture.getRuleGuide();
  const legacyRuleIds = guide.map(({ code }) => code).filter((id) => !requiredIds.includes(id));
  for (const id of requiredIds) {
    const entry = guide.find(({ code }) => code === id);
    assert.ok(entry, `installed public rule guide must include ${id}`);
    assert.ok(entry.reason?.trim(), `${id} must publish its stable reason`);
    assert.ok(entry.fix?.trim(), `${id} must publish a repair`);
  }

  const seeded = JSON.parse(run(node, [cli, "seed", "--feature", "orders", "--format", "json", "--full"]));
  assert.equal(seeded.errors?.length ?? 0, 0);
  const inspection = analyzer.inspectRepositoryPath({
    root: consumer,
    target: "client/src/features/orders/ui/components",
  });
  assert.ok(inspection && typeof inspection === "object", "installed public inspection must resolve a seeded UI path");
  assert.ok(Array.isArray(inspection.ruleApplications), "public inspection must include rule applications");
  assert.equal(inspection.ruleApplications.some(({ ruleId }) => requiredIds.includes(ruleId)), false,
    "a consumer with earlier configuration has no application of the new UI policies");
  console.log("PASS installed public guide and previous configuration preserve opt-in semantics");

  fs.rmSync(path.join(consumer, "client"), { recursive: true, force: true });
  createUiPolicyConsumer(consumer, {
    optIn: false,
    authorRepositoryConfiguration: architecture.authorRepositoryConfiguration,
    createPortableArchitecture: architecture.createPortableArchitecture,
    existingRuleIds: legacyRuleIds,
  });
  assert.equal(consumerRequire("yaml").parse(fs.readFileSync(path.join(consumer, ".monoatlas/config.yaml"), "utf8")).architectureVersion, 3,
    "the same-source legacy comparison is stored using the canonical v3 owner configuration");
  const legacyFixtureReport = JSON.parse(run(node, [cli, "check", "--format", "json", "--full"], consumer, 0));
  saveReport("legacy-baseline", legacyFixtureReport);
  assert.deepEqual(legacyFixtureReport.errors, [], "the same consumer without UI declarations must analyze successfully");
  assert.deepEqual(legacyFixtureReport.diagnostics.filter(({ ruleId }) => uiPolicyIds.includes(ruleId)), [],
    "all 14 findings must stay inactive for the same source under the previous configuration");
  const legacyFixtureInspection = analyzer.inspectRepositoryPath({
    root: consumer,
    target: "apps/web/src/features/orders/ui/components/widget.tsx",
  });
  assert.equal(legacyFixtureInspection.ruleApplications.some(({ ruleId }) => uiPolicyIds.includes(ruleId)), false,
    "the same source inspection must not infer application from suspicious code alone");

  createUiPolicyConsumer(consumer, {
    authorRepositoryConfiguration: architecture.authorRepositoryConfiguration,
    createPortableArchitecture: architecture.createPortableArchitecture,
    existingRuleIds: legacyRuleIds,
  });
  const check = (status = 1) => JSON.parse(run(node, [cli, "check", "--format", "json", "--full"], consumer, status));
  const issueReport = check();
  saveReport("issue", issueReport);
  assert.deepEqual(issueReport.errors, [], "the policy fixture must produce findings rather than execution errors");
  const actualIds = new Set(issueReport.diagnostics.map(({ ruleId }) => ruleId).filter((id) => uiPolicyIds.includes(id)));
  assert.deepEqual([...actualIds].sort(), [...uiPolicyIds].sort(),
    `each opt-in requirement needs its own concrete installed-consumer finding: ${JSON.stringify(issueReport.diagnostics.filter(({ ruleId }) => uiPolicyIds.includes(ruleId)))}`);
  const expectedFiles = {
    "STYLE-007": "widget.tsx", "STYLE-008": "widget.module.css", "STYLE-009": "widget.tsx",
    "STYLE-010": "widget.module.css", "STYLE-011": "widget.module.css", "STYLE-012": "widget.module.css",
    "STYLE-013": "widget.tsx", "STYLE-014": "widget.module.css", "STYLE-015": "widget.module.css",
    "STYLE-016": "widget.module.css", "STYLE-017": "widget.tsx", "BOUNDARY-074": "widget.tsx",
    "BOUNDARY-075": "widget.tsx", "TYPESCRIPT-008": "widget.tsx",
  };
  for (const id of uiPolicyIds) {
    const findings = issueReport.diagnostics.filter(({ ruleId }) => ruleId === id);
    assert.ok(findings.some(({ location }) => location.file.endsWith(expectedFiles[id])),
      `${id} must point to the source file that violates its requirement`);
    assert.ok(findings.every(({ location, message }) => location?.file && location.line > 0 && message?.trim()),
      `${id} findings need source locations and repair messages`);
  }
  assert.ok(issueReport.execution?.records?.length, "the consumer report must retain executor records");
  for (const id of uiPolicyIds) {
    assert.ok(issueReport.execution.records.some((record) => record.ruleId === id && record.status === "completed" &&
      record.scope?.coverage === "observed" && record.owner?.applicationId === "web"),
    `${id} must have completed observed execution evidence for web`);
  }
  const issueInspection = analyzer.inspectRepositoryPath({
    root: consumer,
    target: "apps/web/src/features/orders/ui/components/widget.tsx",
  });
  assert.ok(issueInspection.policy, "inspection must expose the same resolved policy used by analysis");
  const inspectedIds = new Set(issueInspection.ruleApplications.map(({ ruleId }) => ruleId).filter((id) => uiPolicyIds.includes(id)));
  assert.deepEqual([...inspectedIds].sort(), [...uiPolicyIds].sort(),
    "policy inspection must expose every selected application alongside check output");
  const inspectedApplications = issueInspection.ruleApplications.filter(({ ruleId }) => uiPolicyIds.includes(ruleId));
  assert.ok(inspectedApplications.every(({ controls }) => controls.enabled === true),
    "inspection must link each selected ID to its effective enabled control");
  const applicationIdByRule = new Map(inspectedApplications.map(({ ruleId, id }) => [ruleId, id]));
  for (const id of uiPolicyIds) {
    assert.ok(applicationIdByRule.get(id), `${id} must have an inspectable application identity`);
    assert.ok(issueReport.execution.records.some((record) => record.ruleId === id &&
      record.ruleApplicationId === applicationIdByRule.get(id) && record.owner?.applicationId === "web" &&
      record.status === "completed" && record.scope?.coverage === "observed"),
    `${id} executor evidence must link to the same web application inspected for this file`);
  }

  const yaml = consumerRequire("yaml");
  const configPath = path.join(consumer, ".monoatlas/config.yaml");
  const readConfig = () => yaml.parse(fs.readFileSync(configPath, "utf8"));
  const saveConfig = (value) => fs.writeFileSync(configPath, yaml.stringify(value));
  const issueConfig = readConfig();
  for (const id of uiPolicyIds) issueConfig.applications.web.rules[id] = { enabled: false, severity: null, exceptions: [], options: {} };
  saveConfig(issueConfig);
  const disabledReport = check(0);
  saveReport("disabled-controls", disabledReport);
  assert.deepEqual(disabledReport.diagnostics.filter(({ ruleId }) => uiPolicyIds.includes(ruleId)), [],
    "an explicit disabled control for each ID must suppress its independent finding");
  for (const id of uiPolicyIds) {
    assert.ok(disabledReport.execution.records.some((record) => record.ruleId === id &&
      record.ruleApplicationId === applicationIdByRule.get(id) && record.owner?.applicationId === "web" &&
      record.status === "disabled" && record.scope?.paths?.includes(`apps/web/src/features/orders/ui/components/${expectedFiles[id]}`)),
    `${id} must retain a disabled web record for its owned fixture path`);
  }

  const exceptionConfig = readConfig();
  for (const id of uiPolicyIds) exceptionConfig.applications.web.rules[id] = {
    enabled: true, severity: "warning", exceptions: ["apps/web/src/features/orders/ui/components/**"], options: {},
  };
  saveConfig(exceptionConfig);
  const exceptionReport = check(0);
  saveReport("exceptions", exceptionReport);
  assert.deepEqual(exceptionReport.diagnostics.filter(({ ruleId }) => uiPolicyIds.includes(ruleId)), [],
    "an independent path exception for each ID must suppress that path");
  for (const id of uiPolicyIds) {
    assert.ok(exceptionReport.execution.records.some((record) => record.ruleId === id &&
      record.ruleApplicationId === applicationIdByRule.get(id) && record.owner?.applicationId === "web" &&
      record.status === "excepted" && record.scope?.paths?.includes(`apps/web/src/features/orders/ui/components/${expectedFiles[id]}`)),
    `${id} must retain an exception record linked to its web application and matching path`);
  }

  const severityConfig = readConfig();
  for (const id of uiPolicyIds) severityConfig.applications.web.rules[id] = {
    enabled: true, severity: "warning", exceptions: [], options: {},
  };
  saveConfig(severityConfig);
  const warningReport = check(0);
  saveReport("warning-overrides", warningReport);
  assert.ok(uiPolicyIds.every((id) => warningReport.diagnostics.filter(({ ruleId }) => ruleId === id).length > 0 &&
    warningReport.diagnostics.filter(({ ruleId }) => ruleId === id).every(({ severity }) => severity === "warning")),
  "per-rule severity overrides must survive the shared projection");

  const repaired = readConfig();
  const contractOwner = repaired.applications.web.architecture.decisions["ui-dom-contracts"].definitions;
  for (const entry of contractOwner) {
    entry.consumers = [{ owner: "business-unit:web:orders", paths: ["ui"] }];
    entry.writers = [{ owner: "business-unit:web:orders", paths: ["ui"] }];
  }
  repaired.applications.web.architecture.decisions["ui-presentation-policy"].signals[0].allowed = [
    { owner: "business-unit:web:orders", paths: ["ui"] },
  ];
  repaired.applications.web.architecture.decisions["ui-host-preferences"].keys[0].allowed = [
    { owner: "business-unit:web:orders", paths: ["ui"] },
  ];
  for (const id of uiPolicyIds) repaired.applications.web.rules[id] = { enabled: true, severity: null, exceptions: [], options: {} };
  saveConfig(repaired);
  const moduleFile = path.join(consumer, "apps/web/src/features/orders/ui/components/widget.module.css");
  fs.writeFileSync(moduleFile, [
    ".browser { padding-inline-start: 4px; }",
    ".behavior { display: block; }",
    ".readers { color: var(--missing-token, #123); outline: var(--toolbar-token) solid; }",
    ".readers:has([data-toolbar-group]) { display: flex; }",
    "@container toolbar-shell (min-width: 4px) { .readers { display: block; } }",
    ".writer { --toolbar-token: #456; container-name: toolbar-shell; }",
  ].join("\n"));
  fs.writeFileSync(path.join(consumer, "apps/web/src/features/orders/ui/components/alternate.module.css"), ".mobile { padding-inline-start: 4px; }\n");
  fs.writeFileSync(path.join(consumer, "apps/web/src/features/orders/ui/components/widget.tsx"), [
    'import { Button } from "@sample/library-ui/button";',
    "",
    'import alternate from "./alternate.module.css";',
    'import styles from "./widget.module.css";',
    'export const goodReads = [styles.browser, styles["behavior"]];',
    'export const view = <section className={styles.browser} data-toolbar-group="primary" style={{ "--toolbar-token": "#789" }}><div className={`${styles.browser} ${alternate.mobile}`} /><div className={`${styles.readers} ${styles.writer}`} /><div className={styles.behavior} /><Button /></section>;',
    'export const signal = "host owns matchMedia";',
    'export const saved = localStorage.getItem("user-layout");',
    'type Layout = "grid" | "list";',
    'export function choose(layout: Layout): number { switch (layout) { case "grid": return 1; case "list": return 2; default: return 0; } }',
  ].join("\n"));
  const repairedReport = check(0);
  saveReport("repair", repairedReport);
  assert.deepEqual(repairedReport.errors, []);
  assert.deepEqual(repairedReport.diagnostics.filter(({ ruleId }) => uiPolicyIds.includes(ruleId)), [],
    "the complete consumer repair must pass the same 14-ID check");
  console.log("PASS installed issue/repair, per-rule controls, exceptions, severity and inspection for all 14 IDs");

  const browserEvidence = await assertViteCssModuleBrowser(repository, path.join(scratch, "vite-browser"));
  assert.equal(browserEvidence.before, browserEvidence.after,
    "reversing stylesheet import order must preserve the repaired cascade");
  assert.notEqual(browserEvidence.conflict.before, browserEvidence.conflict.after,
    "the browser must demonstrate the import-order conflict that the repair removes");
  console.log(`PASS real Vite CSS Modules and Chromium cascade (${browserEvidence.before} = ${browserEvidence.after})`);
  passed = true;
} finally {
  if (process.env.MONOATLAS_ACCEPTANCE_KEEP === "1" || !passed) console.log(`Consumer and evidence retained at ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
