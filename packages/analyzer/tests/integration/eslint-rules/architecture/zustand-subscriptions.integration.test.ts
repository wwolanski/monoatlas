/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-zustand-subscriptions
 * @targets package:analyzer
 * @scenario requires a selected value from imported vanilla useStore and supports aliases and namespaces
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: requires a selected value from imported vanilla useStore and supports aliases and namespaces
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import atomic from "#src/features/analysis/infrastructure/eslint/rules/architecture/zustand-atomic-selector.js";
import selected from "#src/features/analysis/infrastructure/eslint/rules/architecture/zustand-selected.js";
import stable from "#src/features/analysis/infrastructure/eslint/rules/architecture/zustand-stable-selector.js";

import { eslintPlugin, type ArchitectureOverrides } from "../eslint-compat.js";

let root!: string;
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-zustand-subscriptions-"));
  const boundHookFile = path.join(root, "src/features/orders/ui/hooks/application-state/store-hooks.ts");
  fs.mkdirSync(path.dirname(boundHookFile), { recursive: true });
  fs.writeFileSync(boundHookFile, 'import { create } from "zustand"; export const useOrdersStore = create(() => ({ count: 0 })); export function createApplicationState() { return {}; } export function selectOrdersCount(snapshot) { return snapshot.count; } export function useOrdersActions() { return {}; }');
  const storeFile = path.join(root, "src/features/orders/application/state/store/model.ts");
  fs.mkdirSync(path.dirname(storeFile), { recursive: true });
  fs.writeFileSync(storeFile, "export const store = {};");
  fs.writeFileSync(path.join(path.dirname(boundHookFile), "base.ts"), 'import { useStore } from "zustand"; import { store } from "../../../application/state/store/model.js"; export function useBase(selector) { return useStore(store, selector); }');
  fs.writeFileSync(path.join(path.dirname(boundHookFile), "forward.ts"), 'import { useBase } from "./base.js"; export function useForward(selector) { return useBase(selector); }');
  fs.writeFileSync(path.join(path.dirname(boundHookFile), "barrel.ts"), 'export { useForward } from "./forward.js";');
});
const paths = { source: "src", features: "src/features", packages: null, tests: null };
const architecture = {
  version: 2 as const,
  extensions: { "client-state": true },
  decisions: {
    "state-engine": "zustand",
    "state-binding": "hooks",
    "state-access": "actions",
    "state-selectors": "colocated",
    "state-subscriptions": "selected",
  },
};

function lint(code: string, { atomicPolicy = false, location = "ui/hooks/application-state/use-model.ts", architectureOverride = {} }: { atomicPolicy?: boolean; location?: string; architectureOverride?: ArchitectureOverrides } = {}) {
  const config = {
    ...architecture,
    ...architectureOverride,
    extensions: { ...architecture.extensions, ...architectureOverride.extensions },
    decisions: { ...architecture.decisions, ...architectureOverride.decisions,
      ...(atomicPolicy ? { "state-subscriptions": "atomic" } : {}) },
  };
  const filename = path.join(root, "src/features/orders", location);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, code);
  return new Linter({ cwd: root }).verify(code, [{
    files: ["**/*.{ts,tsx}"],
    languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
    plugins: { local: eslintPlugin({ "zustand-selected": selected, "zustand-stable-selector": stable, "zustand-atomic-selector": atomic }) },
    rules: {
      "local/zustand-selected": "error",
      "local/zustand-stable-selector": "error",
      "local/zustand-atomic-selector": "error",
    },
    settings: { monoatlas: { root, alias: "@", paths, architecture: config, resolverCacheKey: `${filename}:${JSON.stringify(config)}` } },
  }], { filename });
}

const ids = (code: string, options?: Parameters<typeof lint>[1]) => lint(code, options).map(({ ruleId, messageId }) => `${ruleId}:${messageId}`);

