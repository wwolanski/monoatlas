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
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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
  file("src/shared/selectors.ts", 'export { selectValue } from "../features/orders/application/state/selectors/value";');
  file("src/shared/foreign-selectors.ts", 'export { selectValue } from "../features/billing/application/state/selectors/value";');
});

function lint(code: string, { owner = "application-state", layout = "directory", engine = "zustand" } = {}) {
  const filename = file(`src/features/orders/ui/hooks/${owner}/use-value.ts`, code);
  const architecture = {
    version: 2, extensions: { "client-state": true, "ui-state": true },
    decisions: {
      "state-engine": "zustand", "state-binding": "hooks", "state-selectors": layout,
      "ui-state-engine": engine, "ui-state-binding": "hooks", "ui-state-selectors": layout,
    },
  };
  return new Linter({ cwd: root }).verify(code, [{
    files: ["**/*.ts"], languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
    plugins: { state: eslintPlugin(accessRules) }, rules: { ...Object.fromEntries(Object.keys(accessRules).map((name) => [`state/${name}`, "error"])) },
    settings: { monoatlas: { root, alias: "@", paths: { source: "src", features: "src/features", packages: null, tests: null }, architecture, resolverCacheKey: JSON.stringify(architecture) } },
  }], { filename }).map((message) => message.messageId ?? message.message);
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
