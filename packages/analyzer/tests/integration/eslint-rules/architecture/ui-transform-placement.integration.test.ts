/*
 * @scenario-id monoatlas-analyzer-ui-transform-placement
 * @targets package:analyzer
 * @scenario keeps view mappers and formatters in selected presentation directories
 * @flow Create a configured UI feature → lint presentation helpers → compare selected and colocated boundaries.
 * @expect Only recognized keyed mapper and Intl formatter helpers warn when their dedicated directories are selected.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterEach, describe, expect, it } from "vitest";

import modelPlacement from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-model-placement.js";
import { uiTransformPlacementRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-transform-placement.js";
import { createConfig } from "@monoatlas/analyzer/eslint";

import { explicitFixtureConfig } from "../../../../../../tests/support/explicit-fixture-config.js";
import { eslintRules } from "../../../support/eslint-rules.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function fixture(decisions: Record<string, string> = {}, ruleConfig: Record<string, "warn" | "off"> = {
  "ui/ui-view-mapper-responsibility": "warn", "ui/ui-view-formatter-responsibility": "warn",
}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-ui-transform-placement-"));
  roots.push(root);
  const architecture = { layers: { ui: "ui" }, decisions: { "ui-model": "directory", "ui-model-mappers": "directory", "ui-model-formatters": "directory", ...decisions } };
  const paths = { source: "client", features: "client/modules", packages: null, tests: null };
  const lint = (code: string, location = "components/orders.tsx") => {
    const filename = path.join(root, "client/modules/orders/ui", location);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, code);
    return new Linter({ cwd: root }).verify(code, [{
      files: ["**/*.tsx"], languageOptions: { parser: tseslint.parser },
      plugins: { ui: { rules: eslintRules({ ...uiTransformPlacementRules, modelPlacement }) } },
      rules: { ...ruleConfig, "ui/modelPlacement": "warn" },
      settings: { monoatlas: { root, alias: "@", paths, architecture } },
    }], { filename }).map(({ ruleId, message }) => ({ ruleId, message }));
  };
  return { lint };
}

const mapper = `function OrdersView({ orders, payments }) {
  const rows = (orders) => orders.map((order) => {
    const payment = payments.find((entry) => entry.orderId === order.id);
    return { id: order.id, amount: payment?.amount ?? 0 };
  });
  return <>{rows(orders).map((row) => <span key={row.id}>{row.amount}</span>)}</>;
}`;

