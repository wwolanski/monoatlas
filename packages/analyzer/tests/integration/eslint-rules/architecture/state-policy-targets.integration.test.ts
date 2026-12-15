/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-state-policy-targets
 * @targets package:analyzer
 * @scenario keeps direct writes for the UI store separate from actions-only client and repository stores
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: keeps direct writes for the UI store separate from actions-only client and repository stores
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { accessRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-access.js";
import {
  selectorRuntimeDependenciesRule, selectorExternalEffectsRule, selectorInputMutationRule,
} from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-selectors.js";
import atomic from "#src/features/analysis/infrastructure/eslint/rules/architecture/zustand-atomic-selector.js";
import selected from "#src/features/analysis/infrastructure/eslint/rules/architecture/zustand-selected.js";
import stable from "#src/features/analysis/infrastructure/eslint/rules/architecture/zustand-stable-selector.js";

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

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-state-policy-targets-"));
  file("client/app/state/store/model.ts", "export const store = {}; export const selectGlobal = (state) => state.value;");
  file("client/app/state/selectors/value.ts", "export const selectGlobal = (state) => state.value;");
  file("client/features/orders/application/state/store/model.ts", "export const store = {}; export const selectClient = (state) => state.value;");
  file("client/features/orders/application/state/selectors/value.ts", "export const selectClient = (state) => state.value;");
  file("client/features/orders/ui/state/store/model.ts", "export const store = {}; export const selectUi = (state) => state.value;");
  file("client/features/orders/ui/state/selectors/value.ts", "export const selectUi = (state) => state.value;");
  file("client/shared/store.ts", "export const store = {}; export const selectShared = (state) => state.value;");
});

const paths = { source: "client", features: "client/features", packages: null, tests: null };
const architecture = {
  version: 2,
  extensions: { "global-state": true, "client-state": true, "ui-state": true },
  decisions: {
    "global-state-engine": "zustand", "global-state-binding": "hooks", "global-state-access": "actions",
    "global-state-selectors": "directory", "global-state-subscriptions": "selected",
    "state-engine": "zustand", "state-binding": "hooks", "state-access": "actions",
    "state-selectors": "directory", "state-subscriptions": "selected",
    "ui-state-engine": "zustand", "ui-state-binding": "direct", "ui-state-access": "direct",
    "ui-state-selectors": "colocated", "ui-state-subscriptions": "atomic",
  },
};

function lint(code: string, filename: string, decisions = {}) {
  const target = file(filename, code);
  const configArchitecture = { ...architecture, decisions: { ...architecture.decisions, ...decisions } };
  const config: Linter.Config = {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: { parser: tseslint.parser, ecmaVersion: "latest", sourceType: "module" },
    plugins: { state: eslintPlugin({ ...accessRules, ...selectors, selected, stable, atomic }) },
    rules: {
      ...Object.fromEntries(Object.keys(accessRules).map((name) => [`state/${name}`, "error"])),
      ...Object.fromEntries(Object.keys(selectors).map((name) => [`state/${name}`, "error"])),
      "state/selected": "error",
      "state/stable": "error",
      "state/atomic": "error",
    },
    settings: { monoatlas: { root, alias: "@", paths, architecture: configArchitecture,
      resolverCacheKey: `${filename}:${JSON.stringify(configArchitecture)}` } },
  };
  return new Linter({ cwd: root }).verify(code, [config], { filename: target });
}

const ids = (code: string, filename: string, decisions: Record<string, string> = {}) => lint(code, filename, decisions)
  .map(({ ruleId, messageId }) => `${ruleId}:${messageId}`);

