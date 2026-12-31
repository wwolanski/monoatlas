/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-state-binding-selectors
 * @targets package:analyzer
 * @scenario accepts a named selector belonging to %s
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: accepts a named selector belonging to %s
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { drainRuleObservations, ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { accessRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-access.js";

import { eslintPlugin } from "../eslint-compat.js";

let root!: string;
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
function file(name: string, code: string) {
  const target = path.join(root, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, code);
  return target;
}
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-binding-selectors-"));
  for (const feature of ["orders", "billing"]) {
    for (const layer of ["application", "ui"]) {
      file(`src/features/${feature}/${layer}/state/store/model.ts`, "export const store = {}; export const selectValue = (state) => state.value; export type Snapshot = { value: number };");
      file(`src/features/${feature}/${layer}/state/selectors/value.ts`, "export const selectValue = (state) => state.value;");
    }
  }
  file("src/features/orders/ui/hooks/ui-state/base.ts", `
    import { useStore } from "zustand";
    import { useContext } from "react";
    import { PhaseContext } from "../../providers/ui-state/phase.js";
    export function usePhase(selector) { return useStore(useContext(PhaseContext), selector); }
  `);
  file("src/features/orders/ui/hooks/ui-state/forward.ts", `
    import { usePhase } from "./base.js";
    export function useForwarded(selector) { return usePhase(selector); }
  `);
  file("src/shared/phase-hook.ts", 'export { useForwarded } from "../features/orders/ui/hooks/ui-state/forward.js";');
  file("src/shared/selectors.ts", 'export { selectValue } from "../features/orders/application/state/selectors/value";');
  file("src/shared/foreign-selectors.ts", 'export { selectValue } from "../features/billing/application/state/selectors/value";');
  file("src/features/orders/ui/state/store/phase.ts", `
    import { createStore } from "zustand/vanilla";
    export function createPhaseStore(port) { return Object.assign(createStore(() => ({ value: 0 })), { port }); }
  `);
  file("src/features/orders/ui/providers/ui-state/jsx.tsx", `
    import { createContext, useState } from "react";
    import { createPhaseStore } from "../../state/store/phase.js";
    export const PhaseContext = createContext(null);
    export function Provider({ children }) {
      const [store] = useState(createPhaseStore);
      return <PhaseContext.Provider value={store}>{children}</PhaseContext.Provider>;
    }
  `);
  file("src/features/orders/ui/providers/ui-state/object-context.ts", 'import { createContext } from "react"; export const ObjectContext = createContext(null);');
  file("src/features/orders/ui/providers/ui-state/object-provider.tsx", `
    import { useState, useMemo } from "react";
    import { ObjectContext } from "./object-context.js";
    import { createPhaseStore } from "../../state/store/phase.js";
    export function Provider({ children }) {
      const [store] = useState(() => createPhaseStore());
      const port = {};
      const context = useMemo(() => ({ store, port }), [store, port]);
      return <ObjectContext.Provider value={context}>{children}</ObjectContext.Provider>;
    }
  `);
  file("src/features/orders/ui/hooks/ui-state/object-hook.ts", `
    import { useContext } from "react";
    import { useStore } from "zustand";
    import { ObjectContext } from "../../providers/ui-state/object-context.js";
    function useLocal() { const context = useContext(ObjectContext); if (!context) throw new Error("missing"); return context; }
    export function useObject(selector) { return useStore(useLocal().store, selector); }
  `);
  file("src/features/orders/ui/providers/ui-state/split-context.ts", 'import { createContext } from "react"; export const SplitContext = createContext(null);');
  file("src/features/orders/ui/providers/ui-state/other-context.ts", 'import { createContext } from "react"; export const SplitContext = createContext(null);');
  file("src/features/orders/composition/unrelated.tsx", `
    import { SplitContext } from "../ui/providers/ui-state/other-context.js";
    export function Unrelated() { return <SplitContext value={{ unrelated: true }} />; }
  `);
  file("src/features/orders/ui/hooks/use-workspace.ts", `
    import { useState } from "react";
    export function useWorkspace(storage, key, refresh, createStore) {
      const [store, setStore] = useState(() => createStore());
      function reset() { const restored = createStore(); setStore(restored); }
      return { store, reset };
    }
  `);
  file("src/features/orders/composition/feature.tsx", `
    import { SplitContext } from "../ui/providers/ui-state/split-context.js";
    import { createPhaseStore } from "../ui/state/store/phase.js";
    import { useWorkspace } from "../ui/hooks/use-workspace.js";
    export function Feature({ children }) {
      const { store } = useWorkspace(null, "orders", () => {}, createPhaseStore);
      return <SplitContext value={store}>{children}</SplitContext>;
    }
  `);
  file("src/features/orders/ui/providers/ui-state/phase.ts", `
    import { createContext, createElement, useContext, useState, type ReactNode } from "react";
    import { createPhaseStore } from "../../state/store/phase.js";
    export const PhaseContext = createContext<ReturnType<typeof createPhaseStore> | null>(null);
    export const OtherContext = createContext<ReturnType<typeof createPhaseStore> | null>(null);
    export const UnrelatedContext = createContext({ setState() {} });
    export function useUnrelatedContext() { const value = useContext(UnrelatedContext); return value; }
    export function PhaseProvider({ children }: { children: ReactNode }) {
      const [store] = useState(createPhaseStore);
      return createElement(PhaseContext.Provider, { value: store }, children);
    }
    export function useUnrelatedValue() { return { setState: () => {} }; }
    export function usePhaseStore() {
      const store = useContext(PhaseContext);
      if (!store) throw new Error("Missing phase provider");
      return store;
    }
  `);
});