describe("view transformation responsibility", () => {
  it("warns once for a keyed record mapper consumed by JSX and clears after moving it", () => {
    const f = fixture();
    expect(f.lint(mapper)).toEqual([expect.objectContaining({ ruleId: "ui/ui-view-mapper-responsibility", message: expect.stringContaining("model/mappers") })]);
    const moved = `function OrdersView({ orders }) { return <>{orders.map((order) => <span key={order.id}>{order.id}</span>)}</>; }`;
    expect(f.lint(moved)).toEqual([]);
  });

  it("ships both rules through the public config with warning severity by default", () => {
    const config = explicitFixtureConfig({ applicationRoot: "client" });
    const architecture = config.applications.client.architecture;
    if (!architecture || !("features" in architecture)) throw new Error("Expected a feature architecture profile.");
    Object.assign(architecture.features.orders.decisions, {
      "ui-model": "directory", "ui-model-mappers": "directory", "ui-model-formatters": "directory",
    });
    const filename = path.resolve("client/src/features/orders/ui/components/orders.tsx");
    const lintConfig = createConfig({ config, applicationId: "client" });
    const findings = new Linter({ cwd: process.cwd() }).verify(mapper, lintConfig, { filename })
      .filter(({ ruleId }) => ruleId === "local/ui-view-mapper-responsibility");
    expect(findings).toEqual([expect.objectContaining({ ruleId: "local/ui-view-mapper-responsibility", severity: 1 })]);
    const formatterFilename = path.resolve("client/src/features/orders/ui/components/prices.tsx");
    const formatterView = `export function PricesView({ amount }) {
      const formatAmount = (value) => new Intl.NumberFormat("en-US").format(value);
      return <span>{formatAmount(amount)}</span>;
    }`;
    const formatterFindings = new Linter({ cwd: process.cwd() }).verify(formatterView, lintConfig, { filename: formatterFilename })
      .filter(({ ruleId }) => ruleId === "local/ui-view-formatter-responsibility");
    expect(formatterFindings).toEqual([expect.objectContaining({ ruleId: "local/ui-view-formatter-responsibility", severity: 1 })]);

    config.tooling.rules["PLACEMENT-006"] = { enabled: true, severity: "error", options: {}, exceptions: [] };
    const elevated = new Linter({ cwd: process.cwd() }).verify(mapper, createConfig({ config, applicationId: "client" }), { filename })
      .filter(({ ruleId }) => ruleId === "local/ui-view-mapper-responsibility");
    expect(elevated).toEqual([expect.objectContaining({ ruleId: "local/ui-view-mapper-responsibility", severity: 2 })]);

    config.tooling.rules["PLACEMENT-006"] = {
      enabled: true, severity: "warning", options: {}, exceptions: ["client/src/features/orders/ui/components/orders.tsx"],
    };
    const excepted = new Linter({ cwd: process.cwd() }).verify(mapper, createConfig({ config, applicationId: "client" }), { filename })
      .filter(({ ruleId }) => ruleId === "local/ui-view-mapper-responsibility");
    expect(excepted).toEqual([]);
  });

  it("warns for Intl text formatting, including local constructor and instance aliases", () => {
    const f = fixture();
    const code = `const OrdersView = ({ value }) => {
      const renderAmount = (value) => { const NumberFormat = Intl.NumberFormat; const formatter = new NumberFormat("en-US"); return formatter.format(value); };
      return <span>{renderAmount(value)}</span>;
    };`;
    expect(f.lint(code)).toEqual([expect.objectContaining({ ruleId: "ui/ui-view-formatter-responsibility", message: expect.stringContaining("model/formatters") })]);
  });

  it("deduplicates a filename placement finding against the helper heuristic", () => {
    const f = fixture();
    const code = `export function buildRows(orders, payments) {
      return orders.map((order) => { const payment = payments.find((entry) => entry.orderId === order.id); return { id: order.id, amount: payment?.amount ?? 0 }; });
    }`;
    expect(f.lint(code, "components/order.mapper.tsx")).toEqual([expect.objectContaining({ ruleId: "ui/modelPlacement" })]);
    expect(f.lint(code, "model/mappers/order.mapper.tsx")).toEqual([]);
    const formatter = `export function formatTotal(value) { return new Intl.NumberFormat("en-US").format(value); }`;
    expect(f.lint(formatter, "components/total.formatter.tsx")).toEqual([expect.objectContaining({ ruleId: "ui/modelPlacement" })]);
    expect(f.lint(formatter, "model/formatters/total.formatter.tsx")).toEqual([]);
  });

  it("does not warn for a mapper whose selected placement is colocated", () => {
    expect(fixture({ "ui-model-mappers": "colocated" }).lint(mapper)).toEqual([]);
  });

  it("does not warn for a formatter whose selected placement is colocated", () => {
    const code = `function OrdersView({ value }) { const formatPrice = (value) => new Intl.NumberFormat().format(value); return <span>{formatPrice(value)}</span>; }`;
    expect(fixture({ "ui-model-formatters": "colocated" }).lint(code)).toEqual([]);
  });

  it("honors a disabled source rule even when its dedicated directory is selected", () => {
    const f = fixture({}, { "ui/ui-view-mapper-responsibility": "off", "ui/ui-view-formatter-responsibility": "off" });
    expect(f.lint(mapper)).toEqual([]);
  });

  it("does not confuse list rendering, interpolation, translation calls, or protocol serialization with the heuristics", () => {
    const f = fixture();
    const code = `function OrdersView({ orders, t, value }) {
      const key = (item) => JSON.stringify(item);
      const text = (value) => \`\${value} USD\`;
      return <>{orders.map((order) => <span key={order.id}>{t("orders.total")}{text(value)}{key(order)}</span>)}</>;
    }`;
    expect(f.lint(code)).toEqual([]);
  });
});
