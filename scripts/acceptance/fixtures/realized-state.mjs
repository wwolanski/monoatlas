import { loadInstalledAnalyzer } from "./installed-analyzer.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { runNode } from "./installed-seed.mjs";
import { updateSeedConfiguration } from "./seeded-configuration.mjs";

/** Exercise UI and global state realization in an installed seed consumer. */
export async function verifyRealizedState({ installer, cli, install }) {
  assert.ok(path.isAbsolute(installer) && fs.existsSync(cli) && typeof install === "function", "an installed analyzer, CLI and consumer installer are required");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-realized-state-"));
  const root = path.join(scratch, "consumer");
  const write = (relative, contents) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  };
  try {
    const architecture = await loadInstalledAnalyzer(installer, "@monoatlas/analyzer/architecture");
    const configApi = await loadInstalledAnalyzer(installer, "@monoatlas/analyzer/config");
    const design = architecture.createSeedDesign({ featureNames: ["orders", "billing"], selection: { starters: false }, architecture: {
      extensions: { "ui-state": true, "global-state": true }, decisions: {
        "ui-state-engine": "react", "ui-state-binding": "hooks", "global-state-engine": "zustand", "global-state-binding": "direct",
      },
    } });
    const project = architecture.createSeedProject(design);
    for (const entry of project.entries) {
      if (entry.kind === "directory") fs.mkdirSync(path.join(root, entry.path), { recursive: true });
      else if (entry.kind === "file") write(entry.path, entry.content);
    }
    install(root);
    const check = () => {
      const report = JSON.parse(runNode([cli, "lint", "--checks-only", "--format", "json", "--full"], root, [0, 1]));
      assert.deepEqual(report.errors, [], JSON.stringify(report.errors));
      return report;
    };
    const findings = (report, rule, unit) => report.diagnostics.filter((entry) => entry.ruleId === rule &&
      (!unit || entry.evidence?.owner?.unitId === unit));
    const record = (report, rule, unit) => report.execution.records.find((entry) => entry.ruleId === rule &&
      (!unit || entry.owner?.unitId === unit));
    const uiStore = (unit) => `client/src/features/${unit}/ui/state/store/model.ts`;
    const uiUse = (unit) => `client/src/features/${unit}/ui/hooks/use-view.ts`;
    const globalStore = "client/src/app/state/store/model.ts";
    const globalUse = "client/src/features/orders/composition/feature.ts";
    const definition = 'import { useState } from "react"; export function useCounter() { return useState(0); }\n';
    const consumer = 'import { useCounter } from "../state/store/model.js"; export function useView() { return useCounter(); }\n';
    const globalDefinition = 'import { createStore } from "zustand/vanilla"; export const session = createStore(() => ({ value: 0 }));\n';
    const globalConsumer = 'import { session } from "../../../app/state/store/model.js"; export const value = session.getState().value;\n';

    const missing = check();
    for (const unit of ["orders", "billing"]) {
      assert.equal(findings(missing, "STATE-016", unit).length, 1, `${unit} must require its own UI state definition`);
      assert.equal(findings(missing, "STATE-016", unit)[0].location.file, `client/src/features/${unit}/ui/state/store`);
      assert.equal(record(missing, "STATE-016", unit)?.owner?.applicationId, "client");
      assert.equal(record(missing, "STATE-017", unit)?.status, "not-applicable");
    }
    assert.equal(findings(missing, "STATE-018").length, 1, "the application must require a global state definition");
    assert.equal(findings(missing, "STATE-018")[0].location.file, "client/src/app/state/store");
    assert.equal(record(missing, "STATE-019")?.status, "not-applicable");

    // A definition in the sibling UI role cannot satisfy orders or the global store.
    write(uiStore("billing"), definition);
    const sibling = check();
    assert.equal(findings(sibling, "STATE-016", "orders").length, 1);
    assert.equal(findings(sibling, "STATE-016", "billing").length, 0);
    assert.equal(findings(sibling, "STATE-018").length, 1);

    write(uiStore("orders"), definition);
    write(globalStore, globalDefinition);
    const unused = check();
    assert.equal(findings(unused, "STATE-016", "orders").length, 0);
    assert.equal(findings(unused, "STATE-018").length, 0);
    assert.equal(findings(unused, "STATE-017", "orders").length, 1);
    assert.equal(findings(unused, "STATE-019").length, 1);
    assert.equal(findings(unused, "STATE-017", "orders")[0].location.file, uiStore("orders"));
    assert.equal(findings(unused, "STATE-019")[0].location.file, globalStore);
    assert.equal(record(unused, "STATE-019")?.owner?.applicationId, "client");

    updateSeedConfiguration(configApi, root, (config) => {
      config.tooling.rules["STATE-017"] = { enabled: true, severity: "error", exceptions: [uiStore("orders")], options: {} };
      config.tooling.rules["STATE-019"] = { enabled: true, severity: "error", exceptions: [globalStore], options: {} };
    });
    const excepted = check();
    assert.equal(findings(excepted, "STATE-017", "orders").length, 0);
    assert.equal(record(excepted, "STATE-017", "orders")?.status, "excepted");
    assert.equal(findings(excepted, "STATE-019").length, 0);
    assert.equal(record(excepted, "STATE-019")?.status, "excepted");
    assert.equal(findings(excepted, "STATE-017", "billing").length, 1, "the orders exception must not suppress the sibling owner");

    updateSeedConfiguration(configApi, root, (config) => {
      delete config.tooling.rules["STATE-017"];
      delete config.tooling.rules["STATE-019"];
    });
    write(uiUse("orders"), consumer);
    write(globalUse, globalConsumer);
    const satisfied = check();
    for (const id of ["STATE-016", "STATE-017"]) {
      assert.equal(findings(satisfied, id, "orders").length, 0);
      assert.equal(record(satisfied, id, "orders")?.evidence?.assessment?.outcome, "satisfied");
      assert.equal(record(satisfied, id, "orders")?.status, "completed");
    }
    for (const id of ["STATE-018", "STATE-019"]) {
      assert.equal(findings(satisfied, id).length, 0);
      assert.equal(record(satisfied, id)?.evidence?.assessment?.outcome, "satisfied");
      assert.equal(record(satisfied, id)?.status, "completed");
    }
    assert.equal(findings(satisfied, "STATE-017", "billing").length, 1, "orders use must not satisfy billing UI state");
    return { checks: ["STATE-016", "STATE-017", "STATE-018", "STATE-019"], status: "passed" };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
