/*
 * @scenario-id monoatlas-analyzer-package-feature-evidence
 * @targets package:analyzer
 * @scenario Analyze missing package feature indexes across selected workspaces.
 * @flow Declare two package owners → analyze a selected owner → restore its entry → inspect findings and execution.
 * @expect Only selected package entries contribute evidence, including absent files and path exceptions.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect, it } from "vitest";

import { explainAnalysisRun } from "#src/features/analysis/domain/explain-run.js";
import type { AnalysisRunRecord } from "#src/features/analysis/domain/explain-run.types.js";
import { packageLayerDefaults } from "#src/features/architecture/index.js";
import { analyzeRepository } from "#src/index.js";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { linkConsumerTypeScript } from "../../../../../scripts/acceptance/fixtures/typescript.mjs";

it("records missing, excepted and restored feature entries for the selected package only", async () => {
  const root = mkdtempSync(join(tmpdir(), "monoatlas-package-evidence-"));
  function write(file: string, value: string | object) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), typeof value === "string" ? value : JSON.stringify(value));
  }
  try {
    linkConsumerTypeScript(root);
    const config = repositoryModelConfig({ apps: [], servers: [], unmanaged: [] });
    for (const tool of [config.tooling.tools.eslint, config.tooling.tools.typecheck, config.tooling.tools.knip]) tool.enabled = false;
    config.tooling.typescript.projects = ["tsconfig.json"];
    config.tooling.typescript.lintProject = "tsconfig.json";
    config.tooling.tools.typecheck.projects = ["tsconfig.json"];
    write("package.json", { name: "feature-entries", private: true, workspaces: ["packages/*"] });
    write("tsconfig.json", { compilerOptions: { noEmit: true }, include: ["fixture.ts"] });
    write("fixture.ts", "export {};");
    write(".gitignore", "!**/application/ports/out/\n!**/infrastructure/adapters/out/\n");
    for (const [id, pkg] of Object.entries(config.packages)) {
      pkg.policy = { ...pkg.policy, layout: "feature-layered", layers: packageLayerDefaults(true),
        features: { orders: { portsAndAdapters: false, portsAndAdaptersLayout: null } } };
      const project = `packages/${id}/tsconfig.json`;
      write(project, { compilerOptions: { noEmit: true }, include: ["src/**/*.ts"] });
      config.tooling.typescript.projects.push(project);
      write(`packages/${id}/package.json`, { name: pkg.name, type: "module", private: true });
      write(`packages/${id}/src/features/orders/domain/id.ts`, "export type Order = string;");
    }
    const path = "packages/domain/src/features/orders/index.ts";
    const ruleId = "STRUCTURE-011";
    const run = async (command: "repo" | "lint" | "check", eslintArgs: string[] = []) => {
      write(".monoatlas/config.yaml", config);
      const records: AnalysisRunRecord[] = [];
      const result = await analyzeRepository({ root, command, eslintArgs, scope: { mode: "selected", owners: ["domain"] },
        cacheDirectory: null, onRunRecord: record => records.push(record) });
      expect(result.errors, JSON.stringify(result.freshness)).toEqual([]);
      const details = explainAnalysisRun(records[0], { ruleId }).explanations;
      const omitted = details.find(row => row.obligation?.workspaceId === "contracts");
      expect(omitted?.evidence).toEqual([]);
      const selected = details.find(row => row.obligation?.workspaceId === "domain");
      expect(selected?.obligation?.keys).toEqual([path]);
      return { result, selected, omitted, matches: result.diagnostics.filter(item => item.ruleId === ruleId) };
    };
    for (const command of ["repo", "check", "lint"] as const) {
      const { result, selected, omitted, matches } = await run(command, command === "lint" ? ["--checks-only"] : []);
      expect(omitted?.assessment).toMatchObject({ verdict: null, reason: "OWNER_OMITTED" });
      expect(matches).toMatchObject([{ location: { file: path } }]);
      expect(result.execution.records).toContainEqual(expect.objectContaining({ ruleId, status: "completed",
        owner: expect.objectContaining({ workspaceId: "domain" }), scope: expect.objectContaining({ coverage: "observed", paths: [path] }) }));
      expect(selected?.assessment.verdict).toBe("violated");
    }
    config.tooling.rules[ruleId] = { enabled: true, severity: "error", options: {}, exceptions: [path] };
    const excepted = await run("repo");
    expect(excepted.matches).toEqual([]);
    expect(excepted.selected?.assessment).toMatchObject({ verdict: "inconclusive", reason: "EXCEPTED" });
    expect(excepted.result.execution.records).toContainEqual(expect.objectContaining({ ruleId, status: "excepted" }));
    config.tooling.rules[ruleId] = { enabled: false, severity: "error", options: {}, exceptions: [] };
    const disabled = await run("repo");
    expect(disabled.matches).toEqual([]);
    expect(disabled.selected?.assessment).toMatchObject({ verdict: null, reason: "RULE_DISABLED" });
    expect(disabled.result.execution.records).toContainEqual(expect.objectContaining({ ruleId, status: "disabled" }));
    delete config.tooling.rules[ruleId];
    write(path, "export type Order = string;");
    const restored = await run("repo");
    expect(restored.matches).toEqual([]);
    expect(restored.selected?.assessment.verdict).toBe("passed");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);
