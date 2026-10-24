import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterEach, describe, expect, it } from "vitest";
import { createReferenceArchitecture, resolveArchitecturePath } from "@repoatlas/analyzer/architecture";
import { evaluateUiPolicyEffect, resolveUiPolicyEffect } from "@/domain/architecture/ui-policy-contract.js";
import hookPlacement from "@/infrastructure/eslint/rules/architecture/ui-hook-placement.js";
import localState from "@/infrastructure/eslint/rules/architecture/ui-local-state.js";
import modelPurity from "@/infrastructure/eslint/rules/architecture/ui-model-purity.js";
import stateEngine from "@/infrastructure/eslint/rules/architecture/state-engine.js";
import stateSelectors from "@/infrastructure/eslint/rules/architecture/state-selectors.js";

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const paths = { source: "client/src", features: "client/src/modules", packages: null, tests: null };
const checks = { "ARCH-031": hookPlacement, "ARCH-032": localState, "ARCH-033": modelPurity,
  "ARCH-028": stateEngine, "ARCH-029": stateSelectors };
const hook = 'import { local } from "@/shared/react.js"; export function useFilter() { return local(0); }';
const component = 'import { local } from "@/shared/react.js"; export function Panel() { return local(0); }';

function harness(architecture) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-ui-contract-matrix-"));
  roots.push(root);
  const write = (relative, code) => {
    const filename = path.join(root, relative);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, code);
    return filename;
  };
  write("client/src/shared/react.ts", 'export { useState as local, useMemo } from "react";');
  for (const owner of ["orders", "billing"]) {
    write(`client/src/modules/${owner}/presentation/state/store/factory.ts`, "export function createState() { return {}; }");
  }
  write("client/src/modules/orders/application/state/store/factory.ts", "export function createState() { return {}; }");
  const linter = new Linter({ cwd: root });
  const reference = (owner = "orders", selected = architecture) => createReferenceArchitecture({ architecture: selected, paths, featureName: owner });
  const lint = (relative, code, selected = architecture) => linter.verify(code, [{
    files: ["**/*.{ts,tsx}"], languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
    plugins: { matrix: { rules: checks } }, rules: Object.fromEntries(Object.keys(checks).map((id) => [`matrix/${id}`, "error"])),
    settings: { repoatlas: { root, alias: "@", architecture: selected, paths } },
  }], { filename: write(relative, code) }).map(({ ruleId }) => ruleId).sort();
  const evaluate = (ref, id, relative, facts = {}) => {
    const node = resolveArchitecturePath(ref, relative, "file").node ?? ref.nodes.find(({ nodeId }) => nodeId === "feature.ui");
    return evaluateUiPolicyEffect(resolveUiPolicyEffect(ref, id), { reference: ref, node, path: relative, facts });
  };
  return { root, write, reference, lint, evaluate };
}

const configurations = [false, "react", "zustand", "custom"].flatMap((engine) =>
  ["components", "components-and-hooks"].flatMap((mode) =>
    ["colocated", "directory"].flatMap((hooks) => ["colocated", "directory"].map((model) => ({ engine, mode, hooks, model })))));

