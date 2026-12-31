/*
 * @scenario-id monoatlas-analyzer-state-context-cache
 * @targets package:analyzer
 * @scenario Changes to a split state provider invalidate its context consumers.
 * @flow Warm an analysis cache → edit provider wiring, its workspace hook, or context identity → compare fresh analysis.
 * @expect Findings and per-rule coverage match a cache-disabled analysis for the actual consumer.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { expect, it } from "vitest";

import { materializeArchitecture } from "#src/features/architecture/index.js";
import { analyzeRepository } from "#src/index.js";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

it("invalidates split-context consumers when their provider path or context identity changes", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-state-context-"));
  const cacheDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-state-context-cache-"));
  function write(file: string, value: string | object) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof value === "string" ? value : JSON.stringify(value));
  }
  try {
    for (const dependency of ["react", "zustand", "@typescript/native", `@typescript/typescript-${process.platform}-${process.arch}`]) {
      const target = path.join(root, "node_modules", dependency);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.cpSync(path.join(process.cwd(), "node_modules", dependency), target, { recursive: true });
    }
    const config = repositoryModelConfig({ apps: [{ id: "client", workspaceId: "client", root: ".", units: ["orders"] }], servers: [], packages: [], unmanaged: [] });
    const architecture = materializeArchitecture({ version: 2, extensions: { "ui-state": true }, decisions: {
      "ui-state-engine": "zustand", "ui-state-binding": "hooks", "ui-state-selectors": "directory",
    } }, { featureNames: ["orders"] });
    if (!architecture) throw new Error("Expected a client architecture");
    config.applications.client.architecture = architecture;
    config.tooling.tools.typecheck.enabled = false;
    config.tooling.tools.knip.enabled = false;
    config.tooling.typescript.projects = ["tsconfig.json"];
    config.tooling.typescript.lintProject = "tsconfig.json";
    write("package.json", { name: "state-context-cache", private: true, type: "module", workspaces: ["."] });
    write("tsconfig.json", { compilerOptions: { noEmit: true, module: "nodenext", moduleResolution: "nodenext", jsx: "react-jsx" }, include: ["src/**/*.ts", "src/**/*.tsx"] });
    write(".monoatlas/config.yaml", config);
    write(".monoatlas/tsconfig.json", { extends: "../tsconfig.json" });
    write("src/features/orders/ui/state/store/phase.ts", 'import { createStore } from "zustand/vanilla"; export const createPhaseStore = () => createStore(() => ({ value: 0 }));');
    write("src/features/orders/ui/state/selectors/value.ts", "export const selectValue = state => state.value;");
    const context = "src/features/orders/ui/providers/ui-state/context.ts";
    const helper = "src/features/orders/ui/hooks/use-workspace.ts";
    const provider = "src/features/orders/composition/feature.tsx";
    const consumer = "src/features/orders/ui/hooks/ui-state/use-value.ts";
    const contextSource = 'import { createContext } from "react"; export const Context = createContext(null);';
    const helperSource = 'import { useState } from "react"; export function useWorkspace(storage, key, refresh, createStore) { const [store, setStore] = useState(() => createStore()); function reset() { const restored = createStore(); setStore(restored); } return { store, reset }; }';
    const providerSource = 'import { Context } from "../ui/providers/ui-state/context.js"; import { createPhaseStore } from "../ui/state/store/phase.js"; import { useWorkspace } from "../ui/hooks/use-workspace.js"; export function Feature({ children }) { const { store } = useWorkspace(null, "orders", () => {}, createPhaseStore); return <Context value={store}>{children}</Context>; }';
    write(context, contextSource);
    write("src/features/orders/ui/providers/ui-state/other-context.ts", contextSource);
    write(helper, helperSource);
    write(provider, providerSource);
    write(consumer, 'import { useContext } from "react"; import { useStore } from "zustand"; import { Context } from "../../providers/ui-state/context.js"; export function useValue() { const store = useContext(Context); if (!store) throw new Error("missing"); return useStore(store, state => state.value); }');
    const run = async (cache: string | null) => {
      const report = await analyzeRepository({ root, command: "check", cacheDirectory: cache, execution: { concurrency: 1 } });
      expect(report.errors, JSON.stringify(report.errors)).toEqual([]);
      return { findings: report.diagnostics.filter((entry) => entry.ruleId === "STATE-010" && entry.location?.file === consumer),
        execution: (report.execution.records as { ruleId?: string; scope: { paths: string[]; coverage: string } }[])
          .filter((entry) => entry.ruleId === "STATE-010" && entry.scope.paths.includes(consumer)) };
    };
    const initial = await run(cacheDirectory);
    expect(initial.findings).toHaveLength(1);
    expect(initial.execution).toMatchObject([{ scope: { coverage: "observed" } }]);
    for (const [file, changed, restored] of [
      [helper, helperSource.replace("setStore(restored)", "setStore({ unrelated: true })"), helperSource],
      [provider, providerSource.replace("value={store}", "value={{ unrelated: true }}"), providerSource],
      [provider, providerSource.replace("ui-state/context.js", "ui-state/other-context.js"), providerSource],
      [context, "export const Context = {};", contextSource],
    ]) {
      write(file, changed);
      const warm = await run(cacheDirectory);
      expect(warm).toEqual(await run(null));
      expect(warm.findings).toHaveLength(0);
      expect(warm.execution).toMatchObject([{ scope: { coverage: "unknown" } }]);
      write(file, restored);
      const repaired = await run(cacheDirectory);
      expect(repaired.findings).toHaveLength(1);
      expect(repaired.execution).toMatchObject([{ scope: { coverage: "observed" } }]);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(cacheDirectory, { recursive: true, force: true });
  }
});