describe("state policy checkers resolve the actual target owner", () => {
  it("keeps direct writes for the UI store separate from actions-only client and repository stores", () => {
    const write = (specifier: string) => `import { store } from "${specifier}"; store.setState({ value: 2 });`;

    expect(ids(write("@/app/state/store/model"), "client/app/routes/global-write.ts")).toContain("state/state-009:write");
    expect(ids(write("@/features/orders/application/state/store/model"), "client/features/orders/ui/hooks/application-state/write.ts"))
      .toContain("state/state-009:write");
    expect(ids(write("@/features/orders/ui/state/store/model"), "client/features/orders/ui/hooks/ui-state/write.ts"))
      .not.toContain("state/state-009:write");
  });

  it("distinguishes direct state imports from the selected hooks binding by actual owner", () => {
    const direct = 'import { store } from "@/features/orders/ui/state/store/model"; export const state = store;';
    const hooks = 'import { store } from "@/features/orders/application/state/store/model"; export const state = store;';

    expect(ids(hooks, "client/features/orders/ui/components/hooks-view.ts")).toContain("state/state-007:binding");
    expect(ids(direct, "client/features/orders/ui/components/direct-view.ts")).not.toContain("state/state-007:binding");
  });

  it("uses each store's selector layout instead of borrowing the feature default", () => {
    const subscribe = (specifier: string) => `import { useStore } from "zustand"; import { store } from "${specifier}";
      export const useValue = () => useStore(store, state => state.value);`;

    expect(ids(subscribe("@/features/orders/application/state/store/model"),
      "client/features/orders/ui/hooks/application-state/use-value.ts")).toContain("state/state-010:selector");
    expect(ids(subscribe("@/features/orders/ui/state/store/model"),
      "client/features/orders/ui/hooks/ui-state/use-value.ts")).not.toContain("state/state-010:selector");
    // Directory layout checks purity everywhere in that selector boundary;
    // provenance enforcement retains the documented managed-binding scope.
    expect(ids(subscribe("@/features/orders/application/state/store/model"),
      "client/features/orders/ui/components/direct-selector.ts", { "state-binding": "direct" }))
      .not.toContain("state/state-010:selector");
  });

  it("checks separated selectors as pure snapshot functions and assigns atomic checks to the actual store", () => {
    expect(ids("export const selectValue = state => state.value;",
      "client/features/orders/application/state/selectors/pure.ts")).toEqual([]);
    expect(ids("export const selectValue = state => { state.value++; return state.value; };",
      "client/features/orders/application/state/selectors/mutating.ts")).toContain("state/selectorInputMutation:mutation");

    const objectSelection = (specifier: string) => `import { useStore } from "zustand"; import { store } from "${specifier}";
      export const { value } = useStore(store, state => ({ value: state.value }));`;
    expect(ids(objectSelection("@/features/orders/application/state/store/model"),
      "client/features/orders/ui/hooks/application-state/selected.ts")).not.toContain("state/atomic:undefined");
    expect(ids(objectSelection("@/features/orders/ui/state/store/model"),
      "client/features/orders/ui/hooks/ui-state/atomic.ts")).toContain("state/atomic:undefined");
  });

  it("does not apply a known owner's subscription strategy to an unresolved store", () => {
    const diagnostics = ids(`import { useStore } from "zustand"; import { store } from "@/shared/store";
      export const useValue = () => useStore(store);`, "client/features/orders/ui/components/value.ts");

    expect(diagnostics).not.toContain("state/selected:missing");
    expect(diagnostics).not.toContain("state/atomic:undefined");
  });

  it("keeps two targets with different write and subscription strategies separate in the same consumer", () => {
    const diagnostics = lint([
      'import { useStore } from "zustand";',
      'import { useShallow } from "zustand/react/shallow";',
      'import { store as application } from "@/features/orders/application/state/store/model";',
      'import { store as ui } from "@/features/orders/ui/state/store/model";',
      'const { value: applicationValue } = useStore(application, useShallow(state => ({ value: state.value })));',
      'const { value: uiValue } = useStore(ui, useShallow(state => ({ value: state.value })));',
      'application.setState({ value: applicationValue });',
      'ui.setState({ value: uiValue });',
    ].join("\n"), "client/features/orders/ui/components/two-stores.ts");
    expect(diagnostics.filter(({ ruleId }) => ruleId === "state/atomic").map(({ line }) => line)).toEqual([6]);
    expect(diagnostics.filter(({ messageId }) => messageId === "write").map(({ line }) => line)).toEqual([7]);
  });
});
