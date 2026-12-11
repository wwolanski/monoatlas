/*
 * @scenario-id monoatlas-cli-analysis-preflight
 * @targets package:cli
 * @scenario preserves multiple structured resolver issues in JSON preflight output
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: preserves multiple structured resolver issues in JSON preflight output
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { materializeRepositoryConfig } from "@monoatlas/analyzer/config";
import { afterEach, describe, expect, it, vi } from "vitest";

import { configurationFailure } from "#cli/presentation/diagnostics.js";
import { runMonoAtlas } from "#cli/run-cli.js";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { linkConsumerTypeScript } from "../../../../scripts/acceptance/fixtures/typescript.mjs";
import { prepareReactPlatformFixture } from "../support/react-platform-fixture.js";

const commands = ["check", "lint", "repo", "typecheck", "dead-code"];
const roots = [];
const cliPath = fileURLToPath(new URL("../../bin/matlas.js", import.meta.url));

function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-preflight-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "package.json"), '{"name":"@fixture/preflight","type":"module"}\n');
  return root;
}

function writeConfig(root, overrides = {}) {
  fs.mkdirSync(path.join(root, ".monoatlas"), { recursive: true });
  const baseTooling = {
    paths: { source: "src", features: null, packages: null, tests: null, tsconfig: null },
    typescript: { projects: [], lintProject: null },
    tools: {
      eslint: { enabled: false },
      typecheck: { enabled: false, projects: [] },
      knip: { enabled: false, config: null, project: null },
    },
  };
  const suppliedTooling = overrides.tooling ?? {};
  const config = materializeRepositoryConfig({
    ...overrides,
    workspaces: { root: { root: ".", manifest: "package.json" } },
    unmanaged: { root: { workspaceId: "root", reason: "Explicit test workspace with no declared architecture." } },
    tooling: {
      ...baseTooling,
      ...suppliedTooling,
      paths: { ...baseTooling.paths, ...suppliedTooling.paths },
      typescript: { ...baseTooling.typescript, ...suppliedTooling.typescript },
      tools: { ...baseTooling.tools, ...suppliedTooling.tools },
    },
  });
  fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
}

function snapshot(root, allowAnalysisCache = false) {
  const entries = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const absolute = path.join(directory, entry.name);
      const relative = path.relative(root, absolute);
      if (allowAnalysisCache && (relative === path.join(".monoatlas", ".cache") ||
        relative === path.join(".monoatlas", ".cache", ".gitignore") ||
        relative === path.join(".monoatlas", ".cache", "analysis.sqlite"))) {
        if (entry.isDirectory()) visit(absolute);
        continue;
      }
      if (entry.isSymbolicLink()) {
        entries.push([relative, "symlink", fs.readlinkSync(absolute)]);
      } else if (entry.isDirectory()) {
        entries.push([relative, "directory"]);
        visit(absolute);
      } else {
        entries.push([relative, "file", fs.readFileSync(absolute)]);
      }
    }
  };
  visit(root);
  return entries;
}

afterEach(() => {
  vi.restoreAllMocks();
  roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true }));
});

describe("analysis CLI preparation", () => {
  it("announces the actual automatic pool before opening the cache and labels manual overrides", async () => {
    const root = temporaryRoot();
    writeConfig(root);
    linkConsumerTypeScript(root);
    const lines = [];
    let cacheExistedAtStart;
    const result = await runMonoAtlas({ root, argv: ["check"], write(line) {
      if (!lines.length) cacheExistedAtStart = fs.existsSync(path.join(root, ".monoatlas/.cache/analysis.sqlite"));
      lines.push(line);
    } });
    expect(cacheExistedAtStart).toBe(false);
    const { concurrency, memoryBudgetMb, workerMemoryMb } = result.performance.resources;
    expect(lines[0]).toBe(`Running check | --workers ${concurrency} (auto) | --memory-budget ${memoryBudgetMb} MiB (auto) | --worker-memory ${workerMemoryMb} MiB (auto)`);
    const manual = [];
    await runMonoAtlas({ root, argv: ["check", "--workers", "8", "--memory-budget", "2048"],
      write: (line) => manual.push(line) });
    expect(manual[0]).toBe("Running check | --workers 8 (manual) | --memory-budget 2048 MiB (manual) | --worker-memory 1024 MiB (auto) | effective worker limit 2");
    writeConfig(root, { tooling: { tools: { output: { format: "json" } } } });
    const json = [];
    await runMonoAtlas({ root, argv: ["check"], write: (line) => json.push(line) });
    expect(json).toHaveLength(1);
    expect(JSON.parse(json[0]).performance.resources).toBeDefined();
  }, 30000);

  it("preserves multiple structured resolver issues in JSON preflight output", () => {
    const output = [];
    const issues = [
      { field: "applications.client.profile", code: "required-declaration", message: "Declare the application profile.", hint: "Choose an explicit application profile." },
      { field: "tooling.tools.typecheck.enabled", code: "required-declaration", message: "Declare whether typecheck is enabled." },
    ];

    const result = configurationFailure({ command: "check", root: "/repository", format: "json", issues, write: (value) => output.push(value) });

    expect(result.errors).toEqual(issues.map((issue) => ({ stage: "configuration", ...issue })));
    expect(JSON.parse(output[0])).toMatchObject({
      errors: result.errors,
      execution: { records: [] },
      coverage: null,
      configuration: { status: "invalid", fingerprint: null },
    });
  });

  const missingCases = commands.flatMap((command) => [false, true].flatMap((directoryExists) => [
    { command, directoryExists, format: "text", options: [] },
    { command, directoryExists, format: "json", options: ["--format", "json"] },
    { command, directoryExists, format: "json=", options: ["--format=json"] },
  ]));

  it.each(missingCases)("rejects $command with directory=$directoryExists as $format before analysis", async ({ command, directoryExists, format, options }) => {
    const root = temporaryRoot();
    if (directoryExists) {
      fs.mkdirSync(path.join(root, ".monoatlas"));
      fs.writeFileSync(path.join(root, ".monoatlas/notes.txt"), "Keep this file.\n");
    }
    const before = snapshot(root);
    const output = [];
    const writeOutput = vi.fn();

    const result = await runMonoAtlas({ root, argv: [command, ...options], write: (value) => output.push(value), writeOutput });

    expect(result).toMatchObject({
      ok: false,
      command,
      diagnostics: [],
      errors: [{ stage: "configuration", field: ".monoatlas/config.yaml", hint: expect.stringContaining("matlas init") }],
    });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toContain(path.join(root, ".monoatlas/config.yaml"));
    const jsonOutput = format.startsWith("json");
    const rendered = output.join("\n");
    const structured = jsonOutput ? JSON.parse(output[0]) : null;
    expect({
      lineCount: output.length,
      containsConfig: jsonOutput ? structured.errors[0].message.includes(".monoatlas/config.yaml") : rendered.includes(".monoatlas/config.yaml"),
      containsInit: jsonOutput ? structured.errors[0].hint.includes("matlas init") : rendered.includes("matlas init"),
      payload: structured && { command: structured.command, diagnostics: structured.diagnostics, errors: structured.errors },
    }).toEqual({
      lineCount: jsonOutput ? 1 : output.length,
      containsConfig: true,
      containsInit: true,
      payload: jsonOutput ? { command, diagnostics: [], errors: result.errors } : null,
    });
    expect(writeOutput).not.toHaveBeenCalled();
    expect(snapshot(root)).toEqual(before);
  });

  it.each(commands)("does not load repository code when %s has no configuration", async (command) => {
    const root = temporaryRoot();
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"),
      'import fs from "node:fs";\nfs.writeFileSync(new URL("./loaded", import.meta.url), "loaded");\nexport default {};\n');
    const before = snapshot(root);

    const result = await runMonoAtlas({ root, argv: [command, "--format=json"], write() {} });

    expect(result.errors).toMatchObject([{ stage: "configuration", field: ".monoatlas/config.yaml" }]);
    expect(snapshot(root)).toEqual(before);
  });

  it.each(commands)("runs %s with only explicit configuration and leaves optional scaffold absent", async (command) => {
    const root = temporaryRoot();
    writeConfig(root, { tooling: { rules: { "QUALITY-001": { severity: "error", options: { maxLines: 2 } } } } });
    if (["check", "typecheck"].includes(command)) linkConsumerTypeScript(root);
    fs.writeFileSync(path.join(root, "src/large.js"), "const first = 1;\nconst second = 2;\nconst third = 3;\n");
    const before = snapshot(root);
    const output = [];

    const result = await runMonoAtlas({ root, argv: [command, "--format=json", "--full"], write: (value) => output.push(value) });

    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    const expectedDiagnostics = ["check", "repo"].includes(command) ? [
      { ruleId: "TOOLING-011", severity: "warning", location: { file: ".gitignore" } },
      { ruleId: "TOOLING-012", severity: "warning", location: { file: ".gitignore" } },
    ] : [];
    expect(result.diagnostics).toMatchObject(expectedDiagnostics);
    expect(JSON.parse(output.join("")).diagnostics).toEqual(result.diagnostics);
    expect(snapshot(root, ["check", "typecheck"].includes(command))).toEqual(before);
  });

  it("preserves recognized legacy scaffold bytes", async () => {
    const root = temporaryRoot();
    writeConfig(root);
    linkConsumerTypeScript(root);
    const legacy = '{"$schema":"https://json.schemastore.org/tsconfig","compilerOptions":{"noEmit":true,"skipLibCheck":true},"include":["../src/**/*.ts","../src/**/*.tsx"],"exclude":["../node_modules/**","../.monoatlas/**"]}\n';
    fs.writeFileSync(path.join(root, ".monoatlas/tsconfig.json"), legacy);
    const before = snapshot(root);

    const result = await runMonoAtlas({ root, argv: ["check", "--format=json"], write() {} });

    expect(result.ok).toBe(true);
    expect(snapshot(root, true)).toEqual(before);
  });

  it.each([null, "5.9.3", "7.0.1", "7.0.2-rc", "7.0.2"])("stops check before loading extensions for an unavailable compiler (%s)", async (version) => {
    const root = temporaryRoot();
    writeConfig(root);
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("Extension must not load");\n');
    if (version) {
      const compiler = path.join(root, "node_modules/typescript");
      fs.mkdirSync(compiler, { recursive: true });
      fs.writeFileSync(path.join(compiler, "package.json"), JSON.stringify({ name: "typescript", version, bin: { tsc: "bin/tsc" } }));
      fs.mkdirSync(path.join(compiler, "bin"));
      fs.writeFileSync(path.join(compiler, "bin/tsc"), "");
    }
    const output = [];
    const result = await runMonoAtlas({ root, argv: ["check", "--format=json"], write: (value) => output.push(value) });
    expect(result.errors).toEqual([expect.objectContaining({ stage: "typecheck", code: "typescript-dependency",
      requiredVersion: "7.0.2", actualVersion: version, field: root, message: expect.stringContaining("npm install --save-dev --save-exact") })]);
    expect(result.execution.records).toEqual([]);
    expect(result.performance.stages).toEqual([]);
    expect(JSON.parse(output[0]).errors).toEqual(result.errors);
  });

  it("rejects a conflicting compiler resolved from a referenced project", async () => {
    const root = temporaryRoot();
    const referenced = path.join(root, "src");
    writeConfig(root, { tooling: { typescript: { projects: ["tsconfig.json"] } } });
    linkConsumerTypeScript(root);
    fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({ files: [], references: [{ path: "./src" }] }));
    fs.writeFileSync(path.join(referenced, "tsconfig.json"), "{}");
    const conflicting = path.join(referenced, "node_modules/typescript");
    fs.mkdirSync(conflicting, { recursive: true });
    fs.writeFileSync(path.join(conflicting, "package.json"), JSON.stringify({ name: "typescript", version: "7.0.1" }));

    const result = await runMonoAtlas({ root, argv: ["typecheck", "--format=json"], write() {} });

    expect(result.errors).toEqual([expect.objectContaining({ stage: "typecheck", code: "typescript-dependency", field: referenced,
      requiredVersion: "7.0.2", actualVersion: "7.0.1" })]);
    expect(result.performance.stages).toEqual([]);
  });

  it.each([
    { contents: "paths: [", message: /invalid YAML/ },
    { overrides: { tooling: { tools: { output: { format: "yaml" } } } }, field: "tooling.tools.output.format", message: /Choose text or json/, hint: /Correct the declarations/ },
  ])("leaves invalid configuration to analyzer validation: %j", async ({ contents, overrides, field, message, hint }) => {
    const root = temporaryRoot();
    if (overrides) writeConfig(root, overrides);
    else {
      writeConfig(root);
      fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), contents);
    }
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), 'throw new Error("Extension must not load");\n');
    const before = snapshot(root);
    const output = [];

    const result = await runMonoAtlas({ root, argv: ["check", "--format=json"], write: (value) => output.push(value) });

    expect(result.ok).toBe(false);
    expect(result.errors).toMatchObject([{ stage: "configuration", field: field ?? ".monoatlas/config.yaml" }]);
    expect(result.errors[0].message).toMatch(message);
    const hintMatches = hint === undefined
      ? result.errors[0].hint === undefined
      : hint.test(result.errors[0].hint);
    expect(hintMatches).toBe(true);
    expect(JSON.parse(output.join("")).errors).toEqual(result.errors);
    expect(snapshot(root)).toEqual(before);
  });

  it("rejects a directory at config.yaml without suggesting init", async () => {
    const root = temporaryRoot();
    fs.mkdirSync(path.join(root, ".monoatlas/config.yaml"), { recursive: true });
    const before = snapshot(root);
    const output = [];

    const result = await runMonoAtlas({ root, argv: ["check"], write: (value) => output.push(value) });

    expect(result).toMatchObject({ ok: false, errors: [{ stage: "configuration", field: ".monoatlas/config.yaml", message: expect.stringContaining("regular file") }] });
    expect(result.errors[0].hint).toBeUndefined();
    expect(output.join("\n")).not.toContain("matlas init");
    expect(snapshot(root)).toEqual(before);
  });

  it("reports access failures separately from missing configuration", async () => {
    const root = temporaryRoot();
    writeConfig(root);
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const before = snapshot(root);
    const originalStat = fs.statSync;
    vi.spyOn(fs, "statSync").mockImplementation((candidate, ...args) => {
      if (candidate === configPath) throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
      return originalStat(candidate, ...args);
    });
    const output = [];

    const result = await runMonoAtlas({ root, argv: ["check"], write: (value) => output.push(value) });

    expect(result).toMatchObject({ ok: false, errors: [{ stage: "configuration", message: expect.stringContaining("EACCES") }] });
    expect(result.errors[0].hint).toBeUndefined();
    expect(output.join("\n")).not.toContain("matlas init");
    expect(snapshot(root)).toEqual(before);
  });

  it("does not generate a missing input for an active Knip provider", async () => {
    const root = temporaryRoot();
    writeConfig(root);
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    config.tooling.tools.knip.enabled = true;
    config.tooling.tools.knip.config = ".monoatlas/knip.json";
    fs.writeFileSync(configPath, JSON.stringify(config));
    const before = snapshot(root);

    const result = await runMonoAtlas({ root, argv: ["dead-code", "--format=json"], write() {} });

    expect(result).toMatchObject({ ok: false, errors: [{ stage: "knip" }] });
    expect(snapshot(root)).toEqual(before);
  });

  it("prints all check findings, summarizes typecheck findings and pages the original diagnostics", async () => {
    const root = temporaryRoot();
    const config = repositoryModelConfig({
      apps: [], servers: [], unmanaged: [],
      packages: [{ id: "root", workspaceId: "root", root: ".", name: "@fixture/preflight", capabilities: ["node"] }],
    });
    config.tooling.typescript.projects = ["tsconfig.json"];
    config.tooling.tools.typecheck.enabled = true;
    config.tooling.tools.typecheck.projects = ["tsconfig.json"];
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
    linkConsumerTypeScript(root);
    fs.writeFileSync(path.join(root, ".gitignore"), "!**/application/ports/out/\n!**/infrastructure/adapters/out/\n");
    fs.writeFileSync(path.join(root, "tsconfig.json"), '{"compilerOptions":{"noErrorTruncation":true},"include":["src/**/*.ts"]}\n');
    const invalidValue = `${"long-type-".repeat(40)}end-of-type`;
    fs.writeFileSync(path.join(root, "src/failures.ts"), Array.from({ length: 40 }, (_, index) =>
      `export const value${index}: "expected" = "${index === 0 ? invalidValue : "value"}";`).join("\n"));

    const longMessage = `Type '"${invalidValue}"' is not assignable to type '"expected"'.`;
    const checked = spawnSync(process.execPath, [cliPath, "check"], { cwd: root, encoding: "utf8" });
    expect(checked.status, checked.stdout + checked.stderr).toBe(1);
    expect(checked.stdout).toContain(longMessage);
    expect(checked.stdout).toContain("src/failures.ts:40:");
    expect(checked.stdout).toContain("Analysis scope: full (scope omitted)");

    const text = spawnSync(process.execPath, [cliPath, "typecheck"], { cwd: root, encoding: "utf8" });
    expect(text.status, text.stdout + text.stderr).toBe(1);
    expect(text.stdout).toContain("40 problems (40 errors, 0 warnings, 0 info)");
    expect(text.stdout).toContain("Showing 10 of 40 findings");
    expect(text.stdout).toContain("--select /diagnostics");
    expect(text.stdout).toContain("src/failures.ts:1:");
    expect(text.stdout).toContain(longMessage);
    expect(text.stdout).not.toContain("src/failures.ts:40:");

    const output = [];
    const report = await runMonoAtlas({ root, argv: ["typecheck", "--format", "json"], write: (line) => output.push(line) });
    const preview = JSON.parse(output.join(""));
    expect(report.diagnostics).toHaveLength(40);
    expect(preview).toMatchObject({ apiVersion: "monoatlas.output-overview/v1", overview: {
      ok: false, summary: { errors: 40, problems: 40 },
    } });
    expect(preview.overview.diagnostics[0]).toMatchObject({ ruleId: "TYPECHECK-001", location: { file: "src/failures.ts", line: 1 } });
    expect(preview.overview.diagnostics.length).toBeLessThan(report.diagnostics.length);

    const selected = spawnSync(process.execPath, [cliPath, "check", "--select", "/diagnostics", "--offset", "20", "--limit", "2"],
      { cwd: root, encoding: "utf8" });
    expect(selected.status).toBe(1);
    expect(JSON.parse(selected.stdout)).toMatchObject({ apiVersion: "monoatlas.output-page/v1",
      pointer: "/diagnostics", offset: 20, total: 40, nextOffset: 22, value: report.diagnostics.slice(20, 22) });
  }, 30_000);

  it("preserves an empty YAML file and reports all missing declarations before checks", async () => {
    const root = temporaryRoot();
    writeConfig(root);
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), "");
    const before = snapshot(root);

    const result = await runMonoAtlas({ root, argv: ["typecheck", "--format=json"], write() {} });

    expect(result.ok).toBe(false);
    expect(result.errors.length).toBeGreaterThan(1);
    expect(result.errors.every(({ stage }) => stage === "configuration")).toBe(true);
    expect(result.diagnostics).toEqual([]);
    expect(result.execution.records).toEqual([]);
    expect(snapshot(root)).toEqual(before);
  });

  it("preserves an unreadable file and lets the analyzer report the read error", async () => {
    const root = temporaryRoot();
    writeConfig(root);
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const before = snapshot(root);
    const originalRead = fs.readFileSync;
    const read = vi.spyOn(fs, "readFileSync").mockImplementation((candidate, ...args) => {
      if (candidate === configPath) throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
      return originalRead(candidate, ...args);
    });
    const output = [];

    const result = await runMonoAtlas({ root, argv: ["check"], write: (value) => output.push(value) });

    expect(result).toMatchObject({ ok: false, errors: [{ stage: "configuration", message: expect.stringContaining("could not be read: EACCES") }] });
    expect(output.join("\n")).not.toContain("matlas init");
    read.mockRestore();
    expect(snapshot(root)).toEqual(before);
  });

  it.each([true, false])("reads the repository configuration from a nested package with Git=%s", async (git) => {
    const root = temporaryRoot();
    writeConfig(root, {
      workspaces: { client: { root: "client", manifest: "client/package.json" } },
      unmanaged: { client: { workspaceId: "client", reason: "Explicit root-discovery test scope." } },
    });
    if (git) fs.mkdirSync(path.join(root, ".git"));
    const nested = path.join(root, "client");
    fs.mkdirSync(nested);
    fs.writeFileSync(path.join(nested, "package.json"), "{}\n");
    const before = snapshot(root);

    const result = await runMonoAtlas({ root: nested, argv: ["repo", "--format=json"], write() {} });

    expect(result).toMatchObject({ ok: true, root, errors: [] });
    expect(snapshot(root)).toEqual(before);
  });

  it("reports the missing configuration at the Git root from a nested package", async () => {
    const root = temporaryRoot();
    fs.mkdirSync(path.join(root, ".git"));
    const nested = path.join(root, "client");
    fs.mkdirSync(nested);
    fs.writeFileSync(path.join(nested, "package.json"), "{}\n");
    const before = snapshot(root);

    const result = await runMonoAtlas({ root: nested, argv: ["check", "--format=json"], write() {} });

    expect(result).toMatchObject({ ok: false, errors: [{ stage: "configuration", message: expect.stringContaining(path.join(root, ".monoatlas/config.yaml")) }] });
    expect(snapshot(root)).toEqual(before);
  });

  it.each([["--help"], ["rules"], ["inspect-rule", "IMPORT-002"], ["decisions"], ["reference"]].map((argv) => [argv]))("keeps informational commands available on an empty root: %j", async (argv) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-no-config-"));
    roots.push(root);

    const result = await runMonoAtlas({ root, argv, write() {} });

    expect(result.ok).toBe(true);
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("keeps explicit init writes intact during the following check", async () => {
    const root = temporaryRoot();
    const initialized = await runMonoAtlas({ root, argv: ["init"], write() {} });
    expect(initialized.ok).toBe(true);
    prepareReactPlatformFixture(root);
    const before = snapshot(root);

    const result = await runMonoAtlas({ root, argv: ["check", "--format=json"], write() {} });

    expect(result.ok, JSON.stringify(result.errors)).toBe(true);
    expect(snapshot(root, true)).toEqual(before);
  }, 30000);

  it.each(commands)("returns one JSON document and a failing process status for unprepared %s", (command) => {
    const root = temporaryRoot();
    const before = snapshot(root);

    const result = spawnSync(process.execPath, [cliPath, command, "--format=json"], { cwd: root, encoding: "utf8" });

    expect(result.status).toBe(1);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toMatchObject({ command, diagnostics: [], errors: [{ stage: "configuration", hint: expect.stringContaining("matlas init") }] });
    expect(snapshot(root)).toEqual(before);
  });
});
