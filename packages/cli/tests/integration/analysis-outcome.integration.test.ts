/*
 * @scenario-id monoatlas-cli-analysis-outcome
 * @targets package:cli
 * @scenario reports configured and command-selected scope in text and JSON
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: reports configured and command-selected scope in text and JSON
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { readRepositoryConfig } from "@monoatlas/analyzer/config";
import { afterEach, describe, expect, it } from "vitest";

import { isRecord } from "#cli/presentation/json-view.js";
import { runMonoAtlas } from "#cli/run-cli.js";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { linkConsumerTypeScript } from "../../../../scripts/acceptance/fixtures/typescript.mjs";
import { prepareReactPlatformFixture } from "../support/react-platform-fixture.js";

function fields(value: unknown): Record<string, unknown> {
  if (!isRecord(value) || Array.isArray(value)) throw new Error("Expected an object");
  return value;
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("Expected an array");
  return value;
}

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("consistent public analysis outcomes", () => {
  it.each(["warning", "info", "error"])("uses the same %s outcome for lint and native diagnostics", async (severity) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-outcome-"));
    roots.push(root);
    linkConsumerTypeScript(root);
    await runMonoAtlas({ root, argv: ["seed", "--feature", "orders"], write() {} });
    prepareReactPlatformFixture(root, "client/src");
    fs.mkdirSync(path.join(root, "client/src/misc"));
    fs.mkdirSync(path.join(root, "client/src/features/orders/domain"), { recursive: true });
    fs.writeFileSync(path.join(root, "client/src/features/orders/domain/private.ts"), "export {};\n");
    fs.appendFileSync(path.join(root, "client/src/app/main.ts"), 'import "@/features/orders/index.js";\nimport "@/features/orders/domain/private.js";\n');
    const knipPath = path.join(root, ".monoatlas/knip.json");
    const knip = fields(JSON.parse(fs.readFileSync(knipPath, "utf8")));
    knip.entry = ["client/src/app/main.ts"];
    fs.writeFileSync(knipPath, JSON.stringify(knip));
    const repositoryConfig = readRepositoryConfig(root);
    const config = fields(repositoryConfig.authored);
    const applications = fields(config.applications);
    const appId = Object.keys(applications)[0];
    fields(applications[appId]).rules = Object.fromEntries(["BOUNDARY-007", "STRUCTURE-006"].map((ruleId) => [ruleId, {
      enabled: true,
      severity,
      options: {},
      exceptions: [],
    }]));
    fields(fields(fields(config.tooling).tools).knip).enabled = false;
    fs.writeFileSync(path.join(root, `.monoatlas/config/applications/${appId}.yaml`), JSON.stringify(applications[appId]));
    fs.writeFileSync(path.join(root, ".monoatlas/config/tooling.yaml"), JSON.stringify(config.tooling));
    const output: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["check", "--format=json", "--full"], write: (value) => output.push(value) });
    const json = fields(JSON.parse(output.join("")));
    const diagnostics = list(json.diagnostics).map(fields);
    const summary = fields(json.summary);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(severity !== "error");
    const relevant = diagnostics.filter(({ ruleId }) => ruleId === "BOUNDARY-007" || ruleId === "STRUCTURE-006");
    expect(new Set(relevant.map(({ ruleId }) => ruleId))).toEqual(new Set(["BOUNDARY-007", "STRUCTURE-006"]));
    expect(relevant.every((diagnostic) => diagnostic.severity === severity && fields(diagnostic.location).file && diagnostic.capability && fields(diagnostic.provider).id)).toBe(true);
    expect(summary.problems).toBe(diagnostics.length);
    expect(summary[severity === "error" ? "errors" : severity === "warning" ? "warnings" : "info"]).toBeGreaterThanOrEqual(relevant.length);
  });

  it("reports configured and command-selected scope in text and JSON", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-scope-"));
    roots.push(root);
    linkConsumerTypeScript(root);
    fs.mkdirSync(path.join(root, ".monoatlas"), { recursive: true });
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const appId = "client";
    const config = fields(repositoryModelConfig({
      apps: [{ id: appId, workspaceId: appId, root: "client", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    }));
    const tooling = fields(config.tooling);
    const tools = fields(tooling.tools);
    tooling.paths = { source: "client/src", features: "client/src/features", packages: null, tests: null, tsconfig: null };
    tooling.tools = {
      ...tools,
      eslint: { ...fields(tools.eslint), enabled: false },
      typecheck: { ...fields(tools.typecheck), enabled: false, projects: [] },
      knip: { ...fields(tools.knip), enabled: false },
    };
    fields(tooling.rules)["QUALITY-001"] = false;
    list(tooling.ignores).push("**/generated-output/**");
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "@fixture/scope", private: true, workspaces: ["client"] }));
    fs.mkdirSync(path.join(root, "client/src/features/orders"), { recursive: true });
    fs.writeFileSync(path.join(root, "client/package.json"), JSON.stringify({ name: "client", private: true, dependencies: { react: "*" } }));
    prepareReactPlatformFixture(root, "client/src");
    fs.writeFileSync(configPath, JSON.stringify(config));

    const jsonOutput: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["typecheck", "--format=json", "--full"], write: (value) => jsonOutput.push(value) });
    const json = fields(JSON.parse(jsonOutput.join("")));
    expect(json.configuration).toEqual(fields(result).configuration);
    expect(fields(json.configuration).status).toBe("resolved");
    expect(json.command).toBe("typecheck");
    expect(fields(json.repository).applications).toContainEqual(expect.objectContaining({ id: appId, root: "client" }));

    const textOutput: string[] = [];
    await runMonoAtlas({ root, argv: ["typecheck"], write: (value) => textOutput.push(value) });
    expect(textOutput.join("\n")).toContain("Analysis scope: full");
    expect(textOutput.join("\n")).toContain("MonoAtlas workspace analysis");
    expect(textOutput.join("\n")).toContain("Analysis scope: full (scope omitted)");
  });

  it("reports unknown facts and unknown execution records as separate analysis metrics", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-unknown-metrics-"));
    roots.push(root);
    linkConsumerTypeScript(root);
    fs.mkdirSync(path.join(root, ".monoatlas"), { recursive: true });
    const config = fields(repositoryModelConfig({
      apps: [{ id: "renderer", workspaceId: "renderer", root: "apps/renderer", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    }));
    const tooling = fields(config.tooling);
    const tools = fields(tooling.tools);
    fields(tools.eslint).enabled = false;
    fields(tools.knip).enabled = false;
    fields(tools.typecheck).enabled = false;
    tooling.reviewedDynamicLoads = [{ path: "apps/renderer/src/main.js", line: 3, column: 1,
      code: "import(entry)", reason: "The fixture selects a module at runtime." }];
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "fixture", private: true, workspaces: ["apps/*"] }));
    fs.mkdirSync(path.join(root, "apps/renderer"), { recursive: true });
    fs.writeFileSync(path.join(root, "apps/renderer/package.json"), JSON.stringify({ name: "@fixture/renderer", private: true, type: "module" }));
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
    fs.mkdirSync(path.join(root, "apps/renderer/src"), { recursive: true });
    fs.writeFileSync(path.join(root, "apps/renderer/src/main.js"), 'import "./missing.js";\nconst entry = process.argv[2];\nimport(entry);\n');

    const output: string[] = [];
    const result = await runMonoAtlas({ root, argv: ["check", "--detailed"], write: (value) => output.push(value) });

    const report = fields(result);
    const records = list(fields(report.execution).records);
    const facts = list(report.unknown);
    if (typeof report.status !== "string") throw new Error("Missing analysis status");
    expect(report.apiVersion).toBe("monoatlas.analysis/v2");
    const unknownExecutionRecords = records.filter((record) => fields(record).status === "unknown").length;
    expect(facts.length).toBeGreaterThan(0);
    expect(records.filter((record) => fields(record).status === "unknown").map((record) => fields(record).ruleId))
      .toEqual(["TEST-002"]);
    expect(result.ok).toBe(false);
    expect(output.join("\n")).toContain(`Unknown facts: ${facts.length}; unknown execution records: ${unknownExecutionRecords}.`);
    expect(output.join("\n")).toContain("Reviewed dynamic load facts: 1 across 1 call site. See --select /unknown for review reasons.");
    expect(output.join("\n")).toContain(`MonoAtlas workspace analysis — ${report.status}`);
    expect(output.join("\n")).not.toContain("Unknown imports:");
    expect(output.join("\n")).toContain(`Execution summary (${records.length} records):`);
    expect(output.join("\n")).toContain("Other execution outcomes by workspace:");
    expect(output.join("\n")).toContain("Workspace renderer:");
    expect(output.join("\n")).toContain("--select /execution/records");
    expect(output.join("\n")).not.toContain('{"kind":');
  });
});
