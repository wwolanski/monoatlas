/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-global-state
 * @targets package:analyzer
 * @scenario accepts named global selectors and store creation with a custom source root
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: accepts named global selectors and store creation with a custom source root
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import library from "#src/features/analysis/infrastructure/eslint/rules/architecture/library-boundaries.js";
import { accessRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-access.js";
import { engineRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-engine.js";
import {
  selectorRuntimeDependenciesRule, selectorExternalEffectsRule, selectorInputMutationRule,
} from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-selectors.js";
import selected from "#src/features/analysis/infrastructure/eslint/rules/architecture/zustand-selected.js";
import { repositoryLibraryIntegrations } from "#src/features/repository/composition/operations/observations.js";

import { eslintPlugin } from "../eslint-compat.js";

const selectors = {
  selectorRuntimeDependencies: selectorRuntimeDependenciesRule,
  selectorExternalEffects: selectorExternalEffectsRule,
  selectorInputMutation: selectorInputMutationRule,
};

let root!: string;
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
function file(name: string, code: string) {
  const target = path.join(root, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, code);
  return target;
}
const paths = { source: "client", features: "client/features", packages: null, tests: null };
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-global-state-"));
  file("client/app/state/store/model.ts", "export const store = {}; export type Snapshot = { value: number }; export const selectValue = (s) => s.value;");
  file("client/app/state/selectors/value.ts", "export const selectValue = (s) => s.value;");
  file("client/app/providers/global-state/context.ts", "export const context = {};");
  file("client/app/hooks/global-state/read.ts", "export const useGlobal = () => 1;");
  file("client/features/orders/ui/state/store/model.ts", "export const store = {};");
  file("client/features/orders/ui/state/selectors/value.ts", "export const selectValue = (s) => s.value;");
  file("client/features/orders/index.ts", "export const orders = {};");
  file("client/app/main.ts", "export const wiring = {};");
  file("client/shared/lib/value.ts", "export const value = 1;");
});

function lint(code: string, filename = "client/app/hooks/global-state/use-value.ts", decisions = {}, extensions = {}) {
  const architecture = { extensions: { "global-state": true, "ui-state": true, ...extensions }, decisions: {
    "global-state-engine": "zustand", "global-state-selectors": "directory", "ui-state-selectors": "directory", ...decisions,
  } };
  const target = file(filename, code);
  const settings = { root, alias: "@", paths, architecture, resolverCacheKey: JSON.stringify(architecture),
    libraryIntegrations: repositoryLibraryIntegrations({ root, architecture, paths }) };
  return new Linter({ cwd: root }).verify(code, [{
    files: ["**/*.ts", "**/*.tsx"], languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
    plugins: { state: eslintPlugin({ ...accessRules, ...engineRules, ...selectors, library, selected }) },
    rules: Object.fromEntries([...Object.keys(accessRules), ...Object.keys(engineRules), ...Object.keys(selectors), "library", "selected"].map((name) => [`state/${name}`, "error"])),
    settings: { monoatlas: settings },
  }], { filename: target }).map((message) => {
    const accessIds = new Map([["state-006", "owner"], ["boundary-032", "reverse"], ["state-007", "binding"], ["state-008", "runtime"], ["state-009", "write"], ["state-010", "selector"]]);
    const suffix = message.ruleId?.match(/state\/(state-\d+|boundary-\d+)$/)?.[1] ?? "";
    const accessMessage = accessIds.get(suffix);
    const ruleId = accessMessage ? "state/access" : suffix?.startsWith("boundary-") || suffix?.startsWith("state-00") ? "state/engine" : message.ruleId;
    const messageId = accessMessage ?? (ruleId === "state/engine" ? suffix === "boundary-026" ? "dependency" : "api" : message.messageId ?? message.message);
    return `${ruleId}:${messageId}`;
  }).filter((value, index, values) => values.indexOf(value) === index);
}