function lintDetailed(code: string, { owner = "application-state", layout = "directory", engine = "zustand", binding = "hooks", consumer = false, disableDirect = false, disableSelector = false } = {}) {
  const filename = file(consumer ? "src/features/orders/ui/components/view.tsx" : `src/features/orders/ui/hooks/${owner}/use-value.ts`, code);
  const architecture = {
    version: 2, extensions: { "client-state": true, "ui-state": true },
    decisions: {
      "state-engine": "zustand", "state-binding": binding, "state-selectors": layout,
      "ui-state-engine": engine, "ui-state-binding": binding, "ui-state-selectors": layout, "ui-state-access": "actions",
    },
  };
  return new Linter({ cwd: root }).verify(code, [{
    files: ["**/*.{ts,tsx}"], languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
    plugins: { state: eslintPlugin(accessRules) }, rules: { ...Object.fromEntries(Object.keys(accessRules).map((name) => [`state/${name}`, "error"])), ...(disableDirect ? { "state/state-022": "off" } : {}), ...(disableSelector ? { "state/state-010": "off" } : {}) },
    settings: { monoatlas: { root, alias: "@", paths: { source: "src", features: "src/features", packages: null, tests: null }, architecture, resolverCacheKey: JSON.stringify(architecture) } },
  }], { filename });
}
function lint(code: string, options: Parameters<typeof lintDetailed>[1] = {}) {
  return lintDetailed(code, options).map((message) => message.messageId ?? message.message);
}

const contextSources = [
  ["factory", "", "createPhaseStore()"],
  ["direct context", "", "useContext(PhaseContext)!"],
  ["local context function", `function useLocalPhaseStore() {
    const store = useContext(PhaseContext);
    if (!store) throw new Error("Missing phase provider");
    return store;
  }`, "useLocalPhaseStore()"],
  ["imported context function", "", "usePhaseStore()"],
  ["destructured store", "const { store } = { store: useContext(PhaseContext)! };", "store"],
];
const contextImports = `
  import { useContext } from "react";
  import { useStore } from "zustand";
  import { createPhaseStore } from "../../state/store/phase.js";
  import { PhaseContext, usePhaseStore } from "../../providers/ui-state/phase.js";
  import { selectValue } from "../../state/selectors/value.js";
`;

function lintWithEvidence(source: string, ruleId: string) {
  vi.stubEnv(ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE, "1");
  try {
    const diagnostics = lint(source, { owner: "ui-state" });
    const evidence = drainRuleObservations().filter((record) => record.ruleId === ruleId);
    const filename = path.relative(process.cwd(), path.join(root, "src/features/orders/ui/hooks/ui-state/use-value.ts"));
    expect(evidence).toMatchObject([{ ruleId, status: "completed", scope: { paths: [filename], coverage: "observed" } }]);
    return diagnostics;
  } finally {
    drainRuleObservations();
    vi.unstubAllEnvs();
  }
}

