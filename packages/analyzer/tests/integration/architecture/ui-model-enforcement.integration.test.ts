/*
 * @scenario-id monoatlas-analyzer-architecture-ui-model-enforcement
 * @targets package:analyzer
 * @scenario keeps colocated feature models under their owner's component boundary
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: keeps colocated feature models under their owner's component boundary
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterEach, describe, expect, it } from "vitest";

import hookPlacement from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-hook-placement.js";
import modelPlacement from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-model-placement.js";
import { uiModelPurityRules as modelPurityRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-model-purity.js";
import { evaluateUiPolicyEffect, resolveUiPolicyEffect } from "#src/features/architecture/domain/ui-policy-contract.js";
import { createReferenceArchitecture, resolveArchitecturePath, resolveArchitectureImportModel, getArchitectureImportProjection,
  resolveArchitecturePolicyModel, getArchitecturePolicyInspection } from "@monoatlas/analyzer/architecture";

import { eslintRules } from "../../support/eslint-rules.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const base = "client/modules/orders/ui";
function fixture(decisions = {}, extras = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-ui-model-"));
  roots.push(root);
  const architecture = { ...extras, layers: { ui: "ui" }, decisions: { "ui-model": "directory", ...decisions } };
  const paths = { source: "client", features: "client/modules", packages: null, tests: null };
  const reference = createReferenceArchitecture({ architecture, paths, featureName: "orders" });
  const write = (relative: string, code: string) => {
    const filename = path.join(root, relative);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, code);
    return filename;
  };
  const lint = (location: string, code: string) => {
    const filename = write(`${base}/${location}`, code);
    return new Linter({ cwd: root }).verify(code, [{
      files: ["**/*.{ts,tsx}"], languageOptions: { parser: tseslint.parser },
      plugins: { ui: { rules: eslintRules({ ...modelPurityRules, modelPlacement, hookPlacement }) } },
      rules: { "ui/ui-model-input-mutation": "error", "ui/ui-model-external-effects": "error",
        "ui/ui-model-runtime-boundary": "error", "ui/ui-formatter-mapper-boundary": "error",
        "ui/modelPlacement": "error", "ui/hookPlacement": "error" },
      settings: { monoatlas: { root, alias: "@", paths, architecture } },
    }], { filename }).map(({ ruleId, messageId, message }) => ({ ruleId, messageId, message }));
  };
  return { root, architecture, paths, reference, write, lint };
}

const layouts = [
  { model: "colocated", mappers: "colocated", formatters: "colocated" },
  ...["colocated", "directory"].flatMap((mappers) => ["colocated", "directory"].map((formatters) => ({ model: "directory", mappers, formatters }))),
];

