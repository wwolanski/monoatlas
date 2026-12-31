/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-state-contracts
 * @targets package:analyzer
 * @scenario reports engine definition, binding, and UI API obligations under separate public IDs
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: reports engine definition, binding, and UI API obligations under separate public IDs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { accessRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-access.js";
import { engineRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-engine.js";
import {
  selectorRuntimeDependenciesRule, selectorExternalEffectsRule, selectorInputMutationRule,
} from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-selectors.js";
import { createReferenceArchitecture, resolveArchitecturePath } from "@monoatlas/analyzer/architecture";

import { eslintPlugin, type ArchitectureOverrides } from "../eslint-compat.js";

const selectors = {
  selectorRuntimeDependencies: selectorRuntimeDependenciesRule,
  selectorExternalEffects: selectorExternalEffectsRule,
  selectorInputMutation: selectorInputMutationRule,
};

let root!: string;
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const paths = { source: "src", features: "src/features", packages: null, tests: null };
const architecture = {
  version: 2 as const,
  extensions: { "ui-state": true, "client-state": true, "workflow-state": true },
  decisions: { "ui-state-engine": "zustand", "ui-state-binding": "direct", "state-engine": "zustand", "workflow-engine": "xstate", "ui-state-selectors": "directory" },
};
function file(name: string, code: string) {
  const target = path.join(root, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, code);
  return target;
}
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-state-contracts-"));
  file("src/features/orders/ui/state/store/model.ts", 'import { createStore } from "zustand/vanilla"; export const store = {}; export const makeStore = () => createStore(() => ({}));');
  file("src/features/orders/ui/state/store/phase.ts", 'import { createStore } from "zustand/vanilla"; export const makeStore = () => createStore(() => ({}));');
  file("src/features/orders/ui/state/store/types.ts", "export type Snapshot = { count: number };");
  file("src/features/orders/ui/state/selectors/count.ts", "export const selectCount = (state) => state.count;");
  file("src/features/orders/ui/hooks/ui-state/use-model.ts", "export const useModel = () => null;");
  file("src/features/orders/ui/providers/ui-state/provider.ts", 'import { createContext, createElement, useState } from "react"; import { makeStore } from "../../state/store/phase.js"; export const StateContext = createContext(null); export function Provider() { const [store] = useState(makeStore); return createElement(StateContext.Provider, { value: store }); }');
  file("src/features/orders/ui/providers/ui-state/wired.ts", 'import { createContext, createElement, useState } from "react"; import { makeStore } from "../../state/store/phase.js"; export const StateContext = createContext(null); export function Provider() { const [store] = useState(makeStore); return createElement(StateContext.Provider, { value: store }); }');
  file("src/features/invoices/ui/providers/ui-state/provider.ts", "export const InvoiceContext = {}; export const InvoiceProvider = () => null;");
  file("src/features/invoices/ui/state/store/model.ts", "export const invoiceStore = {}; export const invoiceReducer = () => null;");
  file("src/shared/react-api.ts", 'export { useState as local } from "react";');
  file("src/shared/react-chain.ts", 'export { local as value } from "./react-api.js";');
  file("src/shared/react-namespace.ts", 'export * from "react";');
  file("src/shared/react-import-export.ts", 'import { useReducer as reducer } from "react"; export { reducer };');
  file("src/shared/store-api.ts", 'export { store as model } from "../features/orders/ui/state/store/model.js";');
  file("src/shared/ui-state-runtime.ts", 'export { StateContext } from "../features/orders/ui/providers/ui-state/provider.js";');
  file("src/shared/cycle-a.ts", 'export * from "./cycle-b.js"; export { useState } from "react";');
  file("src/shared/cycle-b.ts", 'export * from "./cycle-a.js";');
  file("src/shared/mixed-exports.ts", 'export * from "react"; export const helper = (value) => value;');
  file("src/shared/react-default.ts", 'import { useState as local } from "react"; export default local;');
});

