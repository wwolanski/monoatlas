/*
 * @scenario-id repoatlas-analyzer-analysis-r7-eslint-integrity
 * @targets package:analyzer
 * @scenario rejects forwarded configuration/suppression override %s
 * @flow Read a configured repository → run analyzer stages → inspect diagnostics and execution evidence.
 * @expect The analyzer reports the verified result: rejects forwarded configuration/suppression override %s
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveRepositoryConfig } from "@repoatlas/analyzer/config";
import { explicitFixtureConfig } from "../../support/explicit-fixture-config.js";
import { runLint } from "@/infrastructure/eslint/lint-runner.js";
import { runWorkspaceClientLint } from "@/infrastructure/eslint/workspace-client-lint.js";
import { runWorkspaceEslint } from "@/infrastructure/eslint/workspace-lint.js";
import { excludeSuppressedEslintEvidence } from "@/infrastructure/eslint/result-integrity.js";

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function fixture(file, source) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-r7-integrity-"));
  roots.push(root);
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), source);
  const config = explicitFixtureConfig({
    applicationRoot: ".",
    paths: { tsconfig: null }, typescript: { manifest: [], projects: [], lintProject: null },
    tools: { typecheck: { enabled: false }, knip: { enabled: false } },
  });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "r7-integrity-fixture", type: "module" }));
  fs.mkdirSync(path.join(root, ".repoatlas"));
  fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(config));
  return { root, config: resolveRepositoryConfig(config, root) };
}

describe("canonical ESLint suppression evidence", () => {
  it.each(["--rule", "--rule=no-debugger:off", "--suppress-all", "--suppress-rule=no-debugger", "--suppressions-location=other.json", "--parser=other-parser", "--ignore-pattern=src/main.js", "--ext=.other", "--global=window", "--inline-config", "--no-no-inline-config", "src/clean-only.js"])("rejects forwarded configuration/suppression override %s", (argument) => {
    expect(() => runLint({ root: process.cwd(), eslintArgs: [argument], execute() { throw new Error("The executor must not start."); } }))
      .toThrow("RepoAtlas owns the ESLint configuration");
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
      "/* eslint-disable repoatlas-react-hooks/rules-of-hooks */",
      "function useState() { return []; }",
      "export function Widget({ enabled }) {",
      "  if (enabled) useState();",
      "  return null;",
      "}",
    ].join("\n"));
    const result = runWorkspaceClientLint({ root, config, files: [path.join(root, file)], timeoutMs: 30_000 });
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ ruleId: "REACT-017", severity: "error" }));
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
      ruleId: "no-debugger", message: "Unexpected 'debugger' statement.",
      location: expect.objectContaining({ file, line: 2, column: 1 }),
    }));
    expect(result.records).toContainEqual(expect.objectContaining({ status: "completed", scope: expect.objectContaining({ coverage: "observed" }) }));
  });
});
