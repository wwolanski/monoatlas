import fs from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runRepoAtlas } from "@cli/run-cli.js";
import { loadConfig, materializeRepositoryConfig, readRepositoryConfig } from "@repoatlas/analyzer/config";
import { prepareReactPlatformFixture } from "./helpers/react-platform-fixture.js";

const roots = [];

function snapshot(root) {
  const entries = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      const relative = path.relative(root, absolute);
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
  return entries.sort(([left], [right]) => left.localeCompare(right));
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe("repoatlas CLI", () => {
  it("documents the stable quality commands", async () => {
    const output = [];
    await expect(
      runRepoAtlas({ argv: ["--help"], write: (line) => output.push(line) }),
    ).resolves.toMatchObject({ ok: true, command: "help" });
    expect(output.join("\n")).toContain("repoatlas typecheck");
    expect(output.join("\n")).toContain("repoatlas dead-code");
    expect(output.join("\n")).toContain("repoatlas rules");
    expect(output.join("\n")).toContain("repoatlas inspect-rule <ID>");
    expect(output.join("\n")).toContain("repoatlas sync");
    expect(output.join("\n")).toContain(".repoatlas/config.yaml");
    expect(output.join("\n")).not.toMatch(/^\s*--dry-run(?:\s|$)/m);
  });

  it("inspects a rule as versioned JSON by default and text on request", async () => {
    const jsonOutput = [];
    const jsonResult = await runRepoAtlas({
      argv: ["inspect-rule", "IMPORT-002"],
      write: (line) => jsonOutput.push(line),
    });
    const inspection = JSON.parse(jsonOutput.join(""));

    expect(jsonResult).toMatchObject({ ok: true, command: "inspect-rule" });
    expect(inspection).toMatchObject({
      apiVersion: "repoatlas.rule-inspection/v4",
      rule: { id: "IMPORT-002" },
      configuration: {
        path: "rules.IMPORT-002",
        architecture: { status: "unmapped", effects: [], reason: expect.stringContaining("projection") },
      },
    });
    expect(
      inspection.configuration.schema.oneOf[1].properties.options.properties.files,
    ).toMatchObject({ type: "array", "x-defaultFrom": "paths.source" });

    const textOutput = [];
    await runRepoAtlas({
      argv: ["inspect-rule", "structure-001", "--format", "text"],
      write: (line) => textOutput.push(line),
    });
    expect(textOutput.join("\n")).toContain(
      "directory (string; default from: paths.source)",
    );
    expect(textOutput.join("\n")).toContain("Architecture mapping: unmapped; effects: none —");
  });

  it("rejects missing and unknown inspect-rule identifiers", async () => {
    await expect(
      runRepoAtlas({ argv: ["inspect-rule"], write() {} }),
    ).rejects.toThrow(/inspect-rule <ID>/);
    await expect(
      runRepoAtlas({ argv: ["inspect-rule", "UNKNOWN-999"], write() {} }),
    ).rejects.toThrow(/Unknown RepoAtlas rule ID/);
  });

  it("discovers repository-owned rule metadata", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-inspect-custom-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, ".repoatlas"), { recursive: true });
    const extensionUrl = pathToFileURL(createRequire(import.meta.url).resolve("@repoatlas/analyzer/extension")).href;
    fs.writeFileSync(
      path.join(root, ".repoatlas/index.js"),
      `import { defineMessage, defineRepoExtension } from ${JSON.stringify(extensionUrl)};\n` +
        "export default defineRepoExtension({\n" +
        "  registry: { custom: { localRule: defineMessage({\n" +
        "    code: 'CUSTOM-101', summary: 'Repository-owned policy.',\n" +
        "    reason: 'This repository-owned policy records a local requirement.',\n" +
        "    fix: 'Apply the correction described by the repository policy.',\n" +
        "    configuration: { architecture: { status: 'unmapped', effects: [], reason: 'This local policy has no declared architecture effects.' }, inputs: [{ path: 'repository source', role: 'checker-facts', description: 'The local executor evaluates the repository source against its requirement.' }] },\n" +
        "    executors: [{ provider: 'custom', integration: 'native', rule: 'local-rule' }]\n" +
        "  }) } }\n" +
        "});\n",
    );

    const output = [];
    await runRepoAtlas({
      root,
      argv: ["rules"],
      write: (line) => output.push(line),
    });

    expect(JSON.parse(output.join("")).rules).toContainEqual(expect.objectContaining({
      id: "CUSTOM-101",
      summary: "Repository-owned policy.",
    }));
  });

  it("prints registry requirement metadata with a versioned discovery contract", async () => {
    const compactOutput = [];
    await runRepoAtlas({
      argv: ["rules"],
      write: (line) => compactOutput.push(line),
    });

    const compactRegistry = JSON.parse(compactOutput.join(""));
    expect(compactRegistry.apiVersion).toBe("repoatlas.rule-discovery/v2");
    expect(compactRegistry.rules.find(({ id }) => id === "TYPE-006")).toMatchObject({
      id: "TYPE-006",
      summary: "A file inside a types/ tree must not be named types.ts.",
    });
    expect(
      compactRegistry.rules.every(
        (rule) => rule.kind && rule.family && rule.subject && rule.reason && rule.fix && rule.parametersSchema,
      ),
    ).toBe(true);
  });

  it("directs removed full rule output to inspect-rule", async () => {
    await expect(
      runRepoAtlas({ argv: ["rules", "--full"], write() {} }),
    ).rejects.toThrow(/inspect-rule <ID>/);
  });

  it("initializes .repoatlas without overwriting files", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-"));
    roots.push(root);
    await runRepoAtlas({ root, argv: ["init"], write() {} });
    const configPath = path.join(root, ".repoatlas/config.yaml");
    fs.writeFileSync(configPath, "rules: {}\n");
    await runRepoAtlas({ root, argv: ["init"], write() {} });
    expect(fs.readFileSync(configPath, "utf8")).toBe("rules: {}\n");
  });

  it("proposes workspace adoption in JSON and text without requiring config or writing files", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-adoption-"));
    roots.push(root);
    const manifest = '{\n  "name": "existing-root",\n  "workspaces": ["apps/*"]\n}\n';
    fs.writeFileSync(path.join(root, "package.json"), manifest);
    fs.mkdirSync(path.join(root, "apps/server/src"), { recursive: true });
    fs.writeFileSync(path.join(root, "apps/server/package.json"), JSON.stringify({ name: "existing-server" }));
    const before = snapshot(root);

    const jsonOutput = [];
    const jsonResult = await runRepoAtlas({
      root,
      argv: ["init", "--proposal", "--format", "json"],
      write: (line) => jsonOutput.push(line),
    });
    const proposal = JSON.parse(jsonOutput.join(""));
    expect(jsonResult).toMatchObject({ ok: true, command: "init" });
    expect(proposal).toMatchObject({
      apiVersion: "repoatlas.workspace-adoption-proposal/v1",
      command: "init",
      ok: true,
      configCandidate: null,
      suggestedWorkspaces: { "apps/server": { assignment: null } },
    });
    expect(snapshot(root)).toEqual(before);

    const textOutput = [];
    await runRepoAtlas({ root, argv: ["init", "--proposal", "--format", "text"], write: (line) => textOutput.push(line) });
    expect(textOutput.join("\n")).toContain("RepoAtlas workspace adoption proposal");
    expect(textOutput.join("\n")).toContain("configuration candidate remains incomplete");
    expect(snapshot(root)).toEqual(before);
  });

  it("reports v1 config without writes and lets explicit init recreate config while preserving manual files", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-v1-reinit-"));
    roots.push(root);
    await runRepoAtlas({ root, argv: ["init"], write() {} });

    const configPath = path.join(root, ".repoatlas/config.yaml");
    const backupPath = path.join(root, ".repoatlas/config.yaml.v1-backup");
    const legacyConfig = "architecture:\n  profile: feature-layered\n  version: 1\n  apiStyle: read-write\n";
    fs.writeFileSync(configPath, legacyConfig);
    const extension = 'export default { name: "manual-extension" };\n';
    const notes = "Keep this repository-specific note.\n";
    const source = "export const orderId = \"order-1\";\n";
    fs.writeFileSync(path.join(root, ".repoatlas/index.js"), extension);
    fs.writeFileSync(path.join(root, ".repoatlas/manual-notes.md"), notes);
    fs.mkdirSync(path.join(root, "src/features/orders/domain"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/features/orders/domain/order.ts"), source);

    const beforeCheck = snapshot(root);
    const failed = await runRepoAtlas({ root, argv: ["check"], write() {} });
    expect(failed).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([expect.objectContaining({ stage: "configuration", field: "configVersion", code: "missing-declaration" })]),
    });
    expect(snapshot(root)).toEqual(beforeCheck);

    fs.renameSync(configPath, backupPath);
    await runRepoAtlas({ root, argv: ["init"], write() {} });

    expect(loadConfig(root).architecture).toBeNull();
    expect(fs.readFileSync(configPath, "utf8")).not.toMatch(/version:\s*1|apiStyle|uiStyle|httpClient/);
    expect(fs.readFileSync(backupPath, "utf8")).toBe(legacyConfig);
    expect(fs.readFileSync(path.join(root, ".repoatlas/index.js"), "utf8")).toBe(extension);
    expect(fs.readFileSync(path.join(root, ".repoatlas/manual-notes.md"), "utf8")).toBe(notes);
    expect(fs.readFileSync(path.join(root, "src/features/orders/domain/order.ts"), "utf8")).toBe(source);
  });

  it("previews sync as JSON from a nested directory and then applies the same changes", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-sync-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, ".git"));
    fs.mkdirSync(path.join(root, "client/src"), { recursive: true });
    await runRepoAtlas({ root, argv: ["init"], write() {} });
    const configPath = path.join(root, ".repoatlas/config.yaml");
    const original = fs.readFileSync(configPath, "utf8");
    fs.mkdirSync(path.join(root, "packages/new"), { recursive: true });
    fs.writeFileSync(path.join(root, "packages/new/tsconfig.json"), "{}");
    const output = [];
    const preview = await runRepoAtlas({
      root: path.join(root, "client"), argv: ["sync", "--dry-run", "--format=json"],
      write: (line) => output.push(line),
    });
    expect(preview).toMatchObject({ ok: true, command: "sync" });
    expect(JSON.parse(output.join(""))).toMatchObject({ command: "sync", root, dryRun: true });
    expect(fs.readFileSync(configPath, "utf8")).toBe(original);
    const applied = await runRepoAtlas({ root, argv: ["sync"], write() {} });
    expect(applied.sync.changes).toEqual(preview.sync.changes);
    expect(loadConfig(root).paths.packages).toBe("packages");
    const repeated = [];
    await runRepoAtlas({ root, argv: ["sync"], write: (line) => repeated.push(line) });
    expect(repeated.join("\n")).toContain("up to date");
  });

  it("rejects unknown sync options without initializing the repository", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-sync-invalid-"));
    roots.push(root);
    await expect(runRepoAtlas({ root, argv: ["sync", "--force"], write() {} }))
      .rejects.toThrow(/Unknown repoatlas sync option/);
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("adds a missing frontend check script and preserves existing scripts", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-script-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, "client/src"), { recursive: true });
    const manifestPath = path.join(root, "client/package.json");
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        name: "frontend",
        private: true,
        scripts: { typecheck: "tsc --noEmit", build: "vite build" },
      }),
    );
    fs.writeFileSync(path.join(root, "client/tsconfig.json"), "{}\n");

    await runRepoAtlas({ root, argv: ["init"], write() {} });

    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    expect(manifest.scripts).toEqual({
      typecheck: "tsc --noEmit",
      build: "vite build",
      check: "repoatlas check",
    });
    expect(fs.existsSync(path.join(root, ".repoatlas/tsconfig.json"))).toBe(false);
    expect(
      fs.existsSync(path.join(root, ".repoatlas/tsconfig.eslint.json")),
    ).toBe(true);
  });

  it("can leave package scripts untouched during init", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-no-script-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, "src"));
    const manifestPath = path.join(root, "package.json");
    fs.writeFileSync(manifestPath, JSON.stringify({ name: "frontend" }));

    await runRepoAtlas({
      root,
      argv: ["init", "--no-install-scripts"],
      write() {},
    });

    expect(JSON.parse(fs.readFileSync(manifestPath, "utf8"))).toEqual({
      name: "frontend",
    });
  });

  it("initializes detected mirrored and external test roots end to end", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-tests-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, "src/features/canvas"), { recursive: true });
    fs.mkdirSync(path.join(root, "tests/unit/canvas"), { recursive: true });
    fs.mkdirSync(path.join(root, "e2e/specs"), { recursive: true });

    await runRepoAtlas({ root, argv: ["init"], write() {} });

    expect(loadConfig(root).testing.roots).toEqual([
      { path: "tests", ownership: "mirrored" },
      { path: "tests/unit", ownership: "mirrored" },
      { path: "e2e", ownership: "external" },
    ]);
  });

  it("initializes at the Git root when invoked from a nested directory", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-root-"));
    roots.push(root);
    const nested = path.join(root, "client");
    fs.mkdirSync(path.join(root, ".git"));
    fs.mkdirSync(nested);

    await runRepoAtlas({ root: nested, argv: ["init"], write() {} });

    expect(fs.existsSync(path.join(root, ".repoatlas/config.yaml"))).toBe(true);
    expect(fs.existsSync(path.join(nested, ".repoatlas"))).toBe(false);
  });

  it("explains how to fix a custom extension import that is unavailable from the root", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-link-"));
    roots.push(root);
    await runRepoAtlas({ root, argv: ["init"], write() {} });
    fs.writeFileSync(
      path.join(root, ".repoatlas/index.js"),
      'import { defineRepoExtension } from "@repoatlas/analyzer/extension";\n\n' +
        "export default defineRepoExtension({ name: 'custom' });\n",
    );
    const output = [];

    const result = await runRepoAtlas({
      root,
      argv: ["check"],
      write: (line) => output.push(line),
    });

    expect(result.ok).toBe(false);
    expect(result.errors[0]).toMatchObject({
      stage: "configuration",
      field: ".repoatlas/index.js",
    });
    expect(output.join("\n")).toContain(
      "npm install --save-dev @repoatlas/analyzer",
    );
    expect(output.join("\n")).toContain(root);
  });

  it("can run the generated extension from a monorepo root with a React client", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-monorepo-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, "client/src"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "client/package.json"),
      JSON.stringify({ name: "client", private: true }),
    );
    await runRepoAtlas({ root, argv: ["init"], write() {} });
    prepareReactPlatformFixture(root, "client/src");

    const result = await runRepoAtlas({
      root,
      argv: ["repo"],
      write() {},
      writeOutput() {},
    });

    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(loadConfig(root).tools.knip.directory).toBe("client");
  });

  it("runs repository checks with typecheck disabled", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-js-repo-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, "src"));
    await runRepoAtlas({ root, argv: ["init"], write() {} });
    prepareReactPlatformFixture(root);
    fs.writeFileSync(
      path.join(root, ".repoatlas/index.js"),
      "export default { name: 'js-repository' };\n",
    );
    const output = [];

    const result = await runRepoAtlas({
      root,
      argv: ["repo"],
      write: (line) => output.push(line),
      writeOutput: () => {},
    });

    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(loadConfig(root).paths.tsconfig).toBe(".repoatlas/tsconfig.json");
    expect(loadConfig(root).tools.typecheck.enabled).toBe(false);
    expect(fs.existsSync(path.join(root, ".repoatlas/tsconfig.json"))).toBe(true);
  });

  it("runs the configurable STRUCTURE-001 source-directory check", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-structure-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, "src"));
    await runRepoAtlas({ root, argv: ["init"], write() {} });
    prepareReactPlatformFixture(root);
    const configPath = path.join(root, ".repoatlas/config.yaml");
    const config = readRepositoryConfig(root).parsed;
    config.rules["STRUCTURE-001"] = { enabled: true, severity: null, options: { directory: "application/src" }, exceptions: [] };
    fs.writeFileSync(configPath, JSON.stringify(config));

    const result = await runRepoAtlas({
      root,
      argv: ["repo"],
      write() {},
      writeOutput() {},
    });

    expect(result.ok).toBe(false);
    expect(result.diagnostics).toMatchObject([
      {
        ruleId: "STRUCTURE-001",
        evidence: { directory: "application/src" },
      },
    ]);
  });

  it("rejects unknown commands instead of forwarding them to ESLint", async () => {
    await expect(
      runRepoAtlas({ argv: ["unknown-command"], write() {} }),
    ).rejects.toThrow("Unknown RepoAtlas command");
  });

  it("stops check with explicit layout errors before loading or running providers", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-layout-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, ".repoatlas"), { recursive: true });
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(materializeRepositoryConfig({
      paths: { source: "client/src", features: "client/src/features", packages: "packages", tests: "tests", tsconfig: "client/tsconfig.json" },
      tools: { eslint: { enabled: true }, typecheck: { enabled: true, projects: ["client/tsconfig.json"] }, knip: { enabled: false } },
    })));
    const output = [];

    const result = await runRepoAtlas({
      root,
      argv: ["check"],
      write: (line) => output.push(line),
    });

    expect(result.ok).toBe(false);
    expect(result.errors.every(({ stage }) => stage === "configuration")).toBe(true);
    expect(result.errors.map(({ field }) => field)).toEqual([
      "paths.source",
      "paths.features",
      "paths.packages",
      "paths.tests",
      "paths.tsconfig",
      "typescript.lintProject",
      "tools.typecheck.projects[0]",
    ]);
    expect(output.join("\n")).toContain("RepoAtlas configuration is invalid");
    expect(output.join("\n")).toContain("Hint:");
    expect(output.join("\n")).toContain("dedicated test directory");
    expect(output.join("\n")).not.toContain("=== eslint ===");
  });
});