function lint(code: string, location = "ui/state/store/test.ts", changes: ArchitectureOverrides = {}) {
  const config = { ...architecture, ...changes, decisions: { ...architecture.decisions, ...changes.decisions } };
  const filename = file(`src/features/orders/${location}`, code);
  return new Linter({ cwd: root }).verify(code, [{
    files: ["**/*.{ts,tsx}"], languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
    plugins: { state: eslintPlugin({ ...engineRules, ...selectors, ...accessRules }) },
    rules: Object.fromEntries([...Object.keys(engineRules), ...Object.keys(selectors), ...Object.keys(accessRules)].map((name) => [`state/${name}`, "error"])),
    settings: { monoatlas: { root, alias: "@", paths, architecture: config, resolverCacheKey: `${filename}:${JSON.stringify(config)}` } },
  }], { filename });
}
function codes(...args: Parameters<typeof lint>) { return lint(...args).map((message) => {
  const suffix = message.ruleId?.match(/state\/(state-\d+|boundary-\d+)$/)?.[1] ?? "";
  const accessMessages = new Map([["state-006", "owner"], ["boundary-032", "reverse"], ["state-007", "binding"], ["state-008", "runtime"], ["state-009", "write"], ["state-010", "selector"]]);
  const legacyName = accessMessages.has(suffix) ? "state/access" : suffix?.startsWith("boundary-") || suffix?.startsWith("state-00") ? "state/engine" : message.ruleId;
  return `${legacyName}:${accessMessages.get(suffix) ?? (legacyName === "state/engine" ? suffix === "boundary-026" ? "dependency" : "api" : message.messageId)}`;
}).filter((value, index, values) => values.indexOf(value) === index); }
function atomicRuleIds(...args: Parameters<typeof lint>) { return lint(...args).map(({ ruleId }) => ruleId); }

