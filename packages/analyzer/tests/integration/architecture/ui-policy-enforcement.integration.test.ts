/*
 * @scenario-id monoatlas-analyzer-architecture-ui-policy-enforcement
 * @targets package:analyzer
 * @scenario enforces positive and negative cases with $engine state, $mode and $model model layout
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: enforces positive and negative cases with $engine state, $mode and $model model layout
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterEach, describe, expect, it } from "vitest";

import { accessRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-access.js";
import { engineRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-engine.js";
import { selectorRuntimeDependenciesRule } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-selectors.js";
import hookPlacement from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-hook-placement.js";
import { localStateRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-local-state.js";
import { uiModelRuntimeBoundary, uiFormatterMapperBoundary } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-model-purity.js";
import { uiModelExternalEffects, uiModelInputMutation } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-model-purity.js";
import { evaluateUiPolicyEffect, resolveUiPolicyEffect } from "#src/features/architecture/domain/ui-policy-contract.js";
import { createReferenceArchitecture, resolveArchitecturePath } from "@monoatlas/analyzer/architecture";

import { eslintRules } from "../../support/eslint-rules.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const paths = { source: "client/src", features: "client/src/modules", packages: null, tests: null };
const checks = { "PLACEMENT-001": hookPlacement,
  ...Object.fromEntries(Object.entries(engineRules).map(([id, rule]) => [id.toUpperCase(), rule])),
  ...Object.fromEntries(Object.entries(accessRules).map(([id, rule]) => [id.toUpperCase(), rule])),
  ...Object.fromEntries(Object.entries(localStateRules).map(([id, rule]) => [id.toUpperCase(), rule])),
  "BOUNDARY-033": uiModelRuntimeBoundary, "BOUNDARY-034": uiFormatterMapperBoundary,
  "PURITY-001": uiModelExternalEffects, "PURITY-002": uiModelInputMutation,
  "BOUNDARY-031": selectorRuntimeDependenciesRule };
const hook = 'import { local } from "@/shared/react.js"; export function useFilter() { return local(0); }';
const component = 'import { local } from "@/shared/react.js"; export function Panel() { return local(0); }';

function harness(architecture: object) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-ui-contract-matrix-"));
  roots.push(root);
  const write = (relative: string, code: string) => {
    const filename = path.join(root, relative);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, code);
    return filename;
  };
  write("client/src/shared/react.ts", 'export { useState as local, useMemo } from "react";');
  for (const owner of ["orders", "billing"]) {
    write(`client/src/modules/${owner}/ui/state/store/factory.ts`, "export function createState() { return {}; }");
  }
  write("client/src/modules/orders/application/state/store/factory.ts", "export function createState() { return {}; }");
  const linter = new Linter({ cwd: root });
  const reference = (owner = "orders", selected = architecture) => createReferenceArchitecture({ architecture: selected, paths, featureName: owner });
  const lint = (relative: string, code: string, selected = architecture) => linter.verify(code, [{
    files: ["**/*.{ts,tsx}"], languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
    plugins: { matrix: { rules: eslintRules(checks) } }, rules: Object.fromEntries(Object.keys(checks).map((id) => [`matrix/${id}`, "error"])),
    settings: { monoatlas: { root, alias: "@", architecture: selected, paths } },
  }], { filename: write(relative, code) }).map(({ ruleId }) => ruleId).sort();
  const evaluate = (ref: ReturnType<typeof reference>, id: string, relative: string, facts = {}) => {
    const node = resolveArchitecturePath(ref, relative, "file").node ?? ref.nodes.find(({ nodeId }) => nodeId === "feature.ui");
    return evaluateUiPolicyEffect(resolveUiPolicyEffect(ref, id), { reference: ref, node, path: relative, facts });
  };
  return { root, write, reference, lint, evaluate };
}

const configurations = [false, "react", "zustand", "custom"].flatMap((engine) =>
  ["components", "components-and-hooks"].flatMap((mode) =>
    ["colocated", "directory"].map((model) => ({ engine, mode, model }))));