describe("global state contracts in repository code", () => {
  it("accepts named global selectors and store creation with a custom source root", () => {
    expect(lint(`import { useStore } from "zustand";
      import { store } from "@/app/state/store/model";
      import { selectValue } from "@/app/state/selectors/value";
      export const useValue = () => useStore(store, selectValue);`)).toEqual([]);
    expect(lint('import { createStore } from "zustand/vanilla"; export const makeStore = createStore;',
      "client/app/state/store/create.ts")).toEqual([]);
  });
  it("does not activate Zustand for a feature merely because global state uses it", () => {
    expect(lint('import { useStore } from "zustand"; export const useValue = useStore;',
      "client/features/orders/ui/panel.ts")).toContain("state/library:BOUNDARY-024");
  });
  it("allows the application entrypoint to mount the provider directly", () => {
    expect(lint('import { context } from "@/app/providers/global-state/context"; export const app = context;',
      "client/app/main.ts", { "global-state-engine": "react" })).toEqual([]);
  });
  it("checks global native React runtime but permits independent local component state", () => {
    expect(lint('import { useReducer } from "react"; export const provider = useReducer;',
      "client/app/providers/global-state/provider.ts", { "global-state-engine": "react" })).toEqual([]);
    expect(lint('import { useState } from "react"; export const local = useState;',
      "client/app/routes/panel.ts")).toEqual([]);
    expect(lint('import { useState } from "react"; export const local = useState;',
      "client/app/state/store/model.ts")).toContain("state/engine:api");
  });
  it.each(["useStore(store)", "useStore(store, state => state.value)"])("rejects a subscription bypassing global selectors: %s", (call) => {
    expect(lint(`import { useStore } from "zustand"; import { store } from "@/app/state/store/model";
      export const useValue = () => ${call};`)).toContain("state/access:selector");
  });
  it("accepts inline selectors when colocated was deliberately selected", () => {
    expect(lint(`import { useStore } from "zustand"; import { store } from "@/app/state/store/model";
      export const useValue = () => useStore(store, state => state.value);`, undefined,
      { "global-state-selectors": "colocated" })).toEqual([]);
  });
  it("STATE-022 applies global selector placement to direct UI consumers", () => {
    const source = `import { useStore } from "zustand"; import { store } from "@/app/state/store/model";
      import { selectValue } from "@/app/state/selectors/value"; export const view = () => useStore(store, SELECTOR);`;
    const decisions = { "global-state-binding": "direct" };
    expect(lint(source.replace("SELECTOR", "selectValue"), "client/app/routes/panel.ts", decisions)).toEqual([]);
    expect(lint(source.replace("SELECTOR", "state => state.value"), "client/app/routes/panel.ts", decisions)).toContain("state/state-022:directSelector");
    expect(lint(source.replace("SELECTOR", "state => state.value"), "client/features/orders/ui/panel.ts", decisions)).toContain("state/state-022:directSelector");
  });

  it("checks global selector purity and store value imports", () => {
    expect(lint('export const selectValue = (state) => { state.value++; return state.value; };',
      "client/app/state/selectors/value.ts")).toContain("state/selectorInputMutation:mutation");
    expect(lint('import { store } from "@/app/state/store/model"; export const selectValue = () => store.getState();',
      "client/app/state/selectors/invalid.ts")).toContain("state/selectorRuntimeDependencies:runtime");
  });
  it("protects named actions in app composition and permits the explicit direct write choice", () => {
    const code = 'import { store } from "@/app/state/store/model"; store.setState({ value: 2 });';
    expect(lint(code, "client/app/routes/write.ts")).toContain("state/access:write");
    expect(lint(code, "client/app/routes/write.ts", { "global-state-access": "direct" })).toEqual([]);
  });
  it.each(["@/features/orders/ui/state/store/model", "@/features/orders/ui/state/selectors/value"])("rejects foreign state inside global binding: %s", (source) => {
    expect(lint(`import * as foreign from "${source}"; export const useValue = () => foreign;`)).toContain("state/access:owner");
  });
  it("rejects the global state owner inside a feature-managed binding", () => {
    expect(lint('import { selectValue } from "@/app/state/selectors/value"; export const useValue = selectValue;',
      "client/features/orders/ui/hooks/ui-state/value.ts")).toContain("state/access:owner");
  });
  it.each(["@/features/orders/index", "@/app/main", "@/app/providers/global-state/context"])("keeps global definitions independent of %s", (source) => {
    expect(lint(`import * as other from "${source}"; export const model = other;`,
      "client/app/state/store/invalid.ts")).toContain("state/engine:dependency");
  });
  it("allows pure shared utilities and type-only dependencies in global definitions", () => {
    expect(lint('import { value } from "@/shared/lib/value"; export const initial = value;',
      "client/app/state/store/valid.ts")).toEqual([]);
    expect(lint('import type { Snapshot } from "@/app/state/store/model"; export const selectValue = (state: Snapshot) => state.value;',
      "client/app/state/selectors/typed.ts")).toEqual([]);
  });
});
