/*
 * @scenario-id monoatlas-analyzer-analysis-r7-eslint-integrity
 * @targets package:analyzer
 * @scenario rejects forwarded configuration/suppression override %s
 * @flow Read a configured repository → run analyzer stages → inspect diagnostics and execution evidence.
 * @expect The analyzer reports the verified result: rejects forwarded configuration/suppression override %s
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runLint } from "#src/infrastructure/eslint/lint-runner.js";
import { lintOwnerFiles } from "#src/infrastructure/eslint/oxlint-runner.js";
import { excludeSuppressedEslintEvidence } from "#src/infrastructure/eslint/result-integrity.js";
import { runWorkspaceClientLint } from "#src/infrastructure/eslint/workspace-client-lint.js";
import { runWorkspaceEslint } from "#src/infrastructure/eslint/workspace-lint.js";
import { resolveRepositoryConfig } from "@monoatlas/analyzer/config";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function fixture(file, source) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-r7-integrity-"));
  roots.push(root);
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), source);
  const config = explicitFixtureConfig({
    applicationRoot: ".",
    paths: { tsconfig: null }, typescript: { manifest: [], projects: [], lintProject: null },
    tools: { typecheck: { enabled: false }, knip: { enabled: false } },
  });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "r7-integrity-fixture", type: "module" }));
  fs.mkdirSync(path.join(root, ".monoatlas"));
  fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
  return { root, config: resolveRepositoryConfig(config, root) };
}

describe("canonical ESLint suppression evidence", () => {
  it.each(["--rule", "--rule=no-debugger:off", "--suppress-all", "--suppress-rule=no-debugger", "--suppressions-location=other.json", "--parser=other-parser", "--ignore-pattern=src/main.js", "--ext=.other", "--global=window", "--inline-config", "--no-no-inline-config", "src/clean-only.js"])("rejects forwarded configuration/suppression override %s", (argument) => {
    expect(() => runLint({ root: process.cwd(), eslintArgs: [argument], execute() { throw new Error("The executor must not start."); } }))
      .toThrow("MonoAtlas owns the ESLint configuration");
  });

  it.each(["/* eslint-disable no-unused-vars */", "/* eslint no-unused-vars: off */"])("preserves findings despite inline directive %s in the CLI runner", (directive) => {
    const { root } = fixture("src/main.js", `${directive}\nconst unused = 1;\nexport {};\n`);
    const result = runLint({ root, eslintArgs: ["--eslint-only"], write() {}, writeOutput() {} });
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ ruleId: "no-unused-vars", severity: "error" }));
    expect(result.execution).toContainEqual(expect.objectContaining({
      executor: { provider: "eslint", integration: "command", rule: "eslint" }, status: "completed",
    }));
  });

  it("preserves the registered hook finding despite a client inline disable", () => {
    const file = "src/Widget.jsx";
    const { root, config } = fixture(file, [
      "/* eslint-disable monoatlas-react-hooks/rules-of-hooks */",
      "function useState() { return []; }",
      "export function Widget({ enabled }) {",
      "  if (enabled) useState();",
      "  return null;",
      "}",
    ].join("\n"));
    const result = runWorkspaceClientLint({ root, config, files: [path.join(root, file)], timeoutMs: 30_000 });
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ ruleId: "REACT-017", severity: "error",
      evidence: expect.objectContaining({ engine: "oxlint", providerMessageId: "conditionalOrder" }) }));
  });

  it("uses both lint engines without allowing repository files to suppress findings", () => {
    const migrated = "src/migrated.mjs";
    const fallback = "src/inline-oxlint.mjs";
    const clean = "src/{literal}.mjs";
    const { root, config } = fixture(migrated, [
      "/* eslint-disable no-debugger, no-control-regex */",
      "debugger;",
      "const unused = 1;",
      "export const pattern = /[\\x00]/;",
      "export function enabled(value) { if (!!value) return true; return false; }",
    ].join("\n"));
    fs.writeFileSync(path.join(root, fallback), "/* oxlint-disable eslint/no-debugger */\ndebugger;\nexport {};\n");
    fs.writeFileSync(path.join(root, clean), 'export const visible = "oxlint-disable";\n');

    const result = runWorkspaceClientLint({ root, config, files: [migrated, fallback, clean], timeoutMs: 30_000 });
    expect(result.errors).toEqual([]);
    expect(result.diagnostics.map(({ ruleId }) => ruleId).sort())
      .toEqual(["QUALITY-002", "no-debugger", "no-debugger", "no-extra-boolean-cast", "no-unused-vars"]);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "no-debugger", provider: { id: "oxlint", rule: "eslint/no-debugger" },
        location: expect.objectContaining({ file: migrated, line: 2 }) }),
      expect.objectContaining({ ruleId: "no-debugger", provider: { id: "eslint", rule: "no-debugger" },
        location: expect.objectContaining({ file: fallback, line: 2 }) }),
      expect.objectContaining({ ruleId: "QUALITY-002",
        evidence: expect.objectContaining({ engine: "oxlint", messageId: "unexpected" }) }),
      expect.objectContaining({ ruleId: "no-extra-boolean-cast", fix: expect.objectContaining({ automatic: true }),
        evidence: expect.objectContaining({ engine: "oxlint", fix: expect.objectContaining({ text: "value" }) }) }),
    ]));
    expect(result.execution).toContainEqual(expect.objectContaining({
      executor: { provider: "oxlint", integration: "command", rule: "oxlint" }, status: "completed",
      scope: expect.objectContaining({ paths: [migrated, clean], coverage: "observed" }),
    }));
    expect(result.execution.filter(({ fallback }) => fallback?.code === "inline-configuration")).toEqual([
      expect.objectContaining({ scope: expect.objectContaining({ paths: [fallback] }),
        fallback: expect.objectContaining({ rules: expect.arrayContaining(["no-debugger"]) }) }),
    ]);
    expect(fs.readFileSync(path.join(root, migrated), "utf8")).toContain("!!value");
  });

  it("reports an Oxlint plugin failure without running ESLint for those rules", async () => {
    const file = "src/main.mjs";
    const { root } = fixture(file, "export const ready = true;\n");
    const plugin = path.join(root, ".monoatlas", "broken-rule.mjs");
    fs.writeFileSync(plugin, 'export default { create() { throw new Error("Broken fixture plugin"); } };\n');
    let eslintCalls = 0;
    const config = [{
      plugins: { "monoatlas-custom": { rules: { broken: { create() { eslintCalls += 1; return {}; } } } } },
      rules: { "monoatlas-custom/broken": "error" },
    }];
    const result = await lintOwnerFiles({ root, files: [file], config, registry: {}, extensionModules: { broken: plugin } });
    expect(eslintCalls).toBe(0);
    expect(result.errors.join("\n")).toContain("Broken fixture plugin");
    expect(result.execution).toEqual([
      expect.objectContaining({ executor: { provider: "oxlint", integration: "command", rule: "oxlint" },
        status: "failed", scope: expect.objectContaining({ paths: [file], coverage: "unknown" }) }),
    ]);
  });

  it("keeps variable-usage checks with a rule that requires the ESLint scope", async () => {
    const file = "src/main.mjs";
    const { root } = fixture(file, "const retained = true;\ndebugger;\n");
    const rule = { create(context) {
      return { Program(node) { context.sourceCode.markVariableAsUsed("retained", node); } };
    } };
    const config = [{
      plugins: { "monoatlas-custom": { rules: { retain: rule } } },
      rules: { "monoatlas-custom/retain": "error", "no-unused-vars": "error", "no-debugger": "error" },
    }];
    const result = await lintOwnerFiles({ root, files: [file], config, registry: {} });
    expect(result.errors).toEqual([]);
    expect(result.results[0].messages).toEqual([expect.objectContaining({ ruleId: "no-debugger", engine: "oxlint" })]);
    expect(result.execution.filter(({ fallback }) => fallback).map(({ fallback }) => fallback)).toEqual([
      expect.objectContaining({ code: "extension-rule-module-required", rules: ["monoatlas-custom/retain"] }),
      expect.objectContaining({ code: "shared-variable-usage", rules: ["no-unused-vars"] }),
    ]);
  });

  it("checks syntax under the declared module grammar", () => {
    const file = "services/api/src/main.js";
    const { root } = fixture(file, "return;\n");
    const owner = { kind: "application", applicationId: "api", workspaceId: "api" };
    const inventory = {
      nodes: [{ id: "api", root: "services/api", workspaceId: "api", owner, managed: true, profile: { id: "node-server" } }],
      files: [{ path: file, workspaceId: "api", owner, host: "node" }],
    };
    const result = runWorkspaceEslint({ root, inventory, tooling: { ignores: [], typescript: { manifest: [] }, rules: {} }, timeoutMs: 30_000 });
    expect(result.errors).toEqual([expect.objectContaining({ message: expect.stringContaining("'return' outside of function") })]);
    expect(result.records).toEqual([expect.objectContaining({ status: "failed" })]);
  });

  it("shares JSX variable usage with Oxlint's JavaScript unused-variable rule", () => {
    const file = "src/Widget.jsx";
    const { root, config } = fixture(file, [
      "function Button() { return null; }",
      "const unused = 1;",
      "export function Widget() { return <Button />; }",
    ].join("\n"));

    const result = runWorkspaceClientLint({ root, config, files: [file], timeoutMs: 30_000 });
    expect(result.errors).toEqual([]);
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "no-unused-vars")).toEqual([
      expect.objectContaining({ message: expect.stringContaining("'unused'"),
        evidence: expect.objectContaining({ engine: "oxlint", messageId: "unusedVar" }) }),
    ]);
  });

  it("keeps sibling file evidence while invalidating observations for the suppressed file", () => {
    const execution = ["src/suppressed.js", "src/clean.js"].map((file) => ({
      ruleId: "BOUNDARY-002", status: "completed", scope: { kind: "paths", paths: [file], coverage: "observed" },
    }));
    const before = structuredClone(execution);
    const result = excludeSuppressedEslintEvidence([
      { filePath: "/repo/src/suppressed.js", suppressedMessages: [{ ruleId: "local/domain-infrastructure" }] },
      { filePath: "/repo/src/clean.js", messages: [] },
    ], execution, "/repo");
    expect(result[0]).toMatchObject({ status: "unknown", scope: { coverage: "unknown" } });
    expect(result[1]).toEqual(execution[1]);
    expect(execution).toEqual(before);
  });

  it.each(["/* eslint-disable no-debugger */", "/* eslint no-debugger: off */"])("does not hide generic server findings with %s", (directive) => {
    const file = "services/api/src/main.js";
    const { root } = fixture(file, `${directive}\ndebugger;\nexport const api = true;\n`);
    const owner = { kind: "application", applicationId: "api", workspaceId: "api" };
    const inventory = {
      nodes: [{ id: "api", root: "services/api", workspaceId: "api", owner, managed: true, profile: { id: "node-server" } }],
      files: [{ path: file, workspaceId: "api", owner, host: "node" }],
    };
    const result = runWorkspaceEslint({ root, inventory, tooling: { ignores: [], typescript: { manifest: [] }, rules: {} }, timeoutMs: 30_000 });
    expect(result.errors).toEqual([]);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      ruleId: "no-debugger", provider: { id: "oxlint", rule: "eslint/no-debugger" },
      location: expect.objectContaining({ file, line: 2, column: 1 }),
    }));
    expect(result.records).toContainEqual(expect.objectContaining({ status: "completed", scope: expect.objectContaining({ coverage: "observed" }) }));
  });
});
