import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, describe, expect, it } from "vitest";
import engine from "@/eslint-rules/architecture/state-engine.js";
import selectors from "@/eslint-rules/architecture/state-selectors.js";
import access from "@/eslint-rules/architecture/state-access.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-state-contracts-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const paths = { source: "src", features: "src/features", packages: null, tests: null };
const architecture = {
  version: 2,
  extensions: { "ui-state": true, "client-state": true, "workflow-state": true },
  decisions: { "ui-state-engine": "zustand", "state-engine": "zustand", "workflow-engine": "xstate", "ui-state-selectors": "directory" },
};
function file(name, code) {
  const target = path.join(root, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, code);
  return target;
}
file("src/features/orders/ui/store/model.ts", "export const store = {}; export function makeStore() { return store; }");
file("src/features/orders/ui/store/types.ts", "export type Snapshot = { count: number };");
file("src/features/orders/ui/state-hooks/use-model.ts", "export const useModel = () => null;");
file("src/shared/react-api.ts", 'export { useState as local } from "react";');
file("src/shared/react-chain.ts", 'export { local as value } from "./react-api.js";');
file("src/shared/react-namespace.ts", 'export * from "react";');
file("src/shared/react-import-export.ts", 'import { useReducer as reducer } from "react"; export { reducer };');
file("src/shared/store-api.ts", 'export { store as model } from "../features/orders/ui/store/model.js";');
file("src/shared/cycle-a.ts", 'export * from "./cycle-b.js"; export { useState } from "react";');
file("src/shared/cycle-b.ts", 'export * from "./cycle-a.js";');
file("src/shared/mixed-exports.ts", 'export * from "react"; export const helper = (value) => value;');
file("src/shared/react-default.ts", 'import { useState as local } from "react"; export default local;');

function lint(code, location = "ui/store/test.ts", changes = {}) {
  const config = { ...architecture, ...changes, decisions: { ...architecture.decisions, ...changes.decisions } };
  const filename = file(`src/features/orders/${location}`, code);
  return new Linter({ cwd: root }).verify(code, [{
    files: ["**/*.{ts,tsx}"], languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
    plugins: { state: { rules: { engine, selectors, access } } },
    rules: { "state/engine": "error", "state/selectors": "error", "state/access": "error" },
    settings: { repoatlas: { root, alias: "@", paths, architecture: config, resolverCacheKey: `${filename}:${JSON.stringify(config)}` } },
  }], { filename });
}
function codes(...args) { return lint(...args).map((message) => `${message.ruleId}:${message.messageId}`); }

