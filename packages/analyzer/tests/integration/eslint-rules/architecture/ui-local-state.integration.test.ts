/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-ui-local-state
 * @targets package:analyzer
 * @scenario keeps local state, hook policy and Zustand retention as separate obligations
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: keeps local state, hook policy and Zustand retention as separate obligations
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { engineRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-engine.js";
import { localStateRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-local-state.js";
import { uiModelPurityRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-model-purity.js";

import { eslintPlugin, type ArchitectureOverrides } from "../eslint-compat.js";

let root!: string;
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const paths = { source: "client", features: "client/modules", packages: null, tests: null };
function file(name: string, code: string) {
  const filename = path.join(root, name);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, code);
  return filename;
}
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-ui-local-state-"));
  file("client/shared/react.ts", 'export { useState as local, useReducer, useMemo } from "react";');
  file("client/modules/orders/ui/state/store/factory.ts", "export function createState() { return {}; }");
  file("client/modules/orders/application/state/store/factory.ts", "export function createState() { return {}; }");
  file("client/modules/billing/ui/state/store/factory.ts", "export function createState() { return {}; }");
});

function lint(code: string, location: string, changes: ArchitectureOverrides = {}) {
  const architecture = {
    version: 2, layers: { ui: "ui" },
    extensions: { "ui-state": false, "client-state": false, "workflow-state": false },
    ...changes,
    decisions: { "ui-hooks": "directory", "ui-model": "directory", "ui-local-state": "components", ...changes.decisions },
  };
  const filename = file(`client/modules/orders/${location}`, code);
  return new Linter({ cwd: root }).verify(code, [{
    files: ["**/*.{ts,tsx}"], languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
    plugins: { ui: eslintPlugin({ ...localStateRules, ...engineRules, ...uiModelPurityRules }) },
    rules: Object.fromEntries([...Object.keys(localStateRules), ...Object.keys(engineRules), ...Object.keys(uiModelPurityRules)].map((name) => [`ui/${name}`, "error"])),
    settings: { monoatlas: { root, alias: "@", paths, architecture, resolverCacheKey: filename + code + JSON.stringify(architecture) } },
  }], { filename });
}
function codes(...args: Parameters<typeof lint>) { return lint(...args).map(({ ruleId, messageId }) => {
  const suffix = ruleId?.replace(/^ui\//, "") ?? "";
  if (["state-011", "state-012"].includes(suffix)) return "ui/local-state:boundary";
  if (suffix === "state-013") return "ui/local-state:runtime";
  if (/^(state|boundary)-/.test(suffix)) return "ui/engine:api";
  return `${ruleId}:${messageId}`;
}).filter((value, index, values) => values.indexOf(value) === index); }
function atomicRuleIds(...args: Parameters<typeof lint>) { return lint(...args).map(({ ruleId }) => ruleId); }
const component = 'import { useState } from "react"; export function Panel() { const [value] = useState(0); return value; }';
const hook = 'import { useState } from "react"; export function useInput() { return useState(0); }';
const managed = (engine: string) => ({ extensions: { "ui-state": true }, decisions: { "ui-state-engine": engine } });

describe("React local state ownership", () => {
  it("keeps local state, hook policy and Zustand retention as separate obligations", () => {
    expect(atomicRuleIds(hook, "ui/hooks/input.ts", { decisions: { "ui-local-state": "components" } })).toContain("ui/state-012");
    expect(atomicRuleIds('import { useState } from "react"; export function useRuntime() { const [store] = useState(() => createStore()); return store; }',
      "ui/providers/ui-state/provider.ts", managed("zustand"))).toContain("ui/state-013");
  });

  it.each(["components", "components-and-hooks"])("allows component state under %s without any state extension", (choice) => {
    expect(lint(component, "ui/components/panel.tsx", { decisions: { "ui-local-state": choice } })).toEqual([]);
    expect(lint('import { useReducer as reduce } from "react"; export default () => reduce((s) => s, 0);', "ui/components/panel.tsx", { decisions: { "ui-local-state": choice } })).toEqual([]);
  });

  it("distinguishes hooks in ui/hooks from components", () => {
    const location = "ui/hooks/input.ts";
    const decisions = { "ui-hooks": "directory" };
    expect(codes(hook, location, { decisions })).toEqual(["ui/local-state:boundary"]);
    expect(lint(hook, location, { decisions: { ...decisions, "ui-local-state": "components-and-hooks" } })).toEqual([]);
    expect(codes(hook, "ui/components/input.ts",
      { decisions: { ...decisions, "ui-local-state": "components-and-hooks" } })).toEqual(["ui/local-state:boundary"]);
  });

  it("does not treat an uppercase function outside the component boundary as a permitted component", () => {
    expect(codes(component, "ui/hooks/panel.tsx")).toEqual(["ui/local-state:boundary"]);
    expect(codes(component, "ui/other/panel.tsx")).toEqual(["ui/local-state:boundary"]);
  });

  it.each([
    'import { useState as local } from "react"; const state = local; export const useInput = () => state(0);',
    'import * as React from "react"; const { useReducer: local } = React; export function useInput() { return local((s) => s, 0); }',
    'import React from "react"; export function useInput() { return React["useState"](0); }',
    'import { local } from "@/shared/react.js"; export function useInput() { return local(0); }',
  ])("follows API provenance and aliases: %s", (code) => {
    expect(codes(code, "ui/components/input.ts")).toEqual(["ui/local-state:boundary"]);
  });

  it("ignores unrelated names, shadowed bindings and other React APIs", () => {
    expect(lint('import { useState } from "react"; export function useInput(useState) { return useState(0); }', "ui/hooks/input.ts")).toEqual([]);
    expect(lint('import { useState } from "other"; export function useInput() { return useState(0); }', "ui/hooks/input.ts")).toEqual([]);
    expect(lint('import { useContext, useEffect, useSyncExternalStore } from "react"; export function useInput() { useEffect(() => {}); return useContext(context) + useSyncExternalStore(subscribe, read); }', "ui/hooks/input.ts")).toEqual([]);
  });

  it("recognizes memo, forwardRef and anonymous default component exports without allowing nested callbacks", () => {
    expect(lint('import { memo, forwardRef, useState } from "react"; export const Panel = memo(forwardRef(() => { useState(0); return null; }));', "ui/components/panel.tsx")).toEqual([]);
    expect(lint('import { useState } from "react"; export default function () { useState(0); return null; }', "ui/components/panel.tsx")).toEqual([]);
    expect(codes('import { useState } from "react"; export function Panel() { return () => useState(0); }', "ui/components/panel.tsx")).toEqual(["ui/local-state:boundary"]);
  });

  it("does not infer a component or React API contract for arbitrary wrappers", () => {
    expect(codes('import { useState } from "react"; export const Panel = decorate(() => useState(0));',
      "ui/components/panel.tsx")).toEqual(["ui/local-state:boundary"]);
    expect(lint('import { useWrappedState } from "custom-runtime"; export function useInput() { return useWrappedState(0); }',
      "ui/components/input.ts")).toEqual([]);
  });

  it("resolves per-feature choices and does not extend feature policy to composition or tests", () => {
    expect(lint(hook, "ui/hooks/input.ts", { features: { orders: { decisions: { "ui-local-state": "components-and-hooks" } } } })).toEqual([]);
    expect(lint(hook, "composition/input.ts")).toEqual([]);
    expect(lint(hook, "ui/hooks/input.test.ts")).toEqual([]);
    expect(lint(component, "ui/components/panel.tsx", { features: { billing: { decisions: { "ui-local-state": "components-and-hooks" } } } })).toEqual([]);
  });

  it("keeps shared React state creation in its declared runtime and out of state bindings", () => {
    expect(lint('import { useReducer } from "react"; export function StateProvider() { return useReducer((s) => s, {}); }', "ui/providers/ui-state/provider.tsx", managed("react"))).toEqual([]);
    expect(lint('import { useState } from "react"; function useOwnedState() { return useState({ count: 0 }); } export function StateProvider() { return useOwnedState(); }', "ui/providers/ui-state/provider.tsx", managed("react"))).toEqual([]);
    expect(codes(hook, "ui/hooks/ui-state/use-input.ts", managed("react"))).toEqual(["ui/engine:api"]);
    expect(codes(hook, "ui/state/store/model.ts", managed("zustand"))).toEqual(["ui/engine:api"]);
  });

  it.each([
    "const [store] = useState(createState);",
    "const [store] = useState(() => createState({ initial: 1 }));",
    "const [store] = useState(() => { const initial = 1; return createState(initial); });",
    "function initialize() { return createState(); } const [store] = useState(initialize);",
    "const initialize = () => createState(); const [store] = useState(initialize);",
  ])("permits scoped lazy Zustand store retention: %s", (statement) => {
    const code = `import { useState } from "react"; import { createState } from "@/modules/orders/ui/state/store/factory.js"; export function StateProvider() { ${statement} return store; }`;
    expect(lint(code, "ui/providers/ui-state/provider.tsx", managed("zustand"))).toEqual([]);
  });

  it.each([
    "const [value] = useState(0);",
    "const [store, setStore] = useState(createState);",
    "const [store] = useState(createState());",
    "const [state] = useReducer((s) => s, {});",
  ])("rejects ordinary state and eager store creation in a Zustand runtime: %s", (statement) => {
    const code = `import { useState, useReducer } from "react"; import { createState } from "@/modules/orders/ui/state/store/factory.js"; export function StateProvider() { ${statement} return null; }`;
    expect(codes(code, "ui/providers/ui-state/provider.tsx", managed("zustand"))).toEqual(["ui/local-state:runtime"]);
  });

  it("does not grant another owner or module a runtime initialization exception", () => {
    const code = 'import { useState } from "react"; import { createState } from "@/modules/billing/ui/state/store/factory.js"; export function StateProvider() { const [store] = useState(createState); return store; }';
    expect(codes(code, "ui/providers/ui-state/provider.tsx", managed("zustand"))).toEqual(["ui/engine:api", "ui/local-state:runtime"]);
  });

  it("keeps workflow local state outside its assigned UI component and hook boundaries", () => {
    expect(atomicRuleIds(component, "ui/providers/workflow-state/provider.tsx", {
      extensions: { "workflow-state": true }, decisions: { "workflow-engine": "xstate" },
    })).toContain("ui/state-011");
  });
});

describe("declared presentation model purity", () => {
  it("rejects React runtime APIs in the selected presentation model directory", () => {
    const location = "ui/model/view-model.ts";
    for (const api of ["useState", "useReducer", "useMemo", "useContext", "useEffect"]) {
      expect(codes(`import { ${api} } from "react"; export const model = ${api};`, location,
        { decisions: { "ui-local-state": "components-and-hooks" } })).toEqual(["ui/ui-model-runtime-boundary:runtime"]);
    }
    expect(lint('import type { ReactNode } from "react"; export const label = (value: string): string => value;', location)).toEqual([]);
  });
  it("rejects store runtime values in the selected presentation model directory and their re-exports", () => {
    expect(codes('import { createStore } from "zustand/vanilla"; export const model = createStore;', "ui/model/format.ts")).toEqual(["ui/ui-model-runtime-boundary:runtime"]);
    expect(codes('export { useMemo } from "@/shared/react.js";', "ui/model/format.ts")).toEqual(["ui/ui-model-runtime-boundary:runtime"]);
    expect(lint('import type { StoreApi } from "zustand/vanilla"; export const label = (snapshot) => snapshot.name;', "ui/model/format.ts")).toEqual([]);
  });
});