describe("M2 checker and shared-contract acceptance matrix", () => {
  it.each(configurations)("enforces positive and negative cases with $engine state, $mode and $model model layout", ({ engine, mode, model }) => {
    const architecture = { version: 2, layers: { ui: "ui" },
      extensions: { "ui-state": Boolean(engine), "client-state": false, "workflow-state": false },
      decisions: { "ui-hooks": "directory", "ui-model": model, "ui-local-state": mode,
        ...(engine ? { "ui-state-engine": engine, "ui-state-selectors": "directory" } : {}) } };
    const fixture = harness(architecture);
    const ref = fixture.reference();
    const base = "client/src/modules/orders/ui";
    const componentPath = `${base}/components/Panel.tsx`;
    const selectedHook = `${base}/hooks/use-filter.ts`;
    const wrongHook = `${base}/components/use-filter.ts`;
    const modelPath = `${base}/${model === "colocated" ? "components" : "model"}/view-model.ts`;
    const componentFacts = { api: "useState", functionKind: "component" };
    const hookFacts = { api: "useState", functionKind: "hook" };

    expect(fixture.lint(componentPath, component)).toEqual([]);
    expect(fixture.evaluate(ref, "ui-local-state", componentPath, componentFacts).permission).toBe("allowed");
    expect(fixture.lint(selectedHook, hook)).toEqual(mode === "components" ? ["matrix/STATE-012"] : []);
    expect(fixture.evaluate(ref, "ui-local-state", selectedHook, hookFacts).permission).toBe("allowed");
    expect(fixture.evaluate(ref, "ui-hook-local-state", selectedHook, hookFacts).permission)
      .toBe(mode === "components" ? "forbidden" : "out-of-scope");
    expect(fixture.evaluate(ref, "ui-hook-local-state", componentPath, hookFacts).permission)
      .toBe(mode === "components" ? "forbidden" : "out-of-scope");
    expect(fixture.evaluate(ref, "ui-hook-local-state", selectedHook, componentFacts).permission).toBe("out-of-scope");
    expect(fixture.evaluate(ref, "ui-hook-placement", selectedHook, { recognizedHook: true }).permission).toBe("allowed");
    expect(fixture.lint(wrongHook, hook)).toEqual(["matrix/PLACEMENT-001", "matrix/STATE-011",
      ...(mode === "components" ? ["matrix/STATE-012"] : [])]);
    expect(fixture.evaluate(ref, "ui-hook-placement", wrongHook, { recognizedHook: true }).permission).toBe("forbidden");
    expect(fixture.evaluate(ref, "ui-local-state", wrongHook, hookFacts).permission).toBe("forbidden");

    // The declared starter remains optional even before a model file exists.
    expect(fs.existsSync(path.join(fixture.root, modelPath))).toBe(false);
    expect(fixture.evaluate(ref, "ui-model-structure", modelPath)).toMatchObject({ permission: "out-of-scope", presence: "optional" });
    expect(fixture.lint(modelPath, 'export { useMemo as model } from "@/shared/react.js";')).toEqual(["matrix/BOUNDARY-033"]);
    expect(fixture.evaluate(ref, "ui-model-runtime-boundary", modelPath, { runtimeDependency: true, dependencyKind: "value" }).permission).toBe("forbidden");
    expect(fixture.lint(modelPath, 'import type { ReactNode } from "react"; export const label = (value: string): string => value;')).toEqual([]);
    expect(fixture.evaluate(ref, "ui-model-runtime-boundary", modelPath, { runtimeDependency: true, dependencyKind: "type" }).permission).toBe("allowed");
    expect(fixture.evaluate(ref, "ui-local-state", modelPath, hookFacts).permission).toBe("out-of-scope");

    const composition = "client/src/modules/orders/composition/use-filter.ts";
    expect(fixture.lint(composition, hook)).toEqual([]);
    expect(fixture.evaluate(ref, "ui-local-state", composition, hookFacts).permission).toBe("out-of-scope");
    expect(ref.nodes.some(({ statePolicy }) => statePolicy?.module === "ui-state")).toBe(Boolean(engine));
    if (!engine) return;
    const binding = `${base}/hooks/ui-state/use-draft.ts`;
    expect(fixture.lint(binding, hook)).toEqual(engine ? ["matrix/STATE-005"] : []);
    expect(fixture.evaluate(ref, "ui-local-state", binding, hookFacts)?.permission ?? null)
      .toBe(engine ? "out-of-scope" : null);
    expect(fixture.evaluate(ref, "ui-hook-placement", binding, { recognizedHook: true })?.permission ?? null)
      .toBe(engine ? "out-of-scope" : null);
    const store = `${base}/state/store/definition.ts`;
    const pureBoundaryCall = 'import { local } from "@/shared/react.js"; export function project() { return local(0); }';
    expect(fixture.lint(store, pureBoundaryCall)).toEqual(engine === "zustand"
      ? ["matrix/STATE-001", "matrix/STATE-005"] : ["matrix/STATE-005"]);
    expect(fixture.evaluate(ref, "ui-local-state", store, componentFacts).permission).toBe("out-of-scope");
    const selector = `${base}/state/selectors/selector.ts`;
    expect(fixture.lint(selector, pureBoundaryCall)).toEqual(["matrix/BOUNDARY-031"]);
    expect(fixture.evaluate(ref, "ui-local-state", selector, componentFacts).permission).toBe("out-of-scope");
    if (engine === "custom") return;

    const runtime = `${base}/providers/ui-state/Provider.tsx`;
    expect(fixture.lint(runtime, component)).toEqual(engine === "zustand" ? ["matrix/STATE-013"] : []);
    const workflowRuntimeNode = resolveArchitecturePath(ref, runtime, "file").node;
    expect(evaluateUiPolicyEffect(resolveUiPolicyEffect(ref, "ui-local-state"), {
      reference: ref,
      node: { ...workflowRuntimeNode!, statePolicy: { ...workflowRuntimeNode!.statePolicy!, responsibility: "runtime", engine: "xstate" } },
      path: runtime,
      facts: componentFacts,
    }).permission).toBe("forbidden");
    expect(fixture.evaluate(ref, "ui-local-state", runtime, { ...componentFacts, retainsOwnStore: false }).permission)
      .toBe("out-of-scope");
    if (engine === "react") return;

    const initialize = (owner: string, setter = false) => `import { local } from "@/shared/react.js";
      import { createState } from "@/modules/${owner}/ui/state/store/factory.js";
      export function Provider() { const [store${setter ? ", setStore" : ""}] = local(createState); return store; }`;
    expect(fixture.lint(runtime, initialize("orders"))).toEqual([]);
    expect(fixture.evaluate(ref, "ui-local-state", runtime, { ...componentFacts, retainsOwnStore: true }).permission).toBe("out-of-scope");
    expect(fixture.evaluate(ref, "ui-zustand-runtime-state", runtime, { ...componentFacts, retainsOwnStore: true }).permission).toBe("allowed");
    expect(fixture.lint(runtime, initialize("orders", true))).toEqual(["matrix/STATE-013"]);
    expect(fixture.lint(runtime, initialize("billing"))).toEqual(["matrix/BOUNDARY-028", "matrix/STATE-007", "matrix/STATE-013"]);
    const withClientState = { ...architecture, extensions: { ...architecture.extensions, "client-state": true },
      decisions: { ...architecture.decisions, "state-engine": "zustand" } };
    const wrongModule = initialize("orders").replace("/ui/state/store/", "/application/state/store/");
    expect(fixture.lint(runtime, wrongModule, withClientState)).toEqual(["matrix/BOUNDARY-028", "matrix/STATE-013"]);
  });

  it("keeps an effective feature override out of another feature's checker and domain contract", () => {
    const fixture = harness({ version: 2, layers: { ui: "ui" },
      decisions: { "ui-hooks": "directory", "ui-local-state": "components" },
      features: { orders: { decisions: { "ui-local-state": "components-and-hooks" } } } });
    const facts = { api: "useState", functionKind: "hook" };
    for (const owner of ["orders", "billing"]) {
      const location = `client/src/modules/${owner}/ui/hooks/use-filter.ts`;
      expect(fixture.lint(location, hook)).toEqual(owner === "orders" ? [] : ["matrix/STATE-012"]);
      expect(fixture.evaluate(fixture.reference(owner), "ui-local-state", location, facts).permission)
        .toBe("allowed");
      expect(fixture.evaluate(fixture.reference(owner), "ui-hook-local-state", location, facts).permission)
        .toBe(owner === "orders" ? "out-of-scope" : "forbidden");
    }
    const billingPath = "client/src/modules/billing/ui/components/use-filter.ts";
    const billingNode = resolveArchitecturePath(fixture.reference("billing"), billingPath, "file").node;
    expect(evaluateUiPolicyEffect(resolveUiPolicyEffect(fixture.reference("orders"), "ui-local-state"),
      { reference: fixture.reference("orders"), node: billingNode, path: billingPath, facts }).permission).toBe("out-of-scope");
  });
});
