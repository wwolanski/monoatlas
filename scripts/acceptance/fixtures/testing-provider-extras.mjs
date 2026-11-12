/** Exercise server ESLint reporting through the installed analyzer's public API. */
export async function verifyTestingProviderExtras({ consumer, arch, run, write, writeJson, require, scratch }) {
  const assert = require("node:assert/strict");
  const fs = require("node:fs");
  const path = require("node:path");
  const { pathToFileURL } = require("node:url");
  const { analyzeRepository } = await import(pathToFileURL(require.resolve("@repoatlas/analyzer")).href);
  const root = path.join(scratch, "testing-provider-extras");
  fs.mkdirSync(root, { recursive: true });
  await run("git", ["init", "--quiet"], root, [0]);
  fs.symlinkSync(path.join(consumer, "node_modules"), path.join(root, "node_modules"), "dir");
  writeJson(root, "package.json", { name: "testing-provider-extras", private: true, type: "module", workspaces: ["services/*"] });
  writeJson(root, "services/api/package.json", { name: "@fixture/api", private: true, type: "module" });
  const config = arch.materializeRepositoryConfig({
    workspaces: { api: { root: "services/api", manifest: "services/api/package.json" } },
    applications: { api: { workspaceId: "api", profile: { id: "node-server", version: 1 }, units: [],
      architecture: arch.createServerArchitecture({ units: [] }), testing: null, scaffolding: null, rules: {} } },
  });
  config.tooling.typescript.projects = [];
  config.tooling.typescript.lintProject = null;
  config.tooling.tools.typecheck.projects = [];
  config.tooling.tools.typecheck.enabled = false;
  config.tooling.tools.knip.enabled = false;
  config.tooling.tools.eslint.enabled = true;
  writeJson(root, ".repoatlas/config.yaml", config);
  const file = "services/api/src/sanitizer.js";
  const source = String.raw`export const pattern = /\x00/;
export const escape = /\:/;
export function callback({}) {}
`;
  const analyze = () => analyzeRepository({ root, command: "lint" });
  write(root, file, source);
  const result = await analyze();
  assert.deepEqual(result.errors, [], "ordinary upstream violations must not become provider execution failures");
  for (const [ruleId, messageId, line, column] of [
    ["no-useless-escape", "unnecessaryEscape", 2, 24],
    ["no-empty-pattern", "unexpected", 3, 26],
  ]) {
    assert.ok(result.diagnostics.some((entry) => entry.ruleId === ruleId && entry.evidence.messageId === messageId &&
      entry.location?.file === file && entry.location.line === line && entry.location.column === column &&
      entry.provider.id === "eslint" && entry.provider.rule === ruleId), JSON.stringify(result.diagnostics));
  }
  assert.ok(result.diagnostics.some(({ ruleId, location }) => ruleId === "QUALITY-002" && location?.file === file),
    "mapped findings must survive beside upstream extras");
  const serverRecord = (report) => report.execution.records.filter(({ executor, owner }) =>
    executor.provider === "eslint" && owner.applicationId === "api");
  assert.ok(serverRecord(result).some(({ status, scope }) => status === "completed" && scope.coverage === "observed"));

  write(root, file, "export const invalid = ;\n");
  const invalid = await analyze();
  assert.ok(invalid.errors.some(({ stage, message }) => stage === "eslint" && message.includes("Parsing error")),
    "a real parser failure must remain an execution failure with its original message");
  assert.ok(serverRecord(invalid).some(({ status, scope }) => status === "failed" && scope.coverage === "unknown"));
  write(root, file, source);
  const recovered = await analyze();
  assert.deepEqual(recovered.errors, []);
  assert.ok(recovered.diagnostics.some(({ ruleId }) => ruleId === "no-useless-escape"));
  return [{ id: "installed server upstream extras are located diagnostics; parser failure retains unknown execution coverage and recovers",
    status: "passed", upstreamRules: ["no-useless-escape", "no-empty-pattern"], mappedRule: "QUALITY-002",
    ordinaryExecution: "completed/observed", parserExecution: "failed/unknown", recovery: "completed" }];
}
