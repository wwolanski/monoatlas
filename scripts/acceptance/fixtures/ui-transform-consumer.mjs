import { loadInstalledAnalyzer } from "./installed-analyzer.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Exercise the installed public lint configuration on UI transformation responsibilities. */
export async function verifyUiTransforms({ installer }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-ui-transform-consumer-"));
  try {
    const load = (name) => loadInstalledAnalyzer(installer, name);
    const { materializeArchitecture, materializeRepositoryConfig } = await load("@monoatlas/analyzer/architecture");
    const { createConfig, Linter } = await load("@monoatlas/analyzer/eslint");
    const config = materializeRepositoryConfig();
    config.workspaces = { client: { root: "client", manifest: "client/package.json" } };
    config.applications = { client: { workspaceId: "client", profile: { id: "react-client", version: 1 }, units: ["orders"],
      architecture: materializeArchitecture({ version: 2, decisions: { "ui-model": "directory", "ui-model-mappers": "directory", "ui-model-formatters": "directory" } }, { featureNames: ["orders"] }),
      testing: null, scaffolding: null, rules: {} } };
    config.packages = {}; config.unmanaged = {}; config.root = root;
    const file = path.join(root, "client/src/features/orders/ui/components/orders.tsx");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const mapper = `function OrdersView({ orders, payments }) {
      const rows = (orders) => orders.map((order) => { const payment = payments.find((entry) => entry.orderId === order.id); return { id: order.id, amount: payment?.amount ?? 0 }; });
      return <>{rows(orders).map((row) => <span key={row.id}>{row.amount}</span>)}</>;
    }`;
    const formatter = `function PricesView({ amount }) { const formatAmount = (value) => new Intl.NumberFormat("en-US").format(value); return <span>{formatAmount(amount)}</span>; }`;
    const normal = `function OrdersView({ orders }) { return <>{orders.map((order) => <span key={order.id}>{order.id}</span>)}</>; }`;
    const lint = (source) => new Linter({ cwd: root }).verify(source, createConfig({ config, applicationId: "client" }), { filename: file })
      .filter(({ ruleId }) => ["local/ui-view-mapper-responsibility", "local/ui-view-formatter-responsibility"].includes(ruleId));
    assert.deepEqual(lint(mapper).map(({ ruleId, severity }) => [ruleId, severity]), [["local/ui-view-mapper-responsibility", 1]]);
    assert.deepEqual(lint(formatter).map(({ ruleId, severity }) => [ruleId, severity]), [["local/ui-view-formatter-responsibility", 1]]);
    assert.deepEqual(lint(normal), []);
    config.tooling.rules["PLACEMENT-006"] = { enabled: false, severity: "warning", options: {}, exceptions: [] };
    config.tooling.rules["PLACEMENT-007"] = { enabled: true, severity: "warning", options: {}, exceptions: ["client/src/features/orders/ui/components/orders.tsx"] };
    assert.deepEqual(lint(mapper), []);
    assert.deepEqual(lint(formatter), []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
