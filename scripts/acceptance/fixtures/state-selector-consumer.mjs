import { loadInstalledAnalyzer } from "./installed-analyzer.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Exercise direct selector ownership through the installed public ESLint config. */
export async function verifyStateSelector({ installer, cli }) {
  assert.ok(path.isAbsolute(installer) && fs.existsSync(cli), "an installed analyzer and CLI are required");
  const consumer = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-state-selector-"));
  const write = (name, value) => {
    const file = path.join(consumer, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, value);
    return file;
  };
  try {
    const { materializeArchitecture, materializeRepositoryConfig } = await loadInstalledAnalyzer(installer, "@monoatlas/analyzer/architecture");
    const { createConfig, Linter } = await loadInstalledAnalyzer(installer, "@monoatlas/analyzer/eslint");
    const config = materializeRepositoryConfig();
    config.workspaces = { client: { root: "client", manifest: "client/package.json" } };
    config.applications = { client: { workspaceId: "client", profile: { id: "react-client", version: 1 }, units: ["orders", "billing"],
      architecture: materializeArchitecture({ version: 2, extensions: { "client-state": true }, decisions: {
        "state-engine": "zustand", "state-binding": "direct", "state-access": "actions", "state-selectors": "directory",
      } }, { featureNames: ["orders", "billing"] }), testing: null, scaffolding: null, rules: {} } };
    config.packages = {}; config.unmanaged = {}; config.root = consumer;
    const source = (unit, selector) => `import { useStore } from "zustand";
      import { store } from "@/features/${unit}/application/state/store/model.js";
      import { selectValue } from "@/features/${unit}/application/state/selectors/value.js";
      export const Panel = () => useStore(store, ${selector});`;
    const component = (unit) => `client/src/features/${unit}/ui/components/panel.tsx`;
    for (const unit of ["orders", "billing"]) {
      write(`client/src/features/${unit}/application/state/store/model.ts`, 'import { createStore } from "zustand/vanilla"; export const store = createStore(() => ({ value: 1 }));');
      write(`client/src/features/${unit}/application/state/selectors/value.ts`, "export const selectValue = state => state.value;");
    }
    const lint = (unit, selector) => {
      const code = source(unit, selector);
      const filename = write(component(unit), code);
      return new Linter({ cwd: consumer }).verify(code, createConfig({ config, applicationId: "client" }), { filename })
        .filter(({ ruleId }) => ruleId === "local/state-022" || ruleId === "local/state-010");
    };
    assert.deepEqual(lint("orders", "selectValue"), [], "an owned named selector must pass");
    for (const unit of ["orders", "billing"]) {
      const findings = lint(unit, "state => state.value");
      assert.deepEqual(findings.map(({ ruleId }) => ruleId), ["local/state-022"], `${unit}: exactly STATE-022 should report`);
      assert.ok(findings[0].line > 0 && findings[0].message.includes("selector"));
    }
    config.tooling.rules["STATE-022"] = { enabled: true, severity: "error", options: {}, exceptions: [component("orders")] };
    assert.deepEqual(lint("orders", "state => state.value"), [], "an exact-path exception must suppress the selected owner");
    assert.deepEqual(lint("billing", "state => state.value").map(({ ruleId }) => ruleId), ["local/state-022"], "the exception must not suppress a sibling owner");
    config.tooling.rules["STATE-022"] = { enabled: false, severity: "error", options: {}, exceptions: [] };
    assert.deepEqual(lint("billing", "state => state.value"), [], "the public disabled control must suppress STATE-022");

    const result = spawnSync(process.execPath, [cli, "inspect-rule", "STATE-022", "--format", "json", "--full"], {
      cwd: consumer, encoding: "utf8", timeout: 180_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, CI: "1", NO_COLOR: "1" },
    });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, `installed STATE-022 inspection failed\n${result.stdout}\n${result.stderr}`);
    const inspected = JSON.parse(result.stdout);
    assert.equal(inspected.rule.id, "STATE-022");
    assert.ok(inspected.rule.executors.some(({ rule }) => rule === "local/state-022"));
    return { checks: ["STATE-022"], status: "passed" };
  } finally {
    fs.rmSync(consumer, { recursive: true, force: true });
  }
}