describe("state binding ownership and selected projections", () => {
  it.each(["application-state", "ui-state"])("accepts a named selector belonging to %s", (owner) => {
    const layer = owner === "ui-state" ? "ui" : "application";
    expect(lint(`import { useStore } from "zustand";
      import { store } from "@/features/orders/${layer}/state/store/model";
      import { selectValue } from "@/features/orders/${layer}/state/selectors/value";
      export const useValue = () => useStore(store, selectValue);`, { owner })).toEqual([]);
  });

  it.each([
    "useStore(store)", "useStore(store, state => state.value)", "useStore(store, selectValue)",
  ])("rejects subscriptions bypassing the selected directory: %s", (call) => {
    expect(lint(`import { useStore } from "zustand";
      import { store, selectValue } from "@/features/orders/application/state/store/model";
      export const useValue = () => ${call};`)).toContain("selector");
  });

  it.each([
    ['import { useStore as subscribe } from "zustand";', "subscribe(store, state => state.value)"],
    ['import * as Zustand from "zustand";', "Zustand.useStore(store, state => state.value)"],
    ['import { useStore } from "zustand/react";', "useStore(store, state => state.value)"],
  ])("recognizes aliased and namespace subscription APIs", (api, call) => {
    expect(lint(`${api}
      import { store } from "@/features/orders/application/state/store/model";
      export const useValue = () => ${call};`)).toContain("selector");
  });

  it("accepts a selector through a neutral barrel, immutable alias and useShallow", () => {
    expect(lint(`import { useStore } from "zustand";
      import { useShallow as shallow } from "zustand/react/shallow";
      import { store } from "@/features/orders/application/state/store/model";
      import { selectValue } from "@/shared/selectors";
      const select = selectValue;
      export const useValue = () => useStore(store, shallow(select));`)).toEqual([]);
  });

  it("accepts namespace selector members and the shallow re-export", () => {
    expect(lint(`import { useStore } from "zustand/react";
      import { useShallow } from "zustand/shallow";
      import { store } from "@/features/orders/application/state/store/model";
      import * as selectors from "@/features/orders/application/state/selectors/value";
      export const useValue = () => useStore(store, useShallow(selectors.selectValue));`)).toEqual([]);
  });

  it("STATE-022 enforces the actual direct store selector without extending STATE-010", () => {
    const source = `import { useStore } from "zustand";
      import { store } from "@/features/orders/application/state/store/model";
      import { selectValue } from "@/features/orders/application/state/selectors/value";
      export const View = () => useStore(store, SELECTOR);`;
    const options = { binding: "direct", consumer: true };
    expect(lint(source.replace("SELECTOR", "selectValue"), options)).toEqual([]);
    expect(lint(source.replace("SELECTOR", "state => state.value"), options)).toEqual(["directSelector"]);
    expect(lint(source.replace("SELECTOR", "state => state.value"), { ...options, disableDirect: true })).toEqual([]);
    expect(lint(source.replace(", SELECTOR", ""), options)).toEqual(["directSelector"]);
    expect(lint(source.replace("SELECTOR", "state => state.value"), { ...options, layout: "colocated" })).toEqual([]);
    const uiSource = `import { useStore } from "zustand";
      import { createPhaseStore } from "@/features/orders/ui/state/store/phase";
      import { selectValue } from "@/features/orders/ui/state/selectors/value";
      export const View = () => useStore(createPhaseStore(), SELECTOR);`;
    expect(lint(uiSource.replace("SELECTOR", "selectValue"), options)).toEqual([]);
    expect(lint(uiSource.replace("SELECTOR", "state => state.value"), options)).toEqual(["directSelector"]);
  });

  it("C05 accepts only a transparent delegation of the same snapshot", () => {
    const source = `import { useStore } from "zustand";
      import { store } from "@/features/orders/application/state/store/model";
      import { selectValue } from "@/features/orders/application/state/selectors/value";
      const field = "value";
      export const useValue = () => useStore(store, SELECTOR);`;
    expect(lint(source.replace("SELECTOR", "s => selectValue(s, field)"))).toEqual([]);
    for (const selector of ["s => selectValue(s, s.value)", "s => selectValue(s) + s.tax", "s => selectValue({ ...s })"]) {
      expect(lint(source.replace("SELECTOR", selector))).toContain("selector");
    }
  });

  it.each(contextSources)("C02 recognizes the same store through a %s", (_variant, setup, store) => {
    const source = `${contextImports}
      ${setup}
      export const useValue = () => useStore(${store}, selectValue);
    `;
    expect(lintWithEvidence(source, "STATE-010")).toEqual([]);
    expect(lintWithEvidence(source.replace(", selectValue)", ", state => state.value)"), "STATE-010"))
      .toEqual(["selector"]);
  });

  it.each(contextSources)("C06 identifies a raw write through a %s", (_variant, setup, store) => {
    const source = `${contextImports}
      ${setup}
      export const useReset = () => (${store}).setState({ value: 0 });
    `;
    expect(lintWithEvidence(source, "STATE-009")).toEqual(["write"]);
  });

  it("recognizes an owned store inside a memoized context object", () => {
    const source = `import { useContext } from "react"; import { useStore } from "zustand";
      import { ObjectContext } from "../../providers/ui-state/object-context.js";
      import { selectValue } from "../../state/selectors/value.js";
      function useLocal() { const context = useContext(ObjectContext); if (!context) throw new Error("missing"); return context; }
      export const useValue = () => useStore(useLocal().store, SELECTOR);
      export function reset() { const { store } = useLocal(); store.setState({ value: 0 }); }`;
    expect(lint(source.replace("SELECTOR", "selectValue"), { owner: "ui-state" })).toEqual(["write"]);
    expect(lint(source.replace("SELECTOR", "state => state.value"), { owner: "ui-state" })).toEqual(["selector", "write"]);
    expect(lint(source.replace("SELECTOR", "state => state.value").replace("useLocal().store", "useLocal().port").replace("store.setState", "port.setState").replace("{ store }", "{ port }"), { owner: "ui-state" })).toEqual([]);
    expect(lint(source.replace("SELECTOR", "state => state.value").replace("useLocal().store", "useLocal().port.store").replace("store.setState", "port.store.setState").replace("{ store }", "{ port }"), { owner: "ui-state" })).toEqual([]);
    const provider = path.join(root, "src/features/orders/ui/providers/ui-state/object-provider.tsx");
    const original = fs.readFileSync(provider, "utf8");
    try {
      fs.writeFileSync(provider, original.replace("({ store, port })", "({ store: port, port })"));
      expect(lint(source.replace("SELECTOR", "state => state.value"), { owner: "ui-state" })).toEqual([]);
      fs.writeFileSync(provider, original.replace("const context =", "const useMemo = callback => callback(); const context ="));
      expect(lint(source.replace("SELECTOR", "state => state.value"), { owner: "ui-state" })).toEqual([]);
    } finally { fs.writeFileSync(provider, original); }
  });

  it("follows a selector through a local context function in an imported hook", () => {
    const source = `import { useObject } from "./object-hook.js";
      import { selectValue } from "../../state/selectors/value.js";
      export const useGood = () => useObject(selectValue);
      export const useBad = () => useObject(state => state.value);`;
    expect(lint(source, { owner: "ui-state" })).toEqual(["selector"]);
  });

  it("enforces the actual selector passed by a component through a proven hook", () => {
    const source = `import { useObject } from "@/features/orders/ui/hooks/ui-state/object-hook";
      import { selectValue } from "@/features/orders/ui/state/selectors/value";
      export const Good = () => useObject(selectValue);
      export const Bad = () => useObject(state => state.value);`;
    expect(lint(source, { consumer: true })).toEqual(["selector"]);
    const foreign = source.replace("@/features/orders/ui/state/selectors/value", "@/features/billing/ui/state/selectors/value").replace("state => state.value", "selectValue");
    expect(lint(foreign, { consumer: true })).toContain("selector");
    expect(lint(source, { consumer: true, disableSelector: true })).toEqual([]);
    expect(lint(source, { consumer: true, layout: "colocated" })).toEqual([]);
    expect(lint(source.replace("useObject(state => state.value)", "useObject(selectValue)"), { consumer: true })).toEqual([]);
    expect(lint(source.replace("import { useObject }", "import { useObject as imported }").replace("export const Bad = () =>", "export const Bad = (useObject) =>").replace("useObject(selectValue)", "imported(selectValue)"), { consumer: true })).toEqual([]);
  });

  it("recognizes a JSX provider only when its value comes from the Zustand factory", () => {
    const source = `${contextImports.replace("../../providers/ui-state/phase.js", "../../providers/ui-state/jsx.js")}
      export const useValue = () => useStore(useContext(PhaseContext), state => state.value);`;
    expect(lint(source, { owner: "ui-state" })).toEqual(["selector"]);
    const provider = path.join(root, "src/features/orders/ui/providers/ui-state/jsx.tsx");
    const original = fs.readFileSync(provider, "utf8");
    try {
      fs.writeFileSync(provider, original.replace("value={store}", "value={{ setState() {} }}"));
      expect(lint(source, { owner: "ui-state" })).toEqual([]);
    } finally { fs.writeFileSync(provider, original); }
    expect(lint(source, { owner: "ui-state" })).toEqual(["selector"]);
    const factory = path.join(root, "src/features/orders/ui/state/store/phase.ts");
    const factoryOriginal = fs.readFileSync(factory, "utf8");
    try {
      fs.writeFileSync(factory, 'import { createStore } from "zustand/vanilla"; export function createPhaseStore() { return createStore()(() => ({})); }');
      expect(lint(source, { owner: "ui-state" })).toEqual(["selector"]);
      fs.writeFileSync(factory, 'import { createStore } from "zustand/vanilla"; export function createPhaseStore() { return createStore(); }');
      expect(lint(source, { owner: "ui-state" })).toEqual([]);
    } finally { fs.writeFileSync(factory, factoryOriginal); }
  });

  it("recognizes an owned context wired through a parameterized workspace hook", () => {
    const source = `import { useContext } from "react"; import { useStore } from "zustand";
      import { SplitContext } from "../../providers/ui-state/split-context.js";
      import { selectValue } from "../../state/selectors/value.js";
      export function useValue() { const store = useContext(SplitContext); if (!store) throw new Error("missing"); return useStore(store, selectValue); }`;
    expect(lintWithEvidence(source, "STATE-010")).toEqual([]);
    expect(lintWithEvidence(source.replace("selectValue);", "state => state.value);"), "STATE-010")).toEqual(["selector"]);
  });

  it("leaves a workspace provider unresolved when its setter can replace the owned store", () => {
    const helper = path.join(root, "src/features/orders/ui/hooks/use-workspace.ts");
    const original = fs.readFileSync(helper, "utf8");
    const source = `import { useContext } from "react"; import { useStore } from "zustand";
      import { SplitContext } from "../../providers/ui-state/split-context.js";
      export const useValue = () => useStore(useContext(SplitContext), state => state.value);`;
    try {
      fs.writeFileSync(helper, original.replace("setStore(restored)", "setStore({ unrelated: true })"));
      vi.stubEnv(ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE, "1");
      expect(lint(source, { owner: "ui-state" })).toEqual([]);
      const evidence = drainRuleObservations().find((record) => record.ruleId === "STATE-010");
      expect(evidence).toMatchObject({ status: "completed", scope: { coverage: "unknown" } });
    } finally { fs.writeFileSync(helper, original); drainRuleObservations(); vi.unstubAllEnvs(); }
  });

  it("keeps a shadowed workspace hook unresolved instead of borrowing the import", () => {
    const provider = path.join(root, "src/features/orders/composition/feature.tsx");
    const original = fs.readFileSync(provider, "utf8");
    const source = `import { useContext } from "react"; import { useStore } from "zustand";
      import { SplitContext } from "../../providers/ui-state/split-context.js";
      export const useValue = () => useStore(useContext(SplitContext), state => state.value);`;
    try {
      fs.writeFileSync(provider, original.replace("Feature({ children })", "Feature({ children, useWorkspace })"));
      vi.stubEnv(ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE, "1");
      expect(lint(source, { owner: "ui-state" })).toEqual([]);
      const evidence = drainRuleObservations().find((record) => record.ruleId === "STATE-010");
      expect(evidence).toMatchObject({ status: "completed", scope: { coverage: "unknown" } });
    } finally { fs.writeFileSync(provider, original); drainRuleObservations(); vi.unstubAllEnvs(); }
  });

  it("C03 reports only the bad consumer of two local selector wrappers", () => {
    const source = `${contextImports}
      function usePhase(selector) { return useStore(useContext(PhaseContext)!, selector); }
      function useForwarded(selector) { return usePhase(selector); }
      export const useGood = () => useForwarded(selectValue);
      export const useBad = () => useForwarded(state => state.value);`;
    expect(lint(source.replace("state => state.value", "selectValue"), { owner: "ui-state" })).toEqual([]);
    expect(lint(source, { owner: "ui-state" })).toEqual(["selector"]);
    const [diagnostic] = lintDetailed(source, { owner: "ui-state" });
    const line = source.split("\n").findIndex((text) => text.includes("useBad")) + 1;
    expect(diagnostic).toMatchObject({ messageId: "selector", line,
      column: source.split("\n")[line - 1].indexOf("state =>") + 1 });
  });

  it("C03 follows two imported wrappers through a neutral re-export", () => {
    const source = `${contextImports}
      import { useForwarded } from "@/shared/phase-hook";
      export const useGood = () => useForwarded(selectValue);
      export const useBad = () => useForwarded(state => state.value);`;
    expect(lint(source.replace("state => state.value", "selectValue"), { owner: "ui-state" })).toEqual([]);
    expect(lint(source, { owner: "ui-state" })).toEqual(["selector"]);
    const barrel = path.join(root, "src/shared/phase-hook.ts");
    const original = fs.readFileSync(barrel, "utf8");
    try {
      fs.writeFileSync(barrel, 'export { useUnrelatedValue as useForwarded } from "../features/orders/ui/providers/ui-state/phase.js";');
      expect(lint(source, { owner: "ui-state" })).toEqual([]);
    } finally { fs.writeFileSync(barrel, original); }
    expect(lint(source, { owner: "ui-state" })).toEqual(["selector"]);
  });

  it("C08 follows only unanimous terminating local return paths", () => {
    const source = `${contextImports}
      import { OtherContext } from "../../providers/ui-state/phase.js";
      function useCurrent() {
        if (flag) return useContext(PhaseContext)!;
        return useContext(CONTEXT)!;
      }
      export const useValue = () => useStore(useCurrent(), state => state.value);`;
    expect(lint(source.replace("CONTEXT", "PhaseContext"), { owner: "ui-state" })).toEqual(["selector"]);
    const ambiguous = source.replace("CONTEXT", "OtherContext");
    vi.stubEnv(ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE, "1");
    try {
      expect(lint(ambiguous, { owner: "ui-state" })).toEqual([]);
      const evidence = drainRuleObservations().find((record) => record.ruleId === "STATE-010");
      expect(evidence).toMatchObject({ status: "completed", scope: { coverage: "unknown" } });
      expect(evidence?.scope.description).toContain("unresolved or ambiguous");
    } finally { drainRuleObservations(); vi.unstubAllEnvs(); }
    const namespace = `${contextImports}
      import * as contexts from "../../providers/ui-state/phase.js";
      function useCurrent() {
        if (flag) return useContext(contexts.PhaseContext)!;
        return useContext(contexts.OtherContext)!;
      }
      export const useValue = () => useStore(useCurrent(), state => state.value);`;
    expect(lint(namespace, { owner: "ui-state" })).toEqual([]);
    expect(lint(namespace.replace("contexts.OtherContext", "contexts.PhaseContext"), { owner: "ui-state" })).toEqual(["selector"]);
    expect(lint(`${contextImports}
      function cyclic() { return cyclic(); }
      export const useValue = () => useStore(cyclic(), state => state.value);`, { owner: "ui-state" })).toEqual([]);
    expect(lint(`${contextImports}
      function useCurrent() { return useContext(PhaseContext)!; }
      useCurrent = () => ({ setState() {} });
      export const useValue = () => useStore(useCurrent(), state => state.value);`, { owner: "ui-state" })).toEqual([]);
  });

  it("does not infer a raw store from an unrelated imported function or a reassigned alias", () => {
    expect(lint(`${contextImports}
      import { UnrelatedContext, useUnrelatedContext } from "../../providers/ui-state/phase.js";
      export const reset = () => useUnrelatedContext().setState();
      export const useValue = () => useStore(useContext(UnrelatedContext), state => state.value);`, { owner: "ui-state" })).toEqual([]);
    expect(lint(`${contextImports}
      import { useUnrelatedValue } from "../../providers/ui-state/phase.js";
      export const reset = () => useUnrelatedValue().setState();`, { owner: "ui-state" })).toEqual([]);
    expect(lint(`${contextImports}
      import { useUnrelatedValue } from "../../providers/ui-state/phase.js";
      export const useValue = () => useStore(useUnrelatedValue(), state => state.value);`, { owner: "ui-state" })).toEqual([]);
    expect(lint(`${contextImports}
      let value = useContext(PhaseContext)!;
      value = { setState() {} };
      export const reset = () => value.setState();`, { owner: "ui-state" })).toEqual([]);
  });

  it.each([
    "@/features/orders/ui/state/selectors/value",
    "@/features/billing/application/state/selectors/value",
    "@/shared/foreign-selectors",
  ])("rejects another state owner through %s", (source) => {
    expect(lint(`import { selectValue } from "${source}"; export { selectValue };`)).toContain("owner");
  });

  it("preserves owner checks for require and dynamic imports", () => {
    for (const expression of ["require", "import"]) {
      expect(lint(`export const other = ${expression}("@/features/billing/application/state/selectors/value");`)).toContain("owner");
    }
  });

  it("also enforces the owner of native React UI bindings", () => {
    expect(lint('import { selectValue } from "@/features/orders/application/state/selectors/value"; export { selectValue };',
      { owner: "ui-state", engine: "react" })).toContain("owner");
  });

  it("reports owner and required-binding violations independently for the same import", () => {
    expect(lint('import { store } from "@/features/billing/application/state/store/model"; export { store };').sort())
      .toEqual(["binding", "owner"]);
  });

  it("does not demand dummy selector imports in action-only or type-only hooks", () => {
    expect(lint(`import type { Snapshot } from "@/features/orders/ui/state/store/model";
      import { store } from "@/features/orders/application/state/store/model";
      export const useActions = (): Snapshot => store.getState().actions;`)).toEqual([]);
  });

  it("allows inline projections beside state when no separate selector boundary was selected", () => {
    expect(lint(`import { useStore } from "zustand";
      import { store } from "@/features/orders/application/state/store/model";
      export const useValue = () => useStore(store, state => state.value);`, { layout: "colocated" })).toEqual([]);
  });
});

it("attests the repository seed-design binding through its owned workspace provider", () => {
  const root = process.cwd();
  const relative = "apps/web/src/features/seed-design/ui/hooks/application-state/use-seed-design.ts";
  const filename = path.resolve(root, relative);
  const code = fs.readFileSync(filename, "utf8");
  const architecture = { version: 2, extensions: { "client-state": true }, decisions: {
    "state-engine": "zustand", "state-binding": "hooks", "state-access": "actions", "state-selectors": "directory", "state-subscriptions": "atomic",
  } };
  vi.stubEnv(ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE, "1");
  try {
    const messages = new Linter({ cwd: root }).verify(code, [{
      files: ["**/*.ts"], languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
      plugins: { state: eslintPlugin(accessRules) }, rules: { "state/state-010": "error" },
      settings: { monoatlas: { root, alias: "@web", paths: { source: "apps/web/src", features: "apps/web/src/features", packages: null, tests: "apps/web/tests" }, architecture } },
    }], { filename });
    expect(messages).toEqual([]);
    expect(drainRuleObservations()).toMatchObject([{ ruleId: "STATE-010", status: "completed", scope: { paths: [relative], coverage: "observed" } }]);
  } finally { drainRuleObservations(); vi.unstubAllEnvs(); }
});