describe("state contract enforcement", () => {
  it("reports engine definition, binding, and UI API obligations under separate public IDs", () => {
    expect(atomicRuleIds('import { createStore } from "zustand/vanilla"; export const make = createStore;',
      "ui/state/store/mismatch.ts", { decisions: { "ui-state-engine": "react", "ui-state-binding": "hooks" } })).toContain("state/state-001");
    expect(atomicRuleIds('import { useStore } from "zustand"; export const read = useStore;',
      "ui/hooks/ui-state/mismatch.ts", { decisions: { "ui-state-engine": "react", "ui-state-binding": "hooks" } })).toContain("state/state-002");
    expect(atomicRuleIds('import { useContext } from "react"; export const read = useContext;',
      "ui/hooks/ui-state/context.ts", { decisions: { "ui-state-binding": "hooks" } })).not.toContain("state/state-002");
    expect(atomicRuleIds('import { useStore } from "zustand"; export const model = useStore;',
      "ui/state/store/ui-api.ts")).toContain("state/state-003");
    expect(atomicRuleIds('import { createStore } from "zustand/vanilla"; export const bind = createStore;',
      "ui/hooks/ui-state/creates-store.ts", { decisions: { "ui-state-binding": "hooks" } })).toContain("state/state-004");
  });

  it("reports runtime and remote dependency edges with their own boundary IDs", () => {
    const reactRuntime = { decisions: { "ui-state-engine": "react", "ui-state-binding": "hooks" } };
    expect(atomicRuleIds('import { InvoiceContext } from "@/features/invoices/ui/providers/ui-state/provider"; export const context = InvoiceContext;',
      "ui/providers/ui-state/provider.ts", reactRuntime)).toContain("state/boundary-028");
    expect(atomicRuleIds('import { selectCount } from "../../state/selectors/count.js"; export const provider = selectCount;',
      "ui/providers/ui-state/provider.ts", reactRuntime)).toContain("state/boundary-029");
    expect(atomicRuleIds('import { QueryClient } from "@tanstack/query-core"; export const provider = QueryClient;',
      "ui/providers/ui-state/provider.ts", reactRuntime)).toContain("state/boundary-030");
    expect(atomicRuleIds('import { QueryClient } from "@tanstack/query-core"; export const store = QueryClient;',
      "ui/state/store/remote.ts")).toContain("state/boundary-027");
  });

  it("reports local runtime dependencies outside its own state store, actions, or runtime", () => {
    file("src/features/orders/ui/components/runtime-dependencies.ts",
      'export { store } from "../state/store/model.js"; export { format } from "./runtime-helper.js";');
    file("src/features/orders/ui/components/runtime-helper.ts", "export const format = (value) => value;");
    file("src/features/orders/ui/components/runtime-owned-store.ts", 'export { store } from "../state/store/model.js";');
    file("src/features/orders/ui/components/runtime-owned-store-nested.ts", 'export * from "./runtime-owned-store.js";');
    file("src/features/orders/ui/components/runtime-local-dependencies.ts",
      'export { store } from "../state/store/model.js"; export const format = (value) => value;');
    const reference = createReferenceArchitecture({
      architecture: { ...architecture, decisions: { ...architecture.decisions, "ui-state-engine": "zustand", "ui-state-binding": "direct" } },
      paths,
      featureName: "orders",
    });
    const target = resolveArchitecturePath(reference, "src/features/orders/ui/components/runtime-dependencies.ts", "file").node;
    expect(target?.statePolicy).toBeUndefined();
    expect(resolveArchitecturePath(reference, "src/features/orders/ui/components/runtime-owned-store.ts", "file").node?.statePolicy)
      .toBeUndefined();
    const code = 'import * as dependencies from "../../components/runtime-dependencies.js"; export const value = dependencies.format(dependencies.store);';
    expect(atomicRuleIds(code, "ui/providers/ui-state/provider.ts", {
      decisions: { "ui-state-engine": "zustand", "ui-state-binding": "direct" },
    })).toEqual(["state/boundary-029"]);
    const namedStore = 'import { store } from "../../components/runtime-dependencies.js"; export const value = store;';
    expect(atomicRuleIds(namedStore, "ui/providers/ui-state/provider.ts", {
      decisions: { "ui-state-engine": "zustand", "ui-state-binding": "direct" },
    })).toEqual([]);
    const localHelper = 'import * as dependencies from "../../components/runtime-local-dependencies.js"; export const value = dependencies.format(dependencies.store);';
    expect(atomicRuleIds(localHelper, "ui/providers/ui-state/provider.ts", {
      decisions: { "ui-state-engine": "zustand", "ui-state-binding": "direct" },
    })).toEqual(["state/boundary-029"]);
    const ownedStore = 'import * as dependencies from "../../components/runtime-owned-store.js"; export const store = dependencies.store;';
    expect(atomicRuleIds(ownedStore, "ui/providers/ui-state/provider.ts", {
      decisions: { "ui-state-engine": "zustand", "ui-state-binding": "direct" },
    })).not.toContain("state/boundary-029");
    const nestedOwnedStore = 'import * as dependencies from "../../components/runtime-owned-store-nested.js"; export const store = dependencies.store;';
    expect(atomicRuleIds(nestedOwnedStore, "ui/providers/ui-state/provider.ts", {
      decisions: { "ui-state-engine": "zustand", "ui-state-binding": "direct" },
    })).not.toContain("state/boundary-029");
  });

  it("permits named action implementations only for their owning state", () => {
    file("src/features/orders/ui/state/store/action-store.ts", "export const store = {};");
    file("src/features/billing/ui/state/store/action-store.ts", "export const store = {};");
    const choices = { decisions: { "ui-state-actions": "directory", "ui-state-binding": "hooks" } };
    const operation = 'import { store } from "../store/action-store.js"; export const increment = () => store.setState({ count: 1 });';
    expect(lint(operation, "ui/state/actions/increment.ts", choices)).toEqual([]);
    expect(codes('import { store } from "@/features/billing/ui/state/store/action-store.js"; store.setState({ count: 1 });',
      "ui/state/actions/foreign.ts", choices)).toContain("state/access:write");
    expect(codes('import { store } from "../state/store/action-store.js"; store.setState({ count: 1 });',
      "ui/components/action-consumer.tsx", choices)).toContain("state/access:write");
  });

  it("keeps action definitions independent of React bindings and runtime", () => {
    const choices = { decisions: { "ui-state-actions": "directory", "ui-state-binding": "hooks" } };
    file("src/features/orders/ui/hooks/ui-state/action-hook.ts", "export const useActions = () => ({});");
    file("src/features/orders/ui/providers/ui-state/action-context.ts", "export const StateContext = {};");
    expect(codes('import { useState } from "react";', "ui/state/actions/react.ts", choices)).toEqual(["state/engine:api"]);
    expect(codes('import { useActions } from "../../hooks/ui-state/action-hook.js";', "ui/state/actions/binding.ts", choices))
      .toEqual(["state/access:reverse"]);
    expect(codes('import { StateContext } from "../../providers/ui-state/action-context.js";', "ui/state/actions/context.ts", choices))
      .toContain("state/access:runtime");
    expect(lint('import type { Snapshot } from "../store/types.js"; export const edit = (count: number) => ({ type: "edit", count });',
      "ui/state/actions/edit.ts", { decisions: { "ui-state-actions": "directory", "ui-state-engine": "react", "ui-state-binding": "hooks" } })).toEqual([]);
  });

  it("preserves selector purity and selected consumer bindings when actions move to a directory", () => {
    file("src/features/orders/ui/state/actions/owned-actions.ts", "export const increment = () => ({});");
    const choices = { decisions: { "ui-state-actions": "directory", "ui-state-binding": "hooks" } };
    expect(codes('import { increment } from "../actions/owned-actions.js";', "ui/state/selectors/action-import.ts", choices))
      .toContain("state/selectorRuntimeDependencies:runtime");
    expect(codes('import { increment } from "../state/actions/owned-actions.js";', "ui/components/action-import.tsx", choices))
      .toContain("state/access:binding");
    expect(lint('import { increment } from "../../state/actions/owned-actions.js";', "ui/hooks/ui-state/action-import.ts", choices)).toEqual([]);
    expect(lint('import { increment } from "../state/actions/owned-actions.js";', "ui/components/direct-action.tsx",
      { decisions: { "ui-state-actions": "directory", "ui-state-binding": "direct" } })).toEqual([]);
  });

  it.each([
    'import { createStore } from "zustand/vanilla"; export const store = createStore(() => ({ count: 0 }));',
    'import * as Vanilla from "zustand/vanilla"; export const store = Vanilla.createStore(() => ({ count: 0 }));',
    'import { createStore } from "zustand"; export const store = createStore(() => ({ count: 0 }));',
    'import type { StoreApi } from "zustand"; export type State = StoreApi<{ count: number }>;',
    'export type State = { count: number };',
    'export const helper = (value: number) => value + 1;',
  ])("accepts store definitions, helpers and types: %s", (code) => expect(lint(code)).toEqual([]));

  it("rejects ambiguous namespace engine imports", () => {
    expect(codes('import * as Z from "zustand"; export const store = Z.createStore(() => ({}));')).toEqual(["state/engine:api"]);
    expect(codes('import * as Z from "zustand/react";', "application/state/store/test.ts")).toEqual(["state/engine:api"]);
  });

  it("keeps vanilla store creation out of bindings and selectors", () => {
    const code = 'import * as Vanilla from "zustand/vanilla"; export const store = Vanilla.createStore(() => ({}));';
    expect(codes(code, "ui/hooks/ui-state/use-model.ts", { decisions: { "ui-state-binding": "hooks" } })).toEqual(["state/engine:api"]);
    expect(codes(code, "ui/state/selectors/test.ts")).toEqual(["state/selectorRuntimeDependencies:runtime"]);
  });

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
    expect(lint('import { useStore } from "zustand"; import { store } from "../../state/store/model.js"; import { selectCount } from "../../state/selectors/count.js"; useStore(store, selectCount);', "ui/hooks/ui-state/use-model.ts", { decisions: { "ui-state-binding": "hooks" } })).toEqual([]);
  });

  it("uses explicit exports before unrelated wildcard exports", () => {
    expect(lint('import { helper } from "@/shared/mixed-exports.js"; helper(1);')).toEqual([]);
  });

  it("keeps the selected binding consistent with its state owner", () => {
    expect(codes('import { createActor } from "xstate";', "ui/hooks/ui-state/actor.ts", { decisions: { "ui-state-binding": "hooks" } })).toEqual(["state/engine:api"]);
  });

  it("keeps application state framework independent and workflow actor lifecycle in composition", () => {
    expect(codes('import { useState } from "react";', "application/state/store/test.ts")).toEqual(["state/engine:api"]);
    expect(lint('import { setup, createMachine, assign } from "xstate";', "application/state/workflows/test.ts")).toEqual([]);
    expect(codes('import { createActor } from "xstate";', "application/state/workflows/test.ts")).toEqual(["state/engine:api"]);
    expect(lint('import { createActor } from "xstate";', "composition/start.ts")).toEqual([]);
  });

  it.each(["ui/components/view.tsx", "ui/hooks/workflow-state/use-workflow.ts", "infrastructure/workflow-effects/execute.ts", "application/state/workflows/workflow.ts"])("keeps React actor creation out of %s", (location) => {
    expect(codes('import { useActorRef as ownActor } from "@xstate/react";', location)).toEqual(["state/engine:api"]);
    expect(lint('import type { ActorRefFrom } from "xstate";', location)).toEqual([]);
  });

  it("allows workflow context, bindings and composition with distinct lifecycle roles", () => {
    expect(lint('import { createContext } from "react";', "ui/providers/workflow-state/context.ts")).toEqual([]);
    expect(lint('import { useSelector } from "@xstate/react";', "ui/hooks/workflow-state/use-workflow.ts")).toEqual([]);
    expect(lint('import { useActorRef } from "@xstate/react";', "composition/workflow-provider.tsx")).toEqual([]);
    expect(codes('import { useSelector } from "@xstate/react";', "application/state/workflows/workflow.ts")).toEqual(["state/engine:api"]);
  });

  it("does not invent state engine restrictions for an inactive extension", () => {
    expect(lint('import { useState } from "react";', "ui/state/store/test.ts", {
      features: { orders: { extensions: { "ui-state": false } } },
    })).toEqual([]);
  });

  it("accepts pure selectors and type-only store dependencies", () => {
    expect(lint('import type { Snapshot } from "../store/types.js"; export const select = (s: Snapshot) => s.count + 1;', "ui/state/selectors/count.ts")).toEqual([]);
    expect(lint('export const select = (s: { items: number[] }) => [...s.items].sort();', "ui/state/selectors/count.ts")).toEqual([]);
    expect(lint('export const select = (s: { count: number }) => { const result = { count: s.count }; result.count++; return result; };', "ui/state/selectors/count.ts")).toEqual([]);
  });

  it.each([
    'export const select = (s) => { s.count++; return s.count; };',
    'export const select = (s) => { const alias = s; alias.count = 1; return 0; };',
    'export const select = (s) => { const { items } = s; items.push(1); return items; };',
    'export const select = (s) => s.items.sort();',
    'export const select = (s) => { delete s.count; return 0; };',
    'export const select = (s) => Object.assign(s, { count: 1 });',
  ])("rejects direct snapshot mutations: %s", (code) => expect(codes(code, "ui/state/selectors/test.ts")).toEqual(["state/selectorInputMutation:mutation"]));

  it.each(['import { store } from "../store/model.js";', 'import { useState } from "react";', 'import { model } from "@/shared/store-api.js";'])(
    "rejects selector runtime dependencies: %s", (code) => expect(codes(code, "ui/state/selectors/test.ts")).toContain("state/selectorRuntimeDependencies:runtime"));
  it("rejects known selector effects without mistaking shadowed names", () => {
    expect(codes('export const select = () => fetch("/api");', "ui/state/selectors/test.ts")).toEqual(["state/selectorExternalEffects:effect"]);
    expect(lint('const fetch = (x) => x; export const select = (s) => fetch(s.count);', "ui/state/selectors/test.ts")).toEqual([]);
  });

  it("enforces selected hook boundaries but lets composition instantiate stores", () => {
    const choices = { decisions: { "ui-state-binding": "hooks" } };
    expect(codes('import { store } from "../state/store/model.js";', "ui/components/view.tsx", choices)).toEqual(["state/access:binding"]);
    expect(codes('import { model } from "@/shared/store-api.js";', "ui/components/view.tsx", choices)).toEqual(["state/access:binding"]);
    expect(lint('import type { Snapshot } from "../state/store/types.js";', "ui/components/view.tsx", choices)).toEqual([]);
    expect(lint('import { makeStore } from "../ui/state/store/model.js";', "composition/start.ts", choices)).toEqual([]);
    expect(codes('import { useModel } from "../../hooks/ui-state/use-model.js";', "ui/state/store/test.ts", choices)).toEqual(["state/access:reverse"]);
  });

  it.each([
    'import { store } from "../state/store/model.js"; store.setState({ count: 1 });',
    'import { store as model } from "../state/store/model.js"; const alias = model; alias["setState"]({ count: 1 });',
    'import * as stores from "../state/store/model.js"; stores.store.setState({ count: 1 });',
    'import { makeStore } from "../state/store/model.js"; const store = makeStore(); store.setState({ count: 1 });',
    'import { model } from "@/shared/store-api.js"; model.setState({ count: 1 });',
    'import { store } from "../state/store/model.js"; const update = store.setState; update({ count: 1 });',
    'import { store } from "../state/store/model.js"; const { setState: update } = store; update({ count: 1 });',
    'import * as stores from "../state/store/model.js"; const { store: { setState } } = stores; setState({ count: 1 });',
    'import * as stores from "../state/store/model.js"; const { store: model } = stores; model.setState({ count: 1 });',
  ])("rejects recognized raw writes: %s", (code) => expect(codes(code, "ui/components/view.tsx")).toEqual(["state/access:write"]));

  it("permits named actions, raw writes inside the owner, explicit direct policy and unrelated objects", () => {
    expect(lint('import { store } from "../state/store/model.js"; store.getState().increment();', "ui/components/view.tsx")).toEqual([]);
    expect(lint('import { store } from "../state/store/model.js"; store.getState().actions.setState({});', "ui/components/view.tsx")).toEqual([]);
    expect(lint('import { store } from "./model.js"; store.setState({ count: 1 });')).toEqual([]);
    expect(lint('import { store } from "../state/store/model.js"; store.setState({ count: 1 });', "ui/components/view.tsx", { decisions: { "ui-state-access": "direct" } })).toEqual([]);
    expect(lint('const view = { setState() {} }; view.setState();', "ui/components/view.tsx")).toEqual([]);
    expect(lint('import { store } from "../state/store/model.js"; function f(store) { store.setState({}); }', "ui/components/view.tsx")).toEqual([]);
    expect(lint('import { store } from "../state/store/model.js"; let alias = store; alias = { setState() {} }; alias.setState();', "ui/components/view.tsx")).toEqual([]);
  });

  it("resolves policies under renamed layers and per-feature overrides", () => {
    expect(codes('import { useState } from "react";', "ui/state/store/test.ts", { layers: { ui: "ui" } })).toEqual(["state/engine:api"]);
    expect(lint('import { createMachine } from "xstate";', "ui/state/store/test.ts", { features: { orders: { decisions: { "ui-state-engine": "custom" } } } })).toEqual([]);
  });

  it("keeps native React state creation inside its runtime and named binding", () => {
    const native = { decisions: {
      "ui-state-engine": "react",
      "ui-state-binding": "hooks",
      "ui-state-access": "actions",
    } };
    expect(lint('import { createContext, useReducer } from "react";', "ui/providers/ui-state/provider.ts", native)).toEqual([]);
    expect(lint('import * as React from "react"; React.createContext(null);', "ui/providers/ui-state/provider.ts", native)).toEqual([]);
    expect(lint('import { reducer } from "../../state/store/model.js";', "ui/providers/ui-state/provider.ts", native)).toEqual([]);
    expect(codes('import { createContext } from "react";', "ui/state/store/model.ts", native)).toContain("state/engine:api");
    expect(codes('import { useState } from "react";', "ui/hooks/ui-state/use-model.ts", native)).toContain("state/engine:api");
    expect(lint('import { useContext, useMemo } from "react";', "ui/hooks/ui-state/use-model.ts", native)).toEqual([]);
    expect(lint('import { store } from "../../state/store/model.js"; export const useCount = () => store;', "ui/hooks/ui-state/use-model.ts", native)).toEqual([]);
    expect(lint('import { selectCount } from "../../state/selectors/count.js"; export const useCount = () => selectCount;', "ui/hooks/ui-state/use-model.ts", native)).toEqual([]);
    expect(lint('import { store } from "./model.js"; export const useCount = () => store;', "ui/state/store/helpers.ts", native)).toEqual([]);
    expect(codes('import { createStore } from "zustand/vanilla";', "ui/hooks/ui-state/use-model.ts", native)).toContain("state/engine:api");
    expect(codes('import React from "react";', "ui/hooks/ui-state/use-model.ts", native)).toContain("state/engine:api");
    expect(codes('import { useContext } from "react";', "ui/state/selectors/test.ts", native)).toContain("state/selectorRuntimeDependencies:runtime");
    expect(codes('import { useModel } from "../../hooks/ui-state/use-model.js";', "ui/providers/ui-state/provider.ts", native)).toContain("state/engine:api");
    expect(atomicRuleIds('import { useState } from "react";', "ui/state/store/model.ts", native)).toContain("state/state-005");
    expect(atomicRuleIds('import { create } from "zustand";', "ui/state/store/model.ts")).toContain("state/state-005");
  });

  it("protects native runtime and store provenance through aliases while allowing type-only imports", () => {
    const native = { decisions: {
      "ui-state-engine": "react",
      "ui-state-binding": "hooks",
      "ui-state-access": "actions",
    } };
    expect(codes('import { StateContext } from "../providers/ui-state/provider.js";', "ui/components/view.tsx", native)).toContain("state/access:runtime");
    expect(codes('import { StateContext } from "@/shared/ui-state-runtime.js";', "ui/components/view.tsx", native)).toContain("state/access:runtime");
    expect(codes('import { store } from "../state/store/model.js";', "ui/components/view.tsx", native)).toContain("state/access:runtime");
    expect(lint('import type { StateContext } from "../providers/ui-state/provider.js";', "ui/components/view.tsx", native)).toEqual([]);
    expect(lint('import { Provider } from "../ui/providers/ui-state/provider.js";', "composition/start.ts", native)).toEqual([]);
    expect(lint('import { makeStore } from "../ui/state/store/model.js";', "composition/start.ts", native)).toEqual([]);
    expect(lint('import { StateContext } from "../../providers/ui-state/provider.js";', "ui/hooks/ui-state/use-model.ts", native)).toEqual([]);
  });

  it("allows direct Zustand runtime access only from same-feature UI consumers", () => {
    const direct = { decisions: { "ui-state-engine": "zustand", "ui-state-binding": "direct" } };
    expect(lint('import { StateContext } from "../providers/ui-state/provider.js";', "ui/components/view.tsx", direct)).toEqual([]);
    expect(codes('import { StateContext } from "../providers/ui-state/provider.js";', "ui/components/view.tsx",
      { decisions: { "ui-state-engine": "zustand", "ui-state-binding": "hooks" } })).toContain("state/access:runtime");
    expect(codes('import { StateContext } from "../../providers/ui-state/provider.js";', "ui/state/store/model.ts", direct)).toContain("state/access:runtime");
    expect(codes('import { InvoiceContext } from "@/features/invoices/ui/providers/ui-state/provider.js";', "ui/components/view.tsx", direct)).toContain("state/access:runtime");
  });

  it("checks action-only raw writes through recognized Zustand contexts and local aliases", () => {
    const prefix = 'import { useContext as readContext } from "react"; import { StateContext } from "../providers/ui-state/wired.js";';
    const code = `${prefix} const store = readContext(StateContext); const alias = store; alias.setState({ count: 1 });`;
    expect(codes(code, "ui/components/view.tsx")).toContain("state/access:write");
    expect(codes(`${prefix} const { setState } = readContext(StateContext);`, "ui/components/view.tsx")).toContain("state/access:write");
    expect(codes('import * as React from "react"; import { StateContext } from "../providers/ui-state/wired.js"; React.useContext(StateContext).setState({});', "ui/components/view.tsx")).toContain("state/access:write");
    expect(codes(code, "ui/components/view.tsx", { decisions: { "ui-state-access": "direct" } })).not.toContain("state/access:write");
    expect(codes(`${prefix} readContext(StateContext).getState().setState();`, "ui/components/view.tsx")).not.toContain("state/access:write");
    expect(codes(`${prefix} function view(readContext) { readContext(StateContext).setState({}); }`, "ui/components/view.tsx")).not.toContain("state/access:write");
  });

  it("rejects a binding that reads another feature's native runtime", () => {
    const native = { decisions: {
      "ui-state-engine": "react",
      "ui-state-binding": "hooks",
      "ui-state-access": "actions",
    }, features: {
      invoices: {
        extensions: { "ui-state": true },
        decisions: { "ui-state-engine": "react", "ui-state-binding": "hooks", "ui-state-access": "actions" },
      },
    } };
    expect(codes('import { InvoiceContext } from "@/features/invoices/ui/providers/ui-state/provider.js";', "ui/hooks/ui-state/use-foreign.ts", native)).toContain("state/access:owner");
    expect(codes('import { invoiceStore } from "@/features/invoices/ui/state/store/model.js";', "ui/hooks/ui-state/use-foreign.ts", native)).toContain("state/access:owner");
    expect(codes('import { invoiceReducer } from "@/features/invoices/ui/state/store/model.js";', "ui/providers/ui-state/provider.ts", native)).toContain("state/engine:api");
  });
});
