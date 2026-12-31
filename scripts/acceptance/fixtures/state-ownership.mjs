import { loadInstalledAnalyzer } from "./installed-analyzer.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Exercise the installed public config in an isolated UI owner. */
export async function verifyStateOwnership({ installer }) {
  const consumer = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-state-fixture-"));
  const write = (name, value) => {
    const file = path.join(consumer, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, value);
    return file;
  };
  try {
  const load = (name) => loadInstalledAnalyzer(installer, name);
  const { materializeArchitecture, materializeRepositoryConfig } = await load("@monoatlas/analyzer/architecture");
  const { createConfig, Linter } = await load("@monoatlas/analyzer/eslint");
  const config = materializeRepositoryConfig();
  config.workspaces = { client: { root: "client", manifest: "client/package.json" } };
  config.applications = { client: {
    workspaceId: "client", profile: { id: "react-client", version: 1 }, units: ["orders"],
    architecture: materializeArchitecture({ version: 2, extensions: { "client-state": true }, decisions: {
      "state-engine": "zustand", "state-binding": "hooks", "state-access": "actions", "state-selectors": "colocated",
    } }, { featureNames: ["orders"] }), testing: null, scaffolding: null, rules: {},
  } };
  config.packages = {}; config.unmanaged = {}; config.root = consumer;
  const store = "client/src/features/orders/application/state/store/model.ts";
  write(store, "export const store = {};\n");
  const file = write("client/src/features/orders/ui/components/panel.tsx", `
    import { useEffect, useState, useSyncExternalStore } from "react";
    import { useStore } from "zustand";
    import { store } from "@/features/orders/application/state/store/model.js";
    export function Panel() {
      const items = useStore(store, state => state.items);
      const [copy, setCopy] = useState([]);
      useEffect(() => setCopy(items), [items]);
      const client = makeClient();
      const current = useSyncExternalStore(client.subscribe, () => client.read("orders", "rev1"));
      const [local, setLocal] = useState(null);
      useEffect(() => { setInterval(() => setLocal(client.read("orders", "rev1")), 1000); }, []);
      return <div>{copy}{current}{local}</div>;
    }
  `);
  const code = fs.readFileSync(file, "utf8");
  const lint = () => new Linter({ cwd: consumer }).verify(code, createConfig({ config, applicationId: "client" }), { filename: file })
    .filter(({ ruleId }) => ["local/state-023", "local/state-024"].includes(ruleId));
  const findings = lint();
  assert.deepEqual(findings.map(({ ruleId, severity }) => [ruleId, severity]).sort(), [["local/state-023", 1], ["local/state-024", 1]]);
  assert.ok(findings.every(({ message, line }) => message && line > 0));
  config.tooling.rules["STATE-023"] = { enabled: false, severity: null, options: {}, exceptions: [] };
  config.tooling.rules["STATE-024"] = { enabled: true, severity: "warning", options: {}, exceptions: ["client/src/features/orders/ui/components/panel.tsx"] };
  assert.deepEqual(lint(), [], "disabled and excepted rules must not emit warnings");
  } finally {
    fs.rmSync(consumer, { recursive: true, force: true });
  }
}
