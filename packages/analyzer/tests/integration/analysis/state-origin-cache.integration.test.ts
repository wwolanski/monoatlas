/*
 * @scenario-id monoatlas-analyzer-state-origin-cache
 * @targets package:analyzer
 * @scenario Changes to a wrapper, barrel, and selector invalidate dependent state consumers.
 * @flow Warm an analysis cache → edit one transitive state dependency → compare with a fresh analysis.
 * @expect The warm result and its execution evidence agree with the fresh result.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { expect, it } from "vitest";

import { materializeArchitecture } from "#src/features/architecture/index.js";
import { analyzeRepository } from "#src/index.js";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

it("invalidates a cached state consumer after a transitive wrapper, barrel, or selector edit", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-state-cache-"));
  const cacheDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-state-cache-data-"));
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
    const config = repositoryModelConfig({ apps: [{ id: "client", workspaceId: "client", root: ".", units: ["orders", "billing"] }], servers: [], packages: [], unmanaged: [] });
    const architecture = materializeArchitecture({ version: 2,
      extensions: { "ui-state": true }, decisions: { "ui-state-engine": "zustand", "ui-state-binding": "hooks", "ui-state-selectors": "directory" },
    }, { featureNames: ["orders", "billing"] });
    if (!architecture) throw new Error("Expected a client architecture");
    config.applications.client.architecture = architecture;
    config.tooling.tools.typecheck.enabled = false;
    config.tooling.tools.knip.enabled = false;
    config.tooling.typescript.projects = ["tsconfig.json"];
    config.tooling.typescript.lintProject = "tsconfig.json";
    write("package.json", { name: "state-cache-fixture", private: true, type: "module", workspaces: ["."] });
    write("tsconfig.json", { compilerOptions: { noEmit: true, module: "nodenext", moduleResolution: "nodenext", jsx: "react-jsx" }, include: ["src/**/*.ts", "src/**/*.tsx"] });
    write(".monoatlas/config.yaml", config);
    write(".monoatlas/tsconfig.json", { extends: "../tsconfig.json" });
    write("src/features/orders/ui/state/store/phase.ts", 'import { createStore } from "zustand/vanilla"; export const createPhaseStore = () => createStore(() => ({ value: 0 }));');
    write("src/features/orders/ui/providers/ui-state/phase.ts", 'import { createContext, createElement, useState } from "react"; import { createPhaseStore } from "../../state/store/phase.js"; export const PhaseContext = createContext(null); export function Provider() { const [store] = useState(createPhaseStore); return createElement(PhaseContext.Provider, { value: store }); }');
    const selector = "src/features/orders/ui/state/selectors/value.ts";
    write(selector, "export const selectValue = state => state.value;");
    write("src/features/billing/ui/state/selectors/value.ts", "export const selectValue = state => state.value;");
    const wrapper = "src/features/orders/ui/hooks/ui-state/base.ts";
    const barrel = "src/features/orders/ui/hooks/ui-state/barrel.ts";
    const consumer = "src/features/orders/ui/hooks/ui-state/use-value.ts";
    const goodConsumer = "src/features/orders/ui/hooks/ui-state/use-good.ts";
    const badWrapper = 'import { useStore } from "zustand"; import { useContext } from "react"; import { PhaseContext } from "../../providers/ui-state/phase.js"; export function usePhase(selector) { return useStore(useContext(PhaseContext), selector); }';
    const unrelated = "export function usePhase(selector) { return selector({ value: 0 }); }";
    write(wrapper, badWrapper);
    write(barrel, 'export { usePhase } from "./base.js";');
    write("src/features/orders/ui/hooks/ui-state/other.ts", unrelated);
    write(consumer, 'import { usePhase } from "./barrel.js"; export const useValue = () => usePhase(state => state.value);');
    write(goodConsumer, 'import { usePhase } from "./barrel.js"; import { selectValue } from "../../state/selectors/value.js"; export const useGood = () => usePhase(selectValue);');
    const run = async (cache: string | null) => {
      const report = await analyzeRepository({ root, command: "check", cacheDirectory: cache,
        execution: { concurrency: 1 } });
      expect(report.errors, JSON.stringify(report.errors)).toEqual([]);
      return { findings: report.diagnostics.filter((entry) => entry.ruleId === "STATE-010" && [consumer, goodConsumer].includes(entry.location?.file ?? "")),
        execution: (report.execution.records as { ruleId?: string; scope: { paths: string[] } }[]).filter((entry) => entry.ruleId === "STATE-010" && entry.scope.paths.some((file) => [consumer, goodConsumer].includes(file))) };
    };
    const warm = await run(cacheDirectory);
    expect(warm.findings).toHaveLength(1);
    for (const [file, changed, restored] of [
      [wrapper, unrelated, badWrapper],
      [barrel, 'export { usePhase } from "./other.js";', 'export { usePhase } from "./base.js";'],
    ]) {
      write(file, changed);
      const cached = await run(cacheDirectory);
      const fresh = await run(null);
      expect(cached).toEqual(fresh);
      expect(cached.findings).toHaveLength(0);
      write(file, restored);
      expect((await run(cacheDirectory)).findings).toHaveLength(1);
    }
    write(selector, 'export { selectValue } from "../../../../billing/ui/state/selectors/value.js";');
    const changedSelector = await run(cacheDirectory);
    expect(changedSelector).toEqual(await run(null));
    expect(changedSelector.findings).toHaveLength(2);
    write(selector, "export const selectValue = state => state.value;");
    expect((await run(cacheDirectory)).findings).toHaveLength(1);

    // Swap which path contains each consumer so the offending use is visited
    // before, instead of after, the valid one in the sorted file group.
    write(consumer, 'import { usePhase } from "./barrel.js"; import { selectValue } from "../../state/selectors/value.js"; export const useValue = () => usePhase(selectValue);');
    write(goodConsumer, 'import { usePhase } from "./barrel.js"; export const useGood = () => usePhase(state => state.value);');
    const reversed = await run(cacheDirectory);
    expect(reversed).toEqual(await run(null));
    expect(reversed.findings.map((finding) => finding.location?.file)).toEqual([goodConsumer]);
    write(wrapper, unrelated);
    const reversedChanged = await run(cacheDirectory);
    expect(reversedChanged).toEqual(await run(null));
    expect(reversedChanged.findings).toHaveLength(0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(cacheDirectory, { recursive: true, force: true });
  }
});