describe("presentation model end-to-end contracts", () => {
  it("keeps colocated feature models under their owner's component boundary", () => {
    const f = fixture({ "ui-model": "colocated" });
    expect(f.reference.nodes.find(({ nodeId }) => nodeId === "repository.app-layout")?.owner).toBe("repository");
    const path = `${base}/components/view-model.ts`;
    const node = resolveArchitecturePath(f.reference, path, "file").node;
    const evaluation = evaluateUiPolicyEffect(resolveUiPolicyEffect(f.reference, "ui-model-placement"), {
      reference: f.reference, node, path,
    });
    expect(evaluation.permission).toBe("allowed");
  });

  it.each(layouts)("enforces roles, placement and purity for $model / $mappers / $formatters", ({ model, mappers, formatters }) => {
    const f = fixture({ "ui-model": model, "ui-model-mappers": mappers, "ui-model-formatters": formatters });
    const parent = model === "colocated" ? "components" : "model";
    const locations = { model: `${parent}/order.model.ts`, mapper: `${parent}/${mappers === "directory" ? "mappers/" : ""}order.mapper.ts`,
      formatter: `${parent}/${formatters === "directory" ? "formatters/" : ""}price.formatter.ts` };
    for (const [role, location] of Object.entries(locations)) {
      const node = resolveArchitecturePath(f.reference, `${base}/${location}`, "file").node;
      expect(node!.uiRole).toBe(role);
      expect(f.lint(location, "export const label = (value: string): string => value.trim();")).toEqual([]);
      expect(f.lint(location, 'import { useMemo } from "react"; export const helper = useMemo;'))
        .toEqual([expect.objectContaining({ ruleId: "ui/ui-model-runtime-boundary", messageId: "runtime" })]);
      expect(f.lint(location, "export function transform(input) { input.items.push(1); return input; }"))
        .toEqual([expect.objectContaining({ ruleId: "ui/ui-model-input-mutation", messageId: "mutation" })]);
      expect(f.lint(location, 'export const load = () => fetch("/orders");'))
        .toEqual([expect.objectContaining({ ruleId: "ui/ui-model-external-effects", messageId: "effect" })]);
      const wrong = `hooks/wrong.${role}.ts`;
      expect(f.lint(wrong, "export const label = (x) => x;"))
        .toEqual([expect.objectContaining({ ruleId: "ui/modelPlacement" })]);
      const evaluation = evaluateUiPolicyEffect(resolveUiPolicyEffect(f.reference, "ui-model-placement"), {
        reference: f.reference, node, path: `${base}/${location}`,
      });
      expect(evaluation.permission).toBe("allowed");
    }
    // Ordinary components retain React capabilities even beside pure helpers.
    expect(f.lint("components/panel.tsx", 'import { useState } from "react"; export function Panel() { return useState(0); }')).toEqual([]);
    expect(f.lint("hooks/use-filter.ts", "export function useFilter() { return 1; }")).toEqual([]);
    expect(f.lint("components/use-filter.ts", "export function useFilter() { return 1; }"))
      .toEqual([expect.objectContaining({ ruleId: "ui/hookPlacement" })]);
  });

  it("checks generic directory helpers and prevents the reverse formatter-to-mapper dependency", () => {
    const f = fixture({ "ui-model-mappers": "directory", "ui-model-formatters": "directory" });
    f.write(`${base}/model/formatters/price.ts`, "export const price = (x) => String(x);");
    f.write(`${base}/model/mappers/order.ts`, "export const order = (x) => x;");
    expect(f.lint("model/mappers/order.ts", 'import { price } from "@/modules/orders/ui/model/formatters/price.js"; export const order = (x) => price(x);')).toEqual([]);
    expect(f.lint("model/formatters/price.ts", 'import { order } from "@/modules/orders/ui/model/mappers/order.js"; export const price = order;'))
      .toEqual([expect.objectContaining({ ruleId: "ui/ui-formatter-mapper-boundary", messageId: "formatterMapper" })]);
    expect(f.lint("model/mappers/wrong.formatter.ts", "export const price = (x) => String(x);"))
      .toEqual([expect.objectContaining({ ruleId: "ui/modelPlacement" })]);
    expect(f.lint("model/order.mapper.ts", "export const order = (x) => x;"))
      .toEqual([expect.objectContaining({ ruleId: "ui/modelPlacement" })]);
  });

  it.each(["components/panel.ts", "hooks/use-value.ts", "../application/use-cases/operation.ts", "state/store/store.ts"])("rejects runtime imports from %s but accepts type-only contracts", (target) => {
    const f = fixture({}, { extensions: { "ui-state": true } });
    const relative = path.posix.normalize(`${base}/${target}`);
    f.write(relative, "export const value = 1; export interface Snapshot { value: number }");
    const specifier = `@/${relative.slice("client/".length).replace(/\.ts$/, ".js")}`;
      expect(f.lint("model/order.mapper.ts", `import { value } from "${specifier}"; export const order = value;`))
      .toEqual([expect.objectContaining({ ruleId: "ui/ui-model-runtime-boundary", messageId: "runtime" })]);
    expect(f.lint("model/order.mapper.ts", `import type { Snapshot } from "${specifier}"; export const order = (x: Snapshot) => x.value;`)).toEqual([]);
  });

  it("follows static re-exports, literal dynamic imports and require while leaving types independent", () => {
    const f = fixture();
    f.write("client/shared/runtime.ts", 'export { useMemo as memo } from "react";');
    for (const code of ['export { memo } from "@/shared/runtime.js";', 'const runtime = import("@/shared/runtime.js");', 'const runtime = require("react-dom/client");']) {
      expect(f.lint("model/order.mapper.ts", code)).toEqual([expect.objectContaining({ ruleId: "ui/ui-model-runtime-boundary", messageId: "runtime" })]);
    }
    expect(f.lint("model/order.mapper.ts", 'export type { ReactNode } from "react";')).toEqual([]);
    expect(f.lint("model/order.mapper.tsx", "export const card = () => <><div /></>;"))
      .toEqual([expect.objectContaining({ ruleId: "ui/ui-model-runtime-boundary", messageId: "runtime" })]);
  });

  it("allows pure shared utilities and domain data without exempting recognized React re-exports", () => {
    const f = fixture();
    f.write("client/shared/ui/labels/label.ts", "export const label = (value) => String(value);");
    f.write("client/modules/orders/domain/value.ts", "export const value = 1;");
    expect(f.lint("model/order.mapper.ts", 'import { label } from "@/shared/ui/labels/label.js"; import { value } from "@/modules/orders/domain/value.js"; export const result = label(value);')).toEqual([]);
  });

  it("retains state-owned hook contracts, feature overrides and test exclusions", () => {
    const f = fixture({ "ui-model-mappers": "directory" }, {
      extensions: { "ui-state": true }, features: { orders: { decisions: { "ui-model-mappers": "colocated" } } },
    });
    expect(f.lint("model/order.mapper.ts", "export const order = (x) => x;")).toEqual([]);
    expect(f.lint("hooks/ui-state/use-selection.ts", "export function useSelection() { return 1; }")).toEqual([]);
    expect(f.lint("components/order.mapper.test.ts", 'import { useState } from "react"; useState(0);')).toEqual([]);
  });

  it("projects model dependencies and inspects arbitrary colocated files without seed files", () => {
    const f = fixture({ "ui-model-mappers": "directory", "ui-model-formatters": "directory" });
    const model = resolveArchitectureImportModel({ references: [f.reference] });
    const projection = getArchitectureImportProjection(model, `${base}/model/formatters`);
    const target = (suffix: string) => projection.targets.find(({ path }) => path === `${base}/${suffix}`);
    expect(target("model/mappers")).toMatchObject({ status: "conditional", ruleIds: expect.arrayContaining(["BOUNDARY-033", "BOUNDARY-034"]) });
    expect(target("hooks")).toMatchObject({ status: "conditional", ruleIds: expect.arrayContaining(["BOUNDARY-033"]) });
    const colocated = fixture({ "ui-model": "colocated" });
    const policies = resolveArchitecturePolicyModel({ references: [colocated.reference] });
    const inspection = getArchitecturePolicyInspection(policies, { path: `${base}/components/price.formatter.ts`, kind: "file" });
    expect(inspection.controls.map(({ ruleId }) => ruleId)).toEqual(expect.arrayContaining(["BOUNDARY-033", "BOUNDARY-034", "PURITY-001", "PURITY-002", "PLACEMENT-002"]));
    expect(colocated.reference.nodes.some(({ path }) => path === `${base}/components/order.mapper.ts`)).toBe(false);
  });
});
