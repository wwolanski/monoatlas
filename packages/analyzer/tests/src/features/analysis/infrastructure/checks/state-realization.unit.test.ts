import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createStateRealizationProject, observeStateRealization } from "../../../../../../src/features/analysis/infrastructure/checks/state-realization.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture(definition: string, consumer: string, engine: "zustand" | "react" | "custom" = "zustand") {
  const root = mkdtempSync(path.join(os.tmpdir(), "state-realization-")); roots.push(root);
  writeFileSync(path.join(root, "store.tsx"), definition);
  writeFileSync(path.join(root, "consumer.tsx"), consumer);
  return observeStateRealization({ root, definitionFiles: ["store.tsx"], productionFiles: ["consumer.tsx"], engine });
}

describe("state realization facts", () => {
  it("shares a workspace compiler project without sharing scope evidence", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "state-realization-")); roots.push(root);
    writeFileSync(path.join(root, "a.ts"), 'import { create } from "zustand"; export const a = create(() => ({ value: 1 }));');
    writeFileSync(path.join(root, "b.ts"), 'import { create } from "zustand"; export const b = create(() => ({ value: 2 }));');
    writeFileSync(path.join(root, "consumer.ts"), 'import { a } from "@scope/a"; import { b } from "@scope/b"; b.getState();');
    const files = ["a.ts", "b.ts", "consumer.ts"];
    const importEdges = [
      { path: "consumer.ts", specifier: "@scope/a", target: "a.ts" },
      { path: "consumer.ts", specifier: "@scope/b", target: "b.ts" },
    ];
    const project = createStateRealizationProject({ root, files, importEdges });
    const run = (definition: string, productionFiles: string[], shared: boolean) => observeStateRealization({
      root, definitionFiles: [definition], productionFiles, engine: "zustand", importEdges, ...(shared ? { project } : {}),
    });
    const a = run("a.ts", ["consumer.ts"], true);
    const b = run("b.ts", ["consumer.ts"], true);
    expect(a).toEqual(run("a.ts", ["consumer.ts"], false));
    expect(b).toEqual(run("b.ts", ["consumer.ts"], false));
    expect(a.definitions[0]?.consumers).toHaveLength(0);
    expect(b.definitions[0]?.consumers).toHaveLength(1);
    expect(run("b.ts", [], true).definitions[0]?.consumers).toHaveLength(0);
    expect(() => run("outside.ts", [], true)).toThrow("does not cover");
  });
  it("links a curried factory result to its production read, but not creation or imports", () => {
    const definition = 'import { createStore } from "zustand/vanilla"; export function make() { return createStore()(() => ({ value: 1 })); }';
    expect(fixture(definition, 'import { make } from "./store"; const store = make(); store.getState();').definitions[0]?.consumers).toHaveLength(1);
    expect(fixture(definition, 'import { make } from "./store"; const store = make();').definitions[0]?.consumers).toHaveLength(0);
  });
  it("recognizes snapshot factories and subscriptions to their React-owned instances", () => {
    const definition = 'import { createStore } from "zustand/vanilla"; export function make() { return createStore<State>()(() => initialState()); }';
    const consumer = 'import { useState, useMemo } from "react"; import { make } from "./store"; const [store] = useState(() => make()); store.subscribe(() => {}); const composition = useMemo(() => { const store = make(); return { store }; }, []); composition.store.subscribe(() => {});';
    expect(fixture(definition, consumer).definitions[0]?.consumers).toHaveLength(2);
    expect(fixture(definition, 'import { useState } from "react"; import { make } from "./store"; const [store] = useState(() => make()); const other = { subscribe() {} }; other.subscribe();').definitions[0]?.consumers).toHaveLength(0);
    expect(fixture(definition, 'import { make } from "./store"; function useState(f) { return [f()]; } const [store] = useState(() => make()); store.subscribe();').definitions[0]?.consumers).toHaveLength(0);
  });
  it("recognizes Object.assign on a store and rejects a shadowed Object", () => {
    const source = 'import { createStore } from "zustand/vanilla"; export function make(port) { return Object.assign(createStore(() => port.getSnapshot()), { port }); }';
    expect(fixture(source, 'import { make } from "./store"; make({}).subscribe();').definitions[0]?.consumers).toHaveLength(1);
    expect(fixture('const Object = { assign: (...args) => args[0] }; ' + source, '').definitions).toHaveLength(0);
  });
  it("does not equate another store or an empty store with the required instance", () => {
    const definition = 'import { create } from "zustand"; export const own = create(() => ({ value: 1 }));';
    expect(fixture(definition, 'import { own } from "./store"; const other = { getState() {} }; other.getState();').definitions[0]?.consumers).toHaveLength(0);
    expect(fixture('import { create } from "zustand"; export const own = create(() => ({}));', '').definitions).toHaveLength(0);
  });
  it("does not count a type-only engine import as a runtime definition", () => {
    const definition = 'import type { create } from "zustand"; export const store = create(() => ({ value: 1 }));';
    expect(fixture(definition, '').definitions).toEqual([]);
  });
  it("requires a context consumer as well as a provider", () => {
    const definition = 'import { createContext } from "react"; export const Context = createContext(null);';
    expect(fixture(definition, 'import { Context } from "./store"; const view = <Context.Provider value={1} />;', "react").definitions[0]?.consumers).toHaveLength(0);
    expect(fixture(definition, 'import { useContext, useState } from "react"; import { Context } from "./store"; const value = useState(1); const view = <Context.Provider value={value} />; useContext(Context);', "react").definitions[0]?.consumers).toHaveLength(1);
  });
  it("recognizes a role-owned React hook only when called by a consumer", () => {
    const definition = 'import { useState } from "react"; export function useCounter() { return useState(0); }';
    expect(fixture(definition, 'import { useCounter } from "./store"; useCounter();', "react").definitions[0]?.consumers).toHaveLength(1);
    expect(fixture(definition, 'import { useCounter } from "./store";', "react").definitions[0]?.consumers).toHaveLength(0);
  });
  it.each(["explorer", "architecture-explorer"])("links %s role state through its real React provider and context hook", (feature) => {
    const root = process.cwd();
    const prefix = `apps/web/src/features/${feature}/ui`;
    const store = `${prefix}/state/store/store.ts`;
    const context = `${prefix}/providers/ui-state/context.ts`;
    const provider = `${prefix}/providers/ui-state/provider.tsx`;
    const hook = `${prefix}/hooks/ui-state/${feature === "explorer" ? "use-explorer" : "use-explorer-state"}.ts`;
    const importEdges = [
      { path: provider, specifier: `@web/features/${feature}/ui/state/store/store.js`, target: store },
      { path: provider, specifier: `@web/features/${feature}/ui/providers/ui-state/context.js`, target: context },
      { path: hook, specifier: `@web/features/${feature}/ui/providers/ui-state/context.js`, target: context },
    ];
    const observe = (productionFiles: string[]) => observeStateRealization({ root, definitionFiles: [store], productionFiles, engine: "react", importEdges });
    const noRuntime = observe([]);
    expect(noRuntime.definitions.length).toBeGreaterThan(0);
    expect(noRuntime.definitions.every((item) => item.consumers.length === 0)).toBe(true);
    const providerOnly = observe([provider, context]);
    expect(providerOnly.definitions.every((item) => item.consumers.length === 0)).toBe(true);
    const used = observe([provider, context, hook]);
    expect(used.definitions.some((item) => item.consumers.some((consumer) => consumer.path === hook))).toBe(true);
  });
  it("does not credit a context backed by a different initializer", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "state-realization-")); roots.push(root);
    writeFileSync(path.join(root, "store.ts"), 'export function initialState() { return { value: 1 }; }');
    writeFileSync(path.join(root, "other.ts"), 'export function initialState() { return { value: 2 }; }');
    writeFileSync(path.join(root, "context.ts"), 'import { createContext } from "react"; export const Context = createContext(null);');
    writeFileSync(path.join(root, "provider.tsx"), 'import { useState } from "react"; import { initialState } from "./other"; import { Context } from "./context"; const [state] = useState(initialState); const view = <Context.Provider value={{ state }} />;');
    writeFileSync(path.join(root, "consumer.ts"), 'import { useContext } from "react"; import { Context } from "./context"; useContext(Context);');
    const result = observeStateRealization({ root, definitionFiles: ["store.ts"], productionFiles: ["provider.tsx", "consumer.ts"], engine: "react" });
    expect(result.definitions).toHaveLength(1);
    expect(result.definitions[0]?.consumers).toHaveLength(0);
  });
  it.each([["initialGlobalState", "reduceGlobalState"], ["seed", "advance"]])("links typed React state %s and reducer %s through its provider", (initial, reducer) => {
    const root = mkdtempSync(path.join(os.tmpdir(), "state-realization-")); roots.push(root);
    const files = ["state.ts", "context.ts", "provider.tsx", "consumer.ts"];
    writeFileSync(path.join(root, "state.ts"), `interface GlobalState { selectedWorkspaceId: string | null; sidebarCollapsed: boolean }; export const ${initial}: GlobalState = { selectedWorkspaceId: null, sidebarCollapsed: false }; export function ${reducer}(state: GlobalState, action: any): GlobalState { switch (action.type) { case "selected": return { ...state, selectedWorkspaceId: action.id }; default: return ${initial}; } }`);
    writeFileSync(path.join(root, "context.ts"), 'import { createContext } from "react"; export const GlobalStateContext = createContext(null);');
    writeFileSync(path.join(root, "provider.tsx"), `import { useMemo, useReducer } from "react"; import { GlobalStateContext } from "@app/context"; import { ${initial}, ${reducer} } from "@app/state"; const [state, dispatch] = useReducer(${reducer}, ${initial}); const value = useMemo(() => ({ state, dispatch }), [state, dispatch]); const provider = <GlobalStateContext.Provider value={value} />;`);
    writeFileSync(path.join(root, "consumer.ts"), 'import { useContext } from "react"; import { GlobalStateContext } from "@app/context"; export function useGlobalState() { return useContext(GlobalStateContext); }');
    const importEdges = [
      { path: "provider.tsx", specifier: "@app/context", target: "context.ts" },
      { path: "provider.tsx", specifier: "@app/state", target: "state.ts" },
      { path: "consumer.ts", specifier: "@app/context", target: "context.ts" },
    ];
    const project = createStateRealizationProject({ root, files, importEdges });
    const observe = (productionFiles: string[]) => observeStateRealization({ root, definitionFiles: ["state.ts"], productionFiles, engine: "react", project });
    expect(observe([]).definitions.map(({ site }) => site.symbol).sort()).toEqual([initial, reducer].sort());
    expect(observe(["provider.tsx"]).definitions.every(({ consumers }) => consumers.length === 0)).toBe(true);
    const used = observe(["provider.tsx", "consumer.ts"]);
    expect(used.definitions.every(({ consumers }) => consumers.some(({ path }) => path === "consumer.ts"))).toBe(true);
  });
  it("does not recognize empty or mutable React initial values as definitions", () => {
    expect(fixture('export const initialGlobalState = {}; export let initialOtherState = { value: 1 };', '', "react").definitions).toEqual([]);
  });
  it("does not infer state from familiar names without a typed reducer relationship", () => {
    const source = 'export const initialGlobalState = { value: 1 }; export function reduceGlobalState(a: number, b: number): number { return a + b; }';
    expect(fixture(source, '', "react").definitions).toEqual([]);
  });
  it("links the seed-design factory to the browser project's getState calls", () => {
    const root = process.cwd();
    const definition = "apps/web/src/features/seed-design/application/state/store/seed-design-store.ts";
    const consumer = "apps/web/src/features/seed-design/composition/browser-projects.tsx";
    const result = observeStateRealization({ root, definitionFiles: [definition], productionFiles: [consumer], engine: "zustand",
      importEdges: [{ path: consumer, specifier: "@web/features/seed-design/application/state/store/seed-design-store.js", target: definition }] });
    expect(result.definitions.find((item) => item.site.symbol === "createSeedDesignStore")?.consumers.length).toBeGreaterThan(0);
  });
  it("links a Zustand provider to its own context subscription, not provider construction or another context", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "zustand-context-realization-")); roots.push(root);
    writeFileSync(path.join(root, "store.ts"), 'import * as Vanilla from "zustand/vanilla"; export function createStore() { return Vanilla.createStore()(() => ({ value: 1 })); }');
    writeFileSync(path.join(root, "other.ts"), 'import * as Vanilla from "zustand/vanilla"; export function createOther() { return Vanilla.createStore()(() => ({ value: 2 })); }');
    writeFileSync(path.join(root, "context.ts"), 'import { createContext } from "react"; export const Context = createContext(null); export const OtherContext = createContext(null);');
    writeFileSync(path.join(root, "provider.tsx"), 'import { useState } from "react"; import { createStore } from "./store"; import { createOther } from "./other"; import { Context, OtherContext } from "./context"; export function Providers({ children }) { const [store] = useState(createStore); const [other] = useState(createOther); return <Context.Provider value={store}><OtherContext.Provider value={other}>{children}</OtherContext.Provider></Context.Provider>; }');
    const file = path.join(root, "consumer.ts");
    const setup = 'import { useContext } from "react"; import { Context, OtherContext } from "./context"; function useStoreFromContext() { const store = useContext(Context); if (!store) throw new Error("missing"); return store; } ';
    const run = (consumer: string) => {
      writeFileSync(file, consumer);
      return observeStateRealization({ root, definitionFiles: ["store.ts"], productionFiles: ["context.ts", "provider.tsx", "consumer.ts"], engine: "zustand" });
    };
    expect(run(setup).definitions[0]?.consumers).toHaveLength(0);
    expect(run(`${setup} import { useStore } from "zustand"; useStore(useStoreFromContext(), state => state.value);`).definitions[0]?.consumers).toMatchObject([{ path: "consumer.ts" }]);
    expect(run(`${setup} import { useStore } from "zustand"; useStore(useContext(OtherContext), state => state.value);`).definitions[0]?.consumers).toHaveLength(0);
    expect(run(`${setup} import type { useStore } from "zustand"; useStore(useStoreFromContext(), state => state.value);`).definitions[0]?.consumers).toHaveLength(0);
    expect(run(`${setup} function useStore(value) { return value; } useStore(useStoreFromContext());`).definitions[0]?.consumers).toHaveLength(0);
    writeFileSync(path.join(root, "outside.ts"), 'import { useContext } from "react"; import { Context } from "./context"; export function useOutside() { const store = useContext(Context); return store; }');
    expect(run('import { useStore } from "zustand"; import { useOutside } from "./outside"; useStore(useOutside(), state => state.value);').definitions[0]?.consumers).toHaveLength(0);
    writeFileSync(path.join(root, "provider.tsx"), 'import { useState } from "react"; import { createStore } from "./store"; import { createOther } from "./other"; import { Context } from "./context"; export function Providers() { const [store] = useState(createStore); const [other] = useState(createOther); return <><Context.Provider value={store} /><Context.Provider value={other} /></>; }');
    const ambiguous = run(`${setup} import { useStore } from "zustand"; useStore(useStoreFromContext(), state => state.value);`);
    expect(ambiguous.definitions[0]?.consumers).toHaveLength(0);
    expect(ambiguous.unresolvedUses).toEqual(expect.arrayContaining([expect.stringContaining("unique Zustand provider")]));
    writeFileSync(path.join(root, "provider.tsx"), 'import { useState } from "react"; import type { createStore } from "./store"; import { Context } from "./context"; export function Provider() { const [store] = useState(createStore); return <Context.Provider value={store} />; }');
    expect(run(`${setup} import { useStore } from "zustand"; useStore(useStoreFromContext(), state => state.value);`).definitions[0]?.consumers).toHaveLength(0);
  });
  it("links only the store field of a memoized Zustand context to a subscription", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "zustand-fields-")); roots.push(root);
    writeFileSync(path.join(root, "store.ts"), 'import { createStore } from "zustand/vanilla"; export function make(port) { return Object.assign(createStore(() => port.getSnapshot()), { port }); }');
    writeFileSync(path.join(root, "context.ts"), 'import { createContext } from "react"; export const Context = createContext(null); export const Other = createContext(null);');
    const provider = (value: string) => `import { useState, useMemo } from "react"; import { make } from "./store"; import { Context } from "./context"; const [store] = useState(() => make({})); const port = store.port; const context = useMemo(() => (${value}), [store, port]); const view = <Context.Provider value={context} />;`;
    const run = (consumer: string, value = '{ store, port }') => {
      writeFileSync(path.join(root, "provider.tsx"), provider(value));
      writeFileSync(path.join(root, "consumer.ts"), consumer);
      return observeStateRealization({ root, definitionFiles: ["store.ts"], productionFiles: ["context.ts", "provider.tsx", "consumer.ts"], engine: "zustand" });
    };
    const setup = 'import { useContext } from "react"; import { useStore } from "zustand"; import { Context, Other } from "./context"; function useCaptureContext() { const context = useContext(Context); if (!context) throw new Error(); return context; } ';
    expect(run(`${setup} useStore(useCaptureContext().store, s => s);`).definitions[0]?.consumers).toMatchObject([{ path: "consumer.ts" }]);
    expect(run(`${setup} useStore(useCaptureContext().port, s => s);`).definitions[0]?.consumers).toHaveLength(0);
    expect(run(`${setup} useStore(useContext(Other).store, s => s);`).definitions[0]?.consumers).toHaveLength(0);
    const spread = run(`${setup} useStore(useCaptureContext().store, s => s);`, '{ store, ...port }');
    expect(spread.definitions[0]?.consumers).toHaveLength(0);
    expect(spread.unresolvedUses).toEqual(expect.arrayContaining([expect.stringContaining("unique Zustand provider")]));
  });

  it("recognizes the bounded custom subscription contract", () => {
    const result = fixture('export const state = { getState() { return 1; }, subscribe() {} };', 'import { state } from "./store"; state.subscribe();', "custom");
    expect(result.definitions[0]?.consumers).toHaveLength(1);
  });
});