describe("Zustand subscription architecture rules", () => {
  it("requires a selected value from imported vanilla useStore and supports aliases and namespaces", () => {
    expect(ids('import { useStore as subscribe } from "zustand"; import { store } from "@/features/orders/application/state/store/model.js"; subscribe(store, (state) => state.count);')).toEqual([]);
    expect(ids('import { useStore } from "zustand"; import { store } from "@/features/orders/application/state/store/model.js"; useStore(store);')).toContain("local/zustand-selected:missing");
    expect(ids('import * as Zustand from "zustand"; import { store } from "@/features/orders/application/state/store/model.js"; Zustand.useStore(store, (state) => state);')).toContain("local/zustand-selected:identity");
  });

  it("recognizes locally created bound hooks and simple local useStore wrappers", () => {
    expect(ids('import { create as makeHook } from "zustand"; const useLocalStore = makeHook(() => ({ count: 0 })); useLocalStore();')).toContain("local/zustand-selected:missing");
    expect(ids('import { useStore as subscribe } from "zustand"; import { store } from "@/features/orders/application/state/store/model.js"; const useLocal = (selector) => subscribe(store, selector); useLocal((state) => state.count);')).toEqual([]);
    expect(ids('import { create } from "zustand"; interface State { count: number }; const useCurried = create<State>()(() => ({ count: 0 })); useCurried();')).toContain("local/zustand-selected:missing");
    expect(ids('import { useStore as subscribe } from "zustand"; import { store } from "@/features/orders/application/state/store/model.js"; function useLocal(selector) { return subscribe(store, selector); } useLocal();')).toContain("local/zustand-selected:missing");
    expect(ids('import { useOrdersStore as useStore, createApplicationState, selectOrdersCount, useOrdersActions } from "@/features/orders/ui/hooks/application-state/store-hooks.js"; useStore(); createApplicationState(); selectOrdersCount(snapshot); useOrdersActions();', { location: "ui/components/view.tsx" })).toEqual([]);
  });

  it("C10 preserves subscription checks through two imported wrappers", () => {
    const source = 'import { useForward } from "@/features/orders/ui/hooks/application-state/barrel.js"; ';
    expect(ids(`${source} useForward();`)).toContain("local/zustand-selected:missing");
    expect(ids(`${source} useForward(state => state);`)).toContain("local/zustand-selected:identity");
    expect(ids(`${source} useForward(state => ({ count: state.count }));`)).toContain("local/zustand-stable-selector:unstable");
    expect(ids(`${source} import { useShallow } from "zustand/react/shallow"; useForward(useShallow(state => ({ count: state.count })));`)).toEqual([]);
    expect(ids(`${source} const { count } = useForward(state => state);`, { atomicPolicy: true })).toContain("local/zustand-atomic-selector:undefined");
    const local = 'import { useStore } from "zustand"; import { store } from "@/features/orders/application/state/store/model.js"; function useBase(selector) { return useStore(store, selector); } function useForward(selector) { return useBase(selector); } ';
    expect(ids(`${local} useForward(state => state);`)).toContain("local/zustand-selected:identity");
    expect(ids(`${local} useForward(state => ({ count: state.count }));`)).toContain("local/zustand-stable-selector:unstable");
  });

  it("rejects unstable literal results and accepts imported Zustand useShallow", () => {
    expect(ids('import { create } from "zustand"; const useStore = create(() => ({ count: 0 })); useStore((state) => ({ count: state.count }));')).toContain("local/zustand-stable-selector:unstable");
    expect(ids('import { create } from "zustand"; import { useShallow } from "zustand/react/shallow"; const useStore = create(() => ({ count: 0 })); useStore(useShallow((state) => ({ count: state.count })));')).toEqual([]);
    expect(ids('import { create } from "zustand"; import * as Shallow from "zustand/shallow"; const useStore = create(() => ({ count: 0 })); useStore(Shallow.useShallow((state) => ({ count: state.count })));')).toEqual([]);
  });

  it("runs granular-selectors only for a recognized Zustand subscription in atomic mode and removes its fixer", () => {
    const code = 'import { create } from "zustand"; const useOrdersStore = create(() => ({ count: 0 })); const { count } = useOrdersStore((state) => state);';
    const diagnostics = lint(code, { atomicPolicy: true });
    expect(diagnostics.map(({ ruleId, messageId }) => `${ruleId}:${messageId}`)).toContain("local/zustand-atomic-selector:undefined");
    expect(diagnostics.find(({ ruleId }) => ruleId === "local/zustand-atomic-selector")).not.toHaveProperty("fix");
    expect(ids(code)).not.toContain("local/zustand-atomic-selector:undefined");
    expect(ids('function useOrdersStore(selector) { return selector({ count: 0 }); } const { count } = useOrdersStore((state) => state);', { atomicPolicy: true })).not.toContain("local/zustand-atomic-selector:undefined");
  });

  it("does not treat same-named local functions as Zustand APIs", () => {
    expect(ids('function useStore(value) { return value; } useStore((state) => state);')).toEqual([]);
  });

  it("checks ordinary provider consumers while avoiding an atomic policy borrowed from a different module", () => {
    const providerConsumer = 'import { useStore } from "zustand"; import { useContext } from "react"; import { StoreContext } from "@/features/orders/ui/providers/ui-state/provider.js"; const value = useStore(useContext(StoreContext), (state) => state.count);';
    expect(ids(providerConsumer, { location: "ui/components/view.tsx" })).toEqual([]);
    expect(ids('import { useStore } from "zustand"; import { useContext } from "react"; import { StoreContext } from "@/features/orders/ui/providers/ui-state/provider.js"; const { count } = useStore(useContext(StoreContext), (state) => state);', {
      location: "ui/components/view.tsx",
      architectureOverride: {
        extensions: { "ui-state": true },
        decisions: { "ui-state-engine": "zustand", "ui-state-subscriptions": "selected" },
      },
    })).not.toContain("local/zustand-atomic-selector:undefined");
  });
});
