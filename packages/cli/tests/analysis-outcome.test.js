import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runRepoAtlas } from "@cli/run-cli.js";
import { materializeRepositoryConfig } from "@repoatlas/analyzer/config";
import { repositoryModelConfig } from "../../../scripts/acceptance/fixtures/repository-model.mjs";
import { prepareReactPlatformFixture } from "./helpers/react-platform-fixture.js";

const roots = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("consistent public analysis outcomes", () => {
  it.each(["warning", "info", "error"])("uses the same %s outcome for lint and native diagnostics", async (severity) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-outcome-"));
    roots.push(root);
    await runRepoAtlas({ root, argv: ["seed", "--feature", "orders"], write() {} });
    prepareReactPlatformFixture(root);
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
    config.rules = Object.fromEntries(["BOUNDARY-007", "STRUCTURE-006"].map((ruleId) => [ruleId, {
      enabled: true,
      severity,
      options: {},
      exceptions: [],
    }]));
    fs.writeFileSync(file, JSON.stringify(config));
    const output = [];
    const result = await runRepoAtlas({ root, argv: ["check", "--format=json"], write: (value) => output.push(value) });
    const json = JSON.parse(output.join(""));
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(severity !== "error");
    expect(json.diagnostics).toHaveLength(2);
    expect(json.diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual(["BOUNDARY-007", "STRUCTURE-006"]);
    expect(json.diagnostics.every((diagnostic) => diagnostic.severity === severity && diagnostic.location.file && diagnostic.capability && diagnostic.provider.id)).toBe(true);
    expect(json.summary).toEqual({ problems: 2, errors: severity === "error" ? 2 : 0, warnings: severity === "warning" ? 2 : 0, info: severity === "info" ? 2 : 0 });
  }, 30000);

  it("reports configured and command-selected scope in text and JSON", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-scope-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, ".repoatlas"), { recursive: true });
    const configPath = path.join(root, ".repoatlas/config.yaml");
    const appId = "client";
    const config = materializeRepositoryConfig({
      applications: { [appId]: { kind: "react-client", root: "client", testing: null } },
      architecture: null,
      paths: { packages: null, tsconfig: null },
      tools: { eslint: { enabled: false }, typecheck: { enabled: false }, knip: { enabled: false } },
      rules: { "QUALITY-001": false },
    });
    config.ignores.push("**/generated-output/**");
    fs.writeFileSync(configPath, JSON.stringify(config));

    const jsonOutput = [];
    const result = await runRepoAtlas({ root, argv: ["typecheck", "--format=json"], write: (value) => jsonOutput.push(value) });
    const json = JSON.parse(jsonOutput.join(""));
    expect(json.configuration).toEqual(result.configuration);
    expect(json.configuration).toMatchObject({
      status: "explicit",
      exclusions: expect.arrayContaining([
        expect.objectContaining({ field: `applications.${appId}.testing` }),
        expect.objectContaining({ field: "architecture" }),
        expect.objectContaining({ field: "tools.typecheck.enabled" }),
        expect.objectContaining({ field: "rules.QUALITY-001.enabled" }),
        expect.objectContaining({ field: "ignores", values: expect.arrayContaining(["**/generated-output/**"]) }),
      ]),
      command: { name: "typecheck", exclusions: expect.arrayContaining([expect.objectContaining({ field: "tools.knip" })]) },
    });

    const textOutput = [];
    await runRepoAtlas({ root, argv: ["typecheck"], write: (value) => textOutput.push(value) });
    expect(textOutput.join("\n")).toContain("=== analysis scope ===");
    expect(textOutput.join("\n")).toContain(`applications.${appId}.testing`);
    expect(textOutput.join("\n")).toContain("**/generated-output/**");
    expect(textOutput.join("\n")).toContain("typecheck");
  }, 30000);

  it("reports unknown facts and unknown execution records as separate v2 metrics", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-unknown-metrics-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, ".repoatlas"), { recursive: true });
    const config = repositoryModelConfig({
      apps: [{ id: "renderer", workspaceId: "renderer", root: "apps/renderer", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    });
    config.tooling.tools.eslint.enabled = false;
    config.tooling.tools.knip.enabled = false;
    config.tooling.tools.typecheck.enabled = false;
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "fixture", private: true, workspaces: ["apps/*"] }));
    fs.mkdirSync(path.join(root, "apps/renderer"), { recursive: true });
    fs.writeFileSync(path.join(root, "apps/renderer/package.json"), JSON.stringify({ name: "@fixture/renderer", private: true, type: "module" }));
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(config));
    fs.mkdirSync(path.join(root, "apps/renderer/src"), { recursive: true });
    fs.writeFileSync(path.join(root, "apps/renderer/src/main.js"), 'import "./missing.js";\n');

    const output = [];
    const result = await runRepoAtlas({ root, argv: ["check"], write: (value) => output.push(value) });

    expect(result.apiVersion).toBe("repoatlas.analysis/v2");
    const unknownExecutionRecords = result.execution.records.filter((record) => record.status === "unknown").length;
    expect(result.unknown.length).toBeGreaterThan(0);
    expect(unknownExecutionRecords).toBe(0);
    expect(result.ok).toBe(false);
    expect(output.join("\n")).toContain(`Unknown facts: ${result.unknown.length}; unknown execution records: ${unknownExecutionRecords}.`);
    expect(output.join("\n")).toContain(`RepoAtlas workspace analysis — ${result.status}`);
    expect(output.join("\n")).not.toContain("Unknown imports:");
  }, 30000);
});
