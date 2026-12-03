/*
 * @scenario-id repoatlas-cli-analysis-outcome
 * @targets package:cli
 * @scenario reports configured and command-selected scope in text and JSON
 * @flow Invoke the RepoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: reports configured and command-selected scope in text and JSON
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runRepoAtlas } from "#cli/run-cli.js";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { linkConsumerTypeScript } from "../../../../scripts/acceptance/fixtures/typescript.mjs";
import { prepareReactPlatformFixture } from "../support/react-platform-fixture.js";

const roots = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("consistent public analysis outcomes", () => {
  it.each(["warning", "info", "error"])("uses the same %s outcome for lint and native diagnostics", async (severity) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-outcome-"));
    roots.push(root);
    linkConsumerTypeScript(root);
    await runRepoAtlas({ root, argv: ["seed", "--feature", "orders"], write() {} });
    prepareReactPlatformFixture(root, "client/src");
    fs.mkdirSync(path.join(root, "client/src/misc"));
    fs.mkdirSync(path.join(root, "client/src/features/orders/domain"), { recursive: true });
    fs.writeFileSync(path.join(root, "client/src/features/orders/domain/private.ts"), "export {};\n");
    fs.appendFileSync(path.join(root, "client/src/app/main.ts"), 'import "@/features/orders/index.js";\nimport "@/features/orders/domain/private.js";\n');
    const knipPath = path.join(root, ".repoatlas/knip.json");
    const knip = JSON.parse(fs.readFileSync(knipPath, "utf8"));
    knip.entry = ["client/src/app/main.ts"];
    fs.writeFileSync(knipPath, JSON.stringify(knip));
    const file = path.join(root, ".repoatlas/config.yaml");
    const config = JSON.parse(fs.readFileSync(file, "utf8"));
    const appId = Object.keys(config.applications)[0];
    config.applications[appId].rules = Object.fromEntries(["BOUNDARY-007", "STRUCTURE-006"].map((ruleId) => [ruleId, {
      enabled: true,
      severity,
      options: {},
      exceptions: [],
    }]));
    config.tooling.tools.knip.enabled = false;
    fs.writeFileSync(file, JSON.stringify(config));
    const output = [];
    const result = await runRepoAtlas({ root, argv: ["check", "--format=json", "--full"], write: (value) => output.push(value) });
    const json = JSON.parse(output.join(""));
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(severity !== "error");
    const relevant = json.diagnostics.filter(({ ruleId }) => ["BOUNDARY-007", "STRUCTURE-006"].includes(ruleId));
    expect(new Set(relevant.map(({ ruleId }) => ruleId))).toEqual(new Set(["BOUNDARY-007", "STRUCTURE-006"]));
    expect(relevant.every((diagnostic) => diagnostic.severity === severity && diagnostic.location.file && diagnostic.capability && diagnostic.provider.id)).toBe(true);
    expect(json.summary.problems).toBe(json.diagnostics.length);
    expect(json.summary[severity === "error" ? "errors" : severity === "warning" ? "warnings" : "info"]).toBeGreaterThanOrEqual(relevant.length);
  }, 30000);

  it("reports configured and command-selected scope in text and JSON", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-scope-"));
    roots.push(root);
    linkConsumerTypeScript(root);
    fs.mkdirSync(path.join(root, ".repoatlas"), { recursive: true });
    const configPath = path.join(root, ".repoatlas/config.yaml");
    const appId = "client";
    const config = repositoryModelConfig({
      apps: [{ id: appId, workspaceId: appId, root: "client", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    });
    config.tooling.paths = { source: "client/src", features: "client/src/features", packages: null, tests: null, tsconfig: null };
    config.tooling.tools = {
      ...config.tooling.tools,
      eslint: { ...config.tooling.tools.eslint, enabled: false },
      typecheck: { ...config.tooling.tools.typecheck, enabled: false, projects: [] },
      knip: { ...config.tooling.tools.knip, enabled: false },
    };
    config.tooling.rules["QUALITY-001"] = false;
    config.tooling.ignores.push("**/generated-output/**");
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "@fixture/scope", private: true, workspaces: ["client"] }));
    fs.mkdirSync(path.join(root, "client/src/features/orders"), { recursive: true });
    fs.writeFileSync(path.join(root, "client/package.json"), JSON.stringify({ name: "client", private: true, dependencies: { react: "*" } }));
    prepareReactPlatformFixture(root, "client/src");
    fs.writeFileSync(configPath, JSON.stringify(config));

    const jsonOutput = [];
    const result = await runRepoAtlas({ root, argv: ["typecheck", "--format=json", "--full"], write: (value) => jsonOutput.push(value) });
    const json = JSON.parse(jsonOutput.join(""));
    expect(json.configuration).toEqual(result.configuration);
    expect(json.configuration.status).toBe("resolved");
    expect(json.command).toBe("typecheck");
    expect(json.repository.applications).toContainEqual(expect.objectContaining({ id: appId, root: "client" }));

    const textOutput = [];
    await runRepoAtlas({ root, argv: ["typecheck"], write: (value) => textOutput.push(value) });
    expect(textOutput.join("\n")).toContain("Analysis scope: full");
    expect(textOutput.join("\n")).toContain("RepoAtlas workspace analysis");
    expect(textOutput.join("\n")).toContain("Analysis scope: full (scope omitted)");
  }, 30000);

  it("reports unknown facts and unknown execution records as separate analysis metrics", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-unknown-metrics-"));
    roots.push(root);
    linkConsumerTypeScript(root);
    fs.mkdirSync(path.join(root, ".repoatlas"), { recursive: true });
    const config = repositoryModelConfig({
      apps: [{ id: "renderer", workspaceId: "renderer", root: "apps/renderer", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    });
    config.tooling.tools.eslint.enabled = false;
    config.tooling.tools.knip.enabled = false;
    config.tooling.tools.typecheck.enabled = false;
    config.tooling.reviewedDynamicLoads = [{ path: "apps/renderer/src/main.js", line: 3, column: 1,
      code: "import(entry)", reason: "The fixture selects a module at runtime." }];
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "fixture", private: true, workspaces: ["apps/*"] }));
    fs.mkdirSync(path.join(root, "apps/renderer"), { recursive: true });
    fs.writeFileSync(path.join(root, "apps/renderer/package.json"), JSON.stringify({ name: "@fixture/renderer", private: true, type: "module" }));
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(config));
    fs.mkdirSync(path.join(root, "apps/renderer/src"), { recursive: true });
    fs.writeFileSync(path.join(root, "apps/renderer/src/main.js"), 'import "./missing.js";\nconst entry = process.argv[2];\nimport(entry);\n');

    const output = [];
    const result = await runRepoAtlas({ root, argv: ["check", "--detailed"], write: (value) => output.push(value) });

    expect(result.apiVersion).toBe("repoatlas.analysis/v2");
    const unknownExecutionRecords = result.execution.records.filter((record) => record.status === "unknown").length;
    expect(result.unknown.length).toBeGreaterThan(0);
    expect(unknownExecutionRecords).toBe(0);
    expect(result.ok).toBe(false);
    expect(output.join("\n")).toContain(`Unknown facts: ${result.unknown.length}; unknown execution records: ${unknownExecutionRecords}.`);
    expect(output.join("\n")).toContain("Reviewed dynamic load facts: 1 across 1 call site. See --select /unknown for review reasons.");
    expect(output.join("\n")).toContain(`RepoAtlas workspace analysis — ${result.status}`);
    expect(output.join("\n")).not.toContain("Unknown imports:");
    expect(output.join("\n")).toContain(`Execution summary (${result.execution.records.length} records):`);
    expect(output.join("\n")).toContain("Other execution outcomes by workspace:");
    expect(output.join("\n")).toContain("Workspace renderer:");
    expect(output.join("\n")).toContain("--select /execution/records");
    expect(output.join("\n")).not.toContain('{"kind":');
  }, 30000);
});
