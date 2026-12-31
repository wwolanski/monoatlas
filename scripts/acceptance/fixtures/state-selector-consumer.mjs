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

    config.applications.client.architecture = materializeArchitecture({ version: 2, extensions: { "client-state": true }, decisions: {
      "state-engine": "zustand", "state-binding": "hooks", "state-access": "actions", "state-selectors": "directory",
    } }, { featureNames: ["orders", "billing"] });
    for (const unit of ["orders", "billing"]) {
      const base = `client/src/features/${unit}`;
      write(`${base}/application/state/store/factory.ts`, 'import { createStore } from "zustand/vanilla"; export function createOwnedStore(port) { return Object.assign(createStore(() => ({ value: 1 })), { port }); }');
      write(`${base}/ui/providers/application-state/context.ts`, 'import { createContext } from "react"; export const OwnedContext = createContext(null);');
      write(`${base}/ui/providers/application-state/provider.tsx`, `import { useMemo, useState } from "react";
        import { OwnedContext } from "./context.js"; import { createOwnedStore } from "../../../application/state/store/factory.js";
        export function Provider({ children }) { const [store] = useState(() => createOwnedStore({})); const context = useMemo(() => ({ store }), [store]); return <OwnedContext.Provider value={context}>{children}</OwnedContext.Provider>; }`);
      write(`${base}/ui/hooks/application-state/use-owned.ts`, `import { useContext } from "react"; import { useStore } from "zustand";
        import { OwnedContext } from "../../providers/application-state/context.js";
        function useLocal() { const context = useContext(OwnedContext); if (!context) throw new Error("missing"); return context; }
        export function useOwned(selector) { return useStore(useLocal().store, selector); }`);
    }
    const lintLocalContext = (unit, selector) => {
      const code = `import { useContext } from "react"; import { useStore } from "zustand";
        import { OwnedContext } from "../../providers/application-state/context.js";
        import { selectValue } from "../../../application/state/selectors/value.js";
        function useLocal() { const context = useContext(OwnedContext); if (!context) throw new Error("missing"); return context; }
        export const useValue = () => useStore(useLocal().store, ${selector});
        export function reset() { const { store } = useLocal(); store.setState({ value: 0 }); }`;
      const filename = write(`client/src/features/${unit}/ui/hooks/application-state/use-probe.ts`, code);
      return new Linter({ cwd: consumer }).verify(code, createConfig({ config, applicationId: "client" }), { filename })
        .filter(({ ruleId }) => ruleId === "local/state-009" || ruleId === "local/state-010").map(({ ruleId }) => ruleId);
    };
    assert.deepEqual(lintLocalContext("orders", "selectValue"), ["local/state-009"], "the local context's destructured store must retain raw-write provenance");
    assert.deepEqual(lintLocalContext("orders", "state => state.value"), ["local/state-010", "local/state-009"], "an inline selector and raw write must report independently");
    config.tooling.rules["STATE-009"] = { enabled: false, severity: "error", options: {}, exceptions: [] };
    assert.deepEqual(lintLocalContext("orders", "selectValue"), [], "the public disabled control must suppress STATE-009");
    config.tooling.rules["STATE-009"] = { enabled: true, severity: "error", options: {}, exceptions: ["client/src/features/orders/ui/hooks/application-state/use-probe.ts"] };
    assert.deepEqual(lintLocalContext("orders", "selectValue"), [], "the raw-write exception must suppress the selected path");
    assert.deepEqual(lintLocalContext("billing", "selectValue"), ["local/state-009"], "the raw-write exception must not suppress a sibling owner");

    const lintForwarded = (unit, selector) => {
      const code = `import { useOwned } from "@/features/${unit}/ui/hooks/application-state/use-owned.js";
        import { selectValue } from "@/features/${unit}/application/state/selectors/value.js";
        export const Panel = () => useOwned(${selector});`;
      const filename = write(component(unit), code);
      return new Linter({ cwd: consumer }).verify(code, createConfig({ config, applicationId: "client" }), { filename })
        .filter(({ ruleId }) => ruleId === "local/state-010");
    };
    assert.deepEqual(lintForwarded("orders", "selectValue"), [], "an owned selector forwarded by the hook must pass");
    for (const unit of ["orders", "billing"]) assert.deepEqual(lintForwarded(unit, "state => state.value").map(({ ruleId }) => ruleId), ["local/state-010"], `${unit}: a component's inline selector must report`);
    config.tooling.rules["STATE-010"] = { enabled: true, severity: "error", options: {}, exceptions: [component("orders")] };
    assert.deepEqual(lintForwarded("orders", "state => state.value"), [], "the STATE-010 exception must suppress the selected path");
    assert.deepEqual(lintForwarded("billing", "state => state.value").map(({ ruleId }) => ruleId), ["local/state-010"], "the exception must not suppress a sibling owner");
    config.tooling.rules["STATE-010"] = { enabled: false, severity: "error", options: {}, exceptions: [] };
    assert.deepEqual(lintForwarded("billing", "state => state.value"), [], "the public disabled control must suppress STATE-010");

    const result = spawnSync(process.execPath, [cli, "inspect-rule", "STATE-022", "--format", "json", "--full"], {
      cwd: consumer, encoding: "utf8", timeout: 180_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, CI: "1", NO_COLOR: "1" },
    });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, `installed STATE-022 inspection failed\n${result.stdout}\n${result.stderr}`);
    const inspected = JSON.parse(result.stdout);
    assert.equal(inspected.rule.id, "STATE-022");
    assert.ok(inspected.rule.executors.some(({ rule }) => rule === "local/state-022"));
    const selectorInspect = spawnSync(process.execPath, [cli, "inspect-rule", "STATE-010", "--format", "json", "--full"], {
      cwd: consumer, encoding: "utf8", timeout: 180_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, CI: "1", NO_COLOR: "1" },
    });
    if (selectorInspect.error) throw selectorInspect.error;
    assert.equal(selectorInspect.status, 0, `installed STATE-010 inspection failed\n${selectorInspect.stdout}\n${selectorInspect.stderr}`);
    const selectorRule = JSON.parse(selectorInspect.stdout);
    assert.equal(selectorRule.rule.id, "STATE-010");
    assert.ok(selectorRule.rule.executors.some(({ rule }) => rule === "local/state-010"));
    return { checks: ["STATE-022", "STATE-010", "STATE-009"], status: "passed" };
  } finally {
    fs.rmSync(consumer, { recursive: true, force: true });
  }
}
