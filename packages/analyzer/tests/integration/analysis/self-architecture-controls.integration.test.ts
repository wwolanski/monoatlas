/*
 * @scenario-id monoatlas-self-architecture-controls
 * @targets package:analyzer
 * @scenario Exercise all repository architecture rules through the workspace extension API
 * @flow Inspect the registry, evaluate a valid repository and a broken copy, then vary each control.
 * @expect All local rules honor severity, path exceptions and disabled execution records.
 */
import fs from "node:fs";

import { afterEach, describe, expect, it } from "vitest";

import { runWorkspaceExtensionChecks } from "#src/features/analysis/composition/workspace-extension-checks.js";
import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";
import { inspectRule } from "@monoatlas/analyzer/registry";

import { architectureChecks, architectureRegistry } from "../../../../../.monoatlas/rules/architecture/checks.js";
import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { writeSelfRepository } from "../../../../../scripts/acceptance/fixtures/self-architecture.mjs";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function writeRepository(...args: Parameters<typeof writeSelfRepository>) {
  const root = writeSelfRepository(...args);
  roots.push(root);
  return root;
}

function selfRuleId(value: unknown): string {
  if (typeof value !== "string" || !/^SELF-\d{3}$/.test(value)) throw new Error("Expected a SELF rule ID");
  return value;
}

describe("workspace SELF rule API", () => {
  const extension = { registry: { architecture: architectureRegistry }, checks: architectureChecks };
  const ids = architectureChecks.map(({ ruleId }) => selfRuleId(ruleId)).sort();
  const run = (root: string, rules: Record<string, unknown> = {}) => {
    const configSource = repositoryModelConfig();
    const request = { root, extension, config: {
      model: resolveRepositoryModel(configSource),
      tooling: { rules, tools: { eslint: { enabled: true }, output: { format: "text" } } },
    }, command: "repo" as const, eslintArgs: [] };
    return runWorkspaceExtensionChecks(request);
  };

  it("inspects every registered rule and records successful execution on a valid repository", async () => {
    expect(new Set(ids).size).toBe(27);
    for (const { ruleId: code, name } of architectureChecks) {
      const ruleId = selfRuleId(code);
      expect(inspectRule(extension.registry, ruleId).rule).toMatchObject({ id: ruleId, name });
    }
    const result = await run(writeRepository({}));
    expect(result.errors).toEqual([]);
    expect(result.diagnostics).toEqual([]);
    expect(result.execution.filter(({ status }) => status === "completed").map(({ ruleId }) => selfRuleId(ruleId)).sort()).toEqual(ids);
  });

  it("applies severity, disabled controls and path exceptions to every requirement independently", async () => {
    const f = "packages/analyzer/src/features/";
    const cases: Record<string, readonly [file: string, source?: string | null]> = {
      "SELF-001": [f + "analysis/infrastructure/knip/peer.js", 'import "#src/features/analysis/infrastructure/eslint/peer.js";'],
      "SELF-002": [f + "analysis/orphan.js", "export {};"],
      "SELF-003": ["packages/analyzer/package.json"],
      "SELF-004": ["packages/analyzer/src/public/core.js", 'export { value } from "#src/features/diagnostics/index.js";'],
      "SELF-005": ["packages/analyzer/src/index.ts", 'const local = 1; export { value } from "#src/features/analysis/index.js";'],
      "SELF-006": [f + "analysis/domain/private.js", 'import "#src/index.js";'],
      "SELF-007": ["packages/analyzer/src/public/registry.js", 'export { architecture } from "#src/public/architecture.js";'],
      "SELF-008": [f + "analysis/application/use.js", 'import "#src/features/analysis/composition/service.js";'],
      "SELF-009": [f + "analysis/domain/fs.js", 'import "node:fs";'],
      "SELF-010": [f + "analysis/infrastructure/checks/lint.js", 'import "eslint";'],
      "SELF-011": ["packages/cli/package.json", JSON.stringify({ imports: { "#cli/*": "./src/*", "#tests/*": "./tests/*" }, exports: { ".": "./tests/fixture.js" } })],
      "SELF-012": ["packages/cli/src/test.js", 'import "#tests/data.json" with { type: "json" };'],
      "SELF-013": ["packages/cli/src/cross.js", 'import "../../analyzer/src/index.js";'],
      "SELF-014": ["packages/cli/src/api.js", 'import "@monoatlas/analyzer/undeclared";'],
      "SELF-015": [f + "analysis/composition/self.js", 'import "@monoatlas/analyzer";'],
      "SELF-016": ["apps/web/src/app/unsafe.ts", 'import "@monoatlas/analyzer";'],
      "SELF-018": ["packages/cli/src/relative.js", 'import "./api.js";'],
      "SELF-019": ["packages/cli/src/missing.js", 'import "#cli/does-not-exist.js";'],
      "SELF-020": ["packages/cli/src/alias.js", 'import "#missing";'],
      "SELF-021": ["apps/web/src/shared/model.ts", 'import "@web/features/users/ui/model.js";'],
      "SELF-025": ["apps/web/src/features/users/domain/bad.ts", 'import "@web/features/users/ui/model.js";'],
      "SELF-026": [f + "analysis/composition/service.js", 'import "node:fs"; export const value = 2;'],
      "SELF-027": ["packages/analyzer/package.json"],
      "SELF-028": [f + "seed/index.ts", null],
      "SELF-029": [f + "analysis/composition/bypass.js", 'import { value } from "#src/features/diagnostics/domain/fixture.js";'],
      "SELF-030": [f + "analysis/domain/own.js", 'import { value } from "#src/features/analysis/index.js";'],
      "SELF-031": [f + "changes/composition/audience.js", 'import { value } from "#src/features/diagnostics/index.js";'],
    };
    expect(Object.keys(cases)).toEqual(ids);
    const fixtureFiles: Record<string, string | null> = {};
    for (const [file, source] of Object.values(cases)) {
      if (source !== undefined) fixtureFiles[file] = source;
    }
    fixtureFiles[f + "analysis/infrastructure/eslint/peer.js"] = "export {};";
    fixtureFiles[f + "analysis/comparison.ts"] = 'export { value } from "#src/features/analysis/composition/service.js";';
    fixtureFiles["apps/web/src/features/users/ui/model.ts"] = "export {};";
    fixtureFiles["packages/analyzer/src/public/run-events.js"] = null;
    const root = writeRepository(fixtureFiles, [], { "./private": "./src/features/analysis/domain/fixture.js" });
    const rules = (control: (file: string) => unknown) => Object.fromEntries(ids.map((id) => [id, control(cases[id][0])] as const));
    const warnings = await run(root, rules(() => ({ enabled: true, severity: "warning", exceptions: ["other.js"], options: {} })));
    expect(warnings.errors).toEqual([]);
    expect(warnings.diagnostics.map(({ ruleId }) => selfRuleId(ruleId)).sort()).toEqual(ids);
    for (const diagnostic of warnings.diagnostics) {
      expect(diagnostic.severity).toBe("warning");
      expect(diagnostic.message).toContain(cases[diagnostic.ruleId][0]);
    }
    const excepted = await run(root, rules((file) => ({ enabled: true, severity: null, exceptions: [file], options: {} })));
    expect(excepted.errors).toEqual([]);
    expect(excepted.diagnostics).toEqual([]);
    const disabled = await run(root, rules(() => false));
    expect(disabled.errors).toEqual([]);
    expect(disabled.diagnostics).toEqual([]);
    expect(disabled.execution.filter(({ status }) => status === "disabled").map(({ ruleId }) => selfRuleId(ruleId)).sort()).toEqual(ids);
  });
});