describe("state contract enforcement", () => {
  it.each([
    'import { createStore } from "zustand/vanilla"; export const store = createStore(() => ({ count: 0 }));',
    'import { createStore } from "zustand"; export const store = createStore(() => ({ count: 0 }));',
    'import * as Z from "zustand/vanilla"; export const store = Z.createStore(() => ({}));',
    'import type { StoreApi } from "zustand"; export type State = StoreApi<{ count: number }>;',
    'export type State = { count: number };',
    'export const helper = (value: number) => value + 1;',
  ])("accepts store definitions, helpers and types: %s", (code) => expect(lint(code)).toEqual([]));

  it.each([
    'import { useState as local } from "react"; local(0);',
    'import React from "react"; React.useReducer(() => 0, 0);',
    'import * as React from "react"; React["useState"](0);',
    'import { create } from "zustand"; create(() => ({}));',
    'import { createMachine } from "xstate"; createMachine({});',
    'export { useState } from "react";',
    'const React = require("react");',
    'const React = await import("react");',
    'import { value } from "@/shared/react-chain.js"; value(0);',
    'import { useState } from "@/shared/react-namespace.js"; useState(0);',
    'import { reducer } from "@/shared/react-import-export.js"; reducer(() => 0, 0);',
    'import { useState } from "@/shared/cycle-a.js"; useState(0);',
    'import { QueryClient } from "@tanstack/query-core";',
    'import local from "@/shared/react-default.js"; local(0);',
  ])("rejects incompatible APIs including static provenance: %s", (code) => expect(codes(code)).toEqual(["state/engine:api"]));

  it("allows local React state in components and subscriptions in bindings", () => {
    expect(lint('import { useState } from "react"; useState(0);', "ui/components/view.tsx")).toEqual([]);
    expect(lint('import { useStore } from "zustand"; import { store } from "../store/model.js"; useStore(store);', "ui/state-hooks/use-model.ts", { decisions: { "ui-state-binding": "hooks" } })).toEqual([]);
  });

  it("uses explicit exports before unrelated wildcard exports", () => {
    expect(lint('import { helper } from "@/shared/mixed-exports.js"; helper(1);')).toEqual([]);
  });

  it("keeps the selected binding consistent with its state owner", () => {
    expect(codes('import { createActor } from "xstate";', "ui/state-hooks/actor.ts", { decisions: { "ui-state-binding": "hooks" } })).toEqual(["state/engine:api"]);
  });

  it("keeps application state framework independent and workflow actor lifecycle in composition", () => {
    expect(codes('import { useState } from "react";', "application/state/test.ts")).toEqual(["state/engine:api"]);
    expect(lint('import { setup, createMachine, assign } from "xstate";', "application/workflows/test.ts")).toEqual([]);
    expect(codes('import { createActor } from "xstate";', "application/workflows/test.ts")).toEqual(["state/engine:api"]);
    expect(lint('import { createActor } from "xstate";', "composition/start.ts")).toEqual([]);
  });

  it("does not invent state engine restrictions for an inactive extension", () => {
    expect(lint('import { useState } from "react";', "ui/store/test.ts", {
      features: { orders: { extensions: { "ui-state": false } } },
    })).toEqual([]);
  });

  it("accepts pure selectors and type-only store dependencies", () => {
    expect(lint('import type { Snapshot } from "../store/types.js"; export const select = (s: Snapshot) => s.count + 1;', "ui/selectors/count.ts")).toEqual([]);
    expect(lint('export const select = (s: { items: number[] }) => [...s.items].sort();', "ui/selectors/count.ts")).toEqual([]);
    expect(lint('export const select = (s: { count: number }) => { const result = { count: s.count }; result.count++; return result; };', "ui/selectors/count.ts")).toEqual([]);
  });

  it.each([
    'export const select = (s) => { s.count++; return s.count; };',
    'export const select = (s) => { const alias = s; alias.count = 1; return 0; };',
    'export const select = (s) => { const { items } = s; items.push(1); return items; };',
    'export const select = (s) => s.items.sort();',
    'export const select = (s) => { delete s.count; return 0; };',
    'export const select = (s) => Object.assign(s, { count: 1 });',
  ])("rejects direct snapshot mutations: %s", (code) => expect(codes(code, "ui/selectors/test.ts")).toEqual(["state/selectors:mutation"]));

  it.each(['import { store } from "../store/model.js";', 'import { useState } from "react";', 'import { model } from "@/shared/store-api.js";'])(
    "rejects selector runtime dependencies: %s", (code) => expect(codes(code, "ui/selectors/test.ts")).toEqual(["state/selectors:runtime"]));
  it("rejects known selector effects without mistaking shadowed names", () => {
    expect(codes('export const select = () => fetch("/api");', "ui/selectors/test.ts")).toEqual(["state/selectors:effect"]);
    expect(lint('const fetch = (x) => x; export const select = (s) => fetch(s.count);', "ui/selectors/test.ts")).toEqual([]);
  });

  it("enforces selected hook boundaries but lets composition instantiate stores", () => {
    const choices = { decisions: { "ui-state-binding": "hooks" } };
    expect(codes('import { store } from "../store/model.js";', "ui/components/view.tsx", choices)).toEqual(["state/access:binding"]);
    expect(codes('import { model } from "@/shared/store-api.js";', "ui/components/view.tsx", choices)).toEqual(["state/access:binding"]);
    expect(lint('import type { Snapshot } from "../store/types.js";', "ui/components/view.tsx", choices)).toEqual([]);
    expect(lint('import { makeStore } from "../ui/store/model.js";', "composition/start.ts", choices)).toEqual([]);
    expect(codes('import { useModel } from "../state-hooks/use-model.js";', "ui/store/test.ts", choices)).toEqual(["state/access:reverse"]);
  });

  it.each([
    'import { store } from "../store/model.js"; store.setState({ count: 1 });',
    'import { store as model } from "../store/model.js"; const alias = model; alias["setState"]({ count: 1 });',
    'import * as stores from "../store/model.js"; stores.store.setState({ count: 1 });',
    'import { makeStore } from "../store/model.js"; const store = makeStore(); store.setState({ count: 1 });',
    'import { model } from "@/shared/store-api.js"; model.setState({ count: 1 });',
    'import { store } from "../store/model.js"; const update = store.setState; update({ count: 1 });',
    'import { store } from "../store/model.js"; const { setState: update } = store; update({ count: 1 });',
    'import * as stores from "../store/model.js"; const { store: { setState } } = stores; setState({ count: 1 });',
    'import * as stores from "../store/model.js"; const { store: model } = stores; model.setState({ count: 1 });',
  ])("rejects recognized raw writes: %s", (code) => expect(codes(code, "ui/components/view.tsx")).toEqual(["state/access:write"]));

  it("permits named actions, raw writes inside the owner, explicit direct policy and unrelated objects", () => {
    expect(lint('import { store } from "../store/model.js"; store.getState().increment();', "ui/components/view.tsx")).toEqual([]);
    expect(lint('import { store } from "../store/model.js"; store.getState().actions.setState({});', "ui/components/view.tsx")).toEqual([]);
    expect(lint('import { store } from "./model.js"; store.setState({ count: 1 });')).toEqual([]);
    expect(lint('import { store } from "../store/model.js"; store.setState({ count: 1 });', "ui/components/view.tsx", { decisions: { "ui-state-access": "direct" } })).toEqual([]);
    expect(lint('const view = { setState() {} }; view.setState();', "ui/components/view.tsx")).toEqual([]);
    expect(lint('import { store } from "../store/model.js"; function f(store) { store.setState({}); }', "ui/components/view.tsx")).toEqual([]);
    expect(lint('import { store } from "../store/model.js"; let alias = store; alias = { setState() {} }; alias.setState();', "ui/components/view.tsx")).toEqual([]);
  });

  it("resolves policies under renamed layers and per-feature overrides", () => {
    expect(codes('import { useState } from "react";', "presentation/store/test.ts", { layers: { ui: "presentation" } })).toEqual(["state/engine:api"]);
    expect(lint('import { createMachine } from "xstate";', "ui/store/test.ts", { features: { orders: { decisions: { "ui-state-engine": "custom" } } } })).toEqual([]);
  });
});