describe("M2 checker and shared-contract acceptance matrix", () => {
  it.each(configurations)("enforces positive and negative cases with $engine state, $mode, $hooks hooks and $model models", ({ engine, mode, hooks, model }) => {
    const architecture = { version: 2, layers: { ui: "presentation" },
      extensions: { "ui-state": Boolean(engine), "client-state": false, "workflow-state": false },
      decisions: { "ui-hooks": hooks, "ui-model": model, "ui-local-state": mode,
        ...(engine ? { "ui-state-engine": engine, "ui-state-selectors": "directory" } : {}) } };
    const fixture = harness(architecture);
    const ref = fixture.reference();
    const base = "client/src/modules/orders/presentation";
    const componentPath = `${base}/components/Panel.tsx`;
    const selectedHook = `${base}/${hooks === "colocated" ? "components" : "hooks"}/use-filter.ts`;
    const wrongHook = `${base}/${hooks === "colocated" ? "hooks" : "components"}/use-filter.ts`;
    const modelPath = `${base}/${model === "colocated" ? "components" : "model"}/view-model.ts`;
    const componentFacts = { api: "useState", functionKind: "component" };
    const hookFacts = { api: "useState", functionKind: "hook" };

    expect(fixture.lint(componentPath, component)).toEqual([]);
    expect(fixture.evaluate(ref, "ui-local-state", componentPath, componentFacts).permission).toBe("allowed");
    expect(fixture.lint(selectedHook, hook)).toEqual(mode === "components" ? ["matrix/ARCH-032"] : []);
    expect(fixture.evaluate(ref, "ui-local-state", selectedHook, hookFacts).permission)
      .toBe(mode === "components" ? "forbidden" : "allowed");
    expect(fixture.evaluate(ref, "ui-hook-placement", selectedHook, { recognizedHook: true }).permission).toBe("allowed");
    expect(fixture.lint(wrongHook, hook)).toEqual(["matrix/ARCH-031", "matrix/ARCH-032"]);
    expect(fixture.evaluate(ref, "ui-hook-placement", wrongHook, { recognizedHook: true }).permission).toBe("forbidden");
    expect(fixture.evaluate(ref, "ui-local-state", wrongHook, hookFacts).permission).toBe("forbidden");

    // The declared model contract exists before its optional starter is written.
    expect(fs.existsSync(path.join(fixture.root, modelPath))).toBe(false);
    expect(fixture.evaluate(ref, "ui-model-structure", modelPath)).toMatchObject({ permission: "out-of-scope", presence: "optional" });
    expect(fixture.lint(modelPath, 'export { useMemo as model } from "@/shared/react.js";')).toEqual(["matrix/ARCH-033"]);
    expect(fixture.evaluate(ref, "ui-model-purity", modelPath, { runtimeDependency: true, dependencyKind: "value" }).permission).toBe("forbidden");
    expect(fixture.lint(modelPath, 'import type { ReactNode } from "react"; export const label = (value: string): string => value;')).toEqual([]);
    expect(fixture.evaluate(ref, "ui-model-purity", modelPath, { runtimeDependency: true, dependencyKind: "type" }).permission).toBe("allowed");
    expect(fixture.evaluate(ref, "ui-local-state", modelPath, hookFacts).permission).toBe("out-of-scope");

    const composition = "client/src/modules/orders/composition/use-filter.ts";
    expect(fixture.lint(composition, hook)).toEqual([]);
    expect(fixture.evaluate(ref, "ui-local-state", composition, hookFacts).permission).toBe("out-of-scope");
    if (!engine) {
      expect(ref.nodes.some(({ statePolicy }) => statePolicy?.module === "ui-state")).toBe(false);
      return;
    }

    const binding = `${base}/hooks/ui-state/use-draft.ts`;
    expect(fixture.lint(binding, hook)).toEqual(["matrix/ARCH-028"]);
    expect(fixture.evaluate(ref, "ui-local-state", binding, hookFacts).permission).toBe("out-of-scope");
    expect(fixture.evaluate(ref, "ui-hook-placement", binding, { recognizedHook: true }).permission).toBe("out-of-scope");
    const store = `${base}/state/store/definition.ts`;
    const pureBoundaryCall = 'import { local } from "@/shared/react.js"; export function project() { return local(0); }';
    expect(fixture.lint(store, pureBoundaryCall)).toEqual(["matrix/ARCH-028"]);
    expect(fixture.evaluate(ref, "ui-local-state", store, componentFacts).permission).toBe("out-of-scope");
    const selector = `${base}/state/selectors/selector.ts`;
    expect(fixture.lint(selector, pureBoundaryCall)).toEqual(["matrix/ARCH-029"]);
    expect(fixture.evaluate(ref, "ui-local-state", selector, componentFacts).permission).toBe("out-of-scope");
    if (engine === "custom") return;

    const runtime = `${base}/providers/ui-state/Provider.tsx`;
    expect(fixture.lint(runtime, component)).toEqual(engine === "react" ? [] : ["matrix/ARCH-032"]);
    expect(fixture.evaluate(ref, "ui-local-state", runtime, { ...componentFacts, retainsOwnStore: false }).permission)
      .toBe(engine === "react" ? "allowed" : "forbidden");
    if (engine === "react") return;

    const initialize = (owner, setter = false) => `import { local } from "@/shared/react.js";
      import { createState } from "@/modules/${owner}/presentation/state/store/factory.js";
      export function Provider() { const [store${setter ? ", setStore" : ""}] = local(createState); return store; }`;
    expect(fixture.lint(runtime, initialize("orders"))).toEqual([]);
    expect(fixture.evaluate(ref, "ui-local-state", runtime, { ...componentFacts, retainsOwnStore: true }).permission).toBe("allowed");
    expect(fixture.lint(runtime, initialize("orders", true))).toEqual(["matrix/ARCH-032"]);
    expect(fixture.lint(runtime, initialize("billing"))).toEqual(["matrix/ARCH-028", "matrix/ARCH-032"]);
    const withClientState = { ...architecture, extensions: { ...architecture.extensions, "client-state": true },
      decisions: { ...architecture.decisions, "state-engine": "zustand" } };
    const wrongModule = initialize("orders").replace("/presentation/state/store/", "/application/state/store/");
    expect(fixture.lint(runtime, wrongModule, withClientState)).toEqual(["matrix/ARCH-028", "matrix/ARCH-032"]);
  });

  it("keeps an effective feature override out of another feature's checker and domain contract", () => {
    const fixture = harness({ version: 2, layers: { ui: "presentation" },
      decisions: { "ui-hooks": "colocated", "ui-local-state": "components" },
      features: { orders: { decisions: { "ui-local-state": "components-and-hooks" } } } });
    const facts = { api: "useState", functionKind: "hook" };
    for (const owner of ["orders", "billing"]) {
      const location = `client/src/modules/${owner}/presentation/components/use-filter.ts`;
      expect(fixture.lint(location, hook)).toEqual(owner === "orders" ? [] : ["matrix/ARCH-032"]);
      expect(fixture.evaluate(fixture.reference(owner), "ui-local-state", location, facts).permission)
        .toBe(owner === "orders" ? "allowed" : "forbidden");
    }
    const billingPath = "client/src/modules/billing/presentation/components/use-filter.ts";
    const billingNode = resolveArchitecturePath(fixture.reference("billing"), billingPath, "file").node;
    expect(evaluateUiPolicyEffect(resolveUiPolicyEffect(fixture.reference("orders"), "ui-local-state"),
      { reference: fixture.reference("orders"), node: billingNode, path: billingPath, facts }).permission).toBe("out-of-scope");
  });
});
