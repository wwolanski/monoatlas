/*
 * @scenario-id repoatlas-cli-repoatlas
 * @targets package:cli
 * @scenario documents the stable quality commands
 * @flow Invoke the RepoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: documents the stable quality commands
 */

import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { loadConfig, readRepositoryConfig } from "@repoatlas/analyzer/config";
import { afterEach, describe, expect, it } from "vitest";

import { runRepoAtlas } from "#cli/run-cli.js";

import { linkConsumerTypeScript } from "../../../../scripts/acceptance/fixtures/typescript.mjs";
import { prepareReactPlatformFixture } from "../support/react-platform-fixture.js";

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
  it.each([
    ["verify", ["repoatlas help verify typecheck", "repoatlas help verify dead-code", "repoatlas help verify report"]],
    ["explore", ["repoatlas help explore context", "repoatlas help explore options"]],
    ["policy", ["repoatlas help policy rules", "repoatlas help policy inspect-rule"]],
    ["setup", ["repoatlas help setup sync", ".repoatlas/config.yaml"]],
  ])("documents the stable commands under %s help", async (topic, entries) => {
    const output = [];
    await expect(
      runRepoAtlas({ argv: ["help", topic], write: (line) => output.push(line) }),
    ).resolves.toMatchObject({ ok: true, command: "help" });
    for (const entry of entries) expect(output.join("\n")).toContain(entry);
    expect(output.join("\n")).not.toMatch(/^\s*--dry-run(?:\s|$)/m);
  });

  it("inspects full rule metadata as versioned JSON or text on request", async () => {
    const jsonOutput = [];
    const jsonResult = await runRepoAtlas({
      argv: ["inspect-rule", "IMPORT-002", "--full"],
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
      argv: ["inspect-rule", "structure-001", "--format", "text", "--full"],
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
    ).rejects.toThrow(/^Unknown RepoAtlas rule ID "UNKNOWN-999"\. Run repoatlas rules --search <QUERY> to find matching IDs\. Use repoatlas inspect-rule --workspace <ID> for repository rules\.$/);
    await expect(runRepoAtlas({
      argv: ["inspect-rule", "--workspace", "UNKNOWN-999", "--provider-rule", "no-console"], write() {},
    })).rejects.toThrow(/Use repoatlas inspect-rule <ID>, --workspace <ID>, or --provider-rule <ID>/);
  });

  it("inspects installed provider rules through an explicit upstream path", async () => {
    const output = [];
    const result = await runRepoAtlas({
      argv: ["inspect-rule", "--provider-rule", "@typescript-eslint/unbound-method"],
      write: (line) => output.push(line),
    });
    expect(result).toMatchObject({ ok: true, command: "inspect-rule" });
    expect(JSON.parse(output.join(""))).toMatchObject({
      apiVersion: "repoatlas.provider-rule-inspection/v1",
      rule: { id: "@typescript-eslint/unbound-method", description: expect.any(String) },
      provider: { id: "typescript-eslint", version: expect.any(String) },
      publicRuleIds: [],
      configuration: { controlsSupported: false },
    });

    await expect(runRepoAtlas({
      argv: ["inspect-rule", "--provider-rule", "UNKNOWN-999"], write() {},
    })).rejects.toThrow(/Unknown ESLint provider rule/);
    await expect(runRepoAtlas({
      argv: ["inspect-rule", "ARCH-029"], write() {},
    })).rejects.toThrow(/Retired RepoAtlas rule ID/);
  });

  it("discovers and explicitly inspects repository-owned rule metadata", async () => {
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
      argv: ["rules", "--search", "custom-101", "--format", "json"],
      write: (line) => output.push(line),
    });

    const discovered = {
      id: "CUSTOM-101",
      summary: "Repository-owned policy.",
    };
    expect(JSON.parse(output.join("")).rules).toEqual([discovered]);
    await expect(runRepoAtlas({ root, argv: ["inspect-rule", discovered.id], write() {} }))
      .rejects.toThrow(/inspect-rule --workspace <ID>/);

    const json = [];
    const result = await runRepoAtlas({
      root,
      argv: ["inspect-rule", "--workspace", "custom-101", "--full"],
      write: (line) => json.push(line),
    });
    expect(JSON.parse(json[0])).toEqual(result.inspection);
    expect(result.inspection).toMatchObject({
      apiVersion: "repoatlas.rule-inspection/v3",
      rule: {
        ...discovered,
        reason: "This repository-owned policy records a local requirement.",
        fix: "Apply the correction described by the repository policy.",
      },
      configuration: {
        path: "rules.CUSTOM-101",
        architecture: { status: "unmapped", effects: [], reason: "This local policy has no declared architecture effects." },
      },
    });

    const text = [];
    await runRepoAtlas({ root, argv: ["inspect-rule", "--workspace=CUSTOM-101", "--format=text"], write: (line) => text.push(line) });
    expect(text[0]).toContain("Configuration path: rules.CUSTOM-101");
    expect(text[0]).toContain(result.inspection.rule.fix);
    await expect(runRepoAtlas({ root, argv: ["inspect-rule", "--workspace=IMPORT-002"], write() {} }))
      .resolves.toMatchObject({ inspection: { apiVersion: "repoatlas.rule-inspection/v4", architecture: { ruleId: "IMPORT-002" } } });
  });

  it("prints a compact first page of rule IDs and summaries by default", async () => {
    const output = [];
    await runRepoAtlas({
      argv: ["rules"],
      write: (line) => output.push(line),
    });

    const [heading, ...lines] = output[0].split("\n");
    expect(heading).toMatch(/^Showing rules 1–20 of \d+\.$/);
    expect(lines.slice(0, -2)).toHaveLength(20);
    expect(lines.slice(0, -2).every((line) => /^[A-Z0-9-]+ — \S/.test(line))).toBe(true);
    expect(lines.at(-2)).toContain("--offset 20");
    expect(lines.at(-1)).toContain("repoatlas inspect-rule <ID>");
    expect(lines.at(-1)).toContain("repoatlas inspect-rule --workspace <ID>");
  });

  it("filters discovery before paging and returns a versioned compact JSON payload", async () => {
    const discover = async (...options) => {
      const output = [];
      await runRepoAtlas({ argv: ["rules", "--format=json", ...options], write: (line) => output.push(line) });
      return JSON.parse(output[0]);
    };

    const first = await discover("--search=tYpE-00", "--limit", "2");
    expect(first).toMatchObject({
      apiVersion: "repoatlas.rule-discovery/v3",
      pagination: { total: expect.any(Number), offset: 0, limit: 2, nextOffset: 2 },
    });
    expect(first.rules.map(({ id }) => id)).toEqual(["TYPE-001", "TYPE-002"]);
    const rest = await discover("--search", "type-00", "--limit=50", "--offset=2");
    expect(rest.pagination).toEqual({ total: first.pagination.total, offset: 2, limit: 50, nextOffset: null });
    const all = [...first.rules, ...rest.rules];
    expect(all.map(({ id }) => id)).toEqual(all.map(({ id }) => id).sort());
    expect(new Set(all.map(({ id }) => id)).size).toBe(first.pagination.total);
    expect(all).toContainEqual({ id: "TYPE-006", summary: "A file inside a types/ tree must not be named types.ts." });
    expect(await discover("--search", "type-006 types.ts")).toMatchObject({
      rules: [{ id: "TYPE-006" }], pagination: { total: 1, nextOffset: null },
    });
    expect(await discover("--search", "no-such-rule-ever")).toMatchObject({
      rules: [], pagination: { total: 0, nextOffset: null },
    });
    expect(await discover("--search=type-006", "--offset=3")).toMatchObject({
      rules: [], pagination: { total: 1, offset: 3, nextOffset: null },
    });
    const jobs = await discover("--search", "scheduled jobs");
    expect(jobs.rules).toContainEqual({ id: "SCHEDULE-001", summary: "The declared schedule assembly file must exist." });
    expect(jobs.rules.every(({ id }) => id.startsWith("SCHEDULE-"))).toBe(true);
  });

  it.each([
    [["--limit=0"], /--limit must be an integer from 1 to 50/],
    [["--limit=51"], /--limit must be an integer from 1 to 50/],
    [["--offset=1.5"], /--offset must be a non-negative safe integer/],
    [["--offset=9007199254740992"], /--offset must be a non-negative safe integer/],
    [["--search", "  "], /--search requires a value/],
    [["--limit=1", "--limit=2"], /--limit may only be specified once/],
  ])("rejects invalid discovery options %j", async (args, error) => {
    await expect(runRepoAtlas({ argv: ["rules", ...args], write() {} })).rejects.toThrow(error);
  });

  it("keeps the discovery page bounded when full output is requested", async () => {
    const output = [];
    await runRepoAtlas({ argv: ["rules", "--full", "--limit=3", "--format=json"], write: (line) => output.push(line) });
    const discovery = JSON.parse(output[0]);
    expect(discovery.rules).toHaveLength(3);
    expect(discovery.pagination).toMatchObject({ offset: 0, limit: 3, nextOffset: 3 });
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

  it("proposes a complete canonical config for an unambiguous root React application without writing it", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-adoption-react-"));
    roots.push(root);
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      name: "root-react-app",
      dependencies: { react: "*", "react-dom": "*" },
    }));
    fs.mkdirSync(path.join(root, "src/features/orders"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/features/orders/index.ts"), "export {};\n");
    const before = snapshot(root);
    const output = [];

    const result = await runRepoAtlas({
      root,
      argv: ["init", "--proposal", "--format", "json", "--full"],
      write: (line) => output.push(line),
    });
    const proposal = JSON.parse(output.join(""));

    expect(result).toMatchObject({ ok: true, command: "init" });
    expect(proposal.configCandidate).toMatchObject({
      catalogVersion: 1,
      workspaces: { defaultclient: { root: ".", manifest: "package.json" } },
      applications: { defaultclient: {
        workspaceId: "defaultclient",
        profile: { id: "react-client", version: 1 },
        architecture: { version: 2, features: { orders: expect.any(Object) } },
      } },
      packages: {},
      unmanaged: {},
    });
    expect(proposal.configCandidate.applications.defaultclient).not.toHaveProperty("units");
    expect(proposal.configCandidate).not.toHaveProperty("configVersion");
    expect(proposal.candidateStatus).toBe("proposed");
    expect(snapshot(root)).toEqual(before);
  });

  it("leaves root-app proposals incomplete when another package or system scope needs ownership", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-adoption-ambiguous-"));
    roots.push(root);
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      name: "root-react-app",
      dependencies: { react: "*", "react-dom": "*" },
    }));
    fs.mkdirSync(path.join(root, "packages/legacy/src"), { recursive: true });
    fs.writeFileSync(path.join(root, "packages/legacy/package.json"), JSON.stringify({ name: "legacy-package" }));
    fs.mkdirSync(path.join(root, "server/src"), { recursive: true });
    const before = snapshot(root);
    const output = [];

    await runRepoAtlas({
      root,
      argv: ["init", "--proposal", "--format", "json"],
      write: (line) => output.push(line),
    });
    const proposal = JSON.parse(output.join(""));

    expect(proposal.configCandidate).toBeNull();
    expect(proposal.tasks.some(({ id, status }) => id.startsWith("assign:") && status === "required")).toBe(true);
    expect(snapshot(root)).toEqual(before);
  });

  it("keeps init on the canonical model and preserves existing configuration and manual files", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-init-model-"));
    roots.push(root);
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      private: true,
      dependencies: { react: "*", "react-dom": "*" },
    }));
    fs.mkdirSync(path.join(root, "src/features/orders"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/features/orders/index.ts"), "export {};\n");
    const initialized = await runRepoAtlas({ root, argv: ["init"], write() {} });
    expect(initialized.ok).toBe(true);

    const configPath = path.join(root, ".repoatlas/config.yaml");
    const initialConfig = fs.readFileSync(configPath, "utf8");
    const extension = 'export default { name: "manual-extension" };\n';
    const notes = "Keep this repository-specific note.\n";
    fs.writeFileSync(path.join(root, ".repoatlas/index.js"), extension);
    fs.writeFileSync(path.join(root, ".repoatlas/manual-notes.md"), notes);
    const model = loadConfig(root).model;
    expect(model.applications).toHaveLength(1);
    expect(model.applications[0]).toMatchObject({ root: ".", units: [{ id: "orders" }] });
    expect(fs.readFileSync(configPath, "utf8")).not.toMatch(/configVersion|architecture:\n[ ]{2}profile/);

    await runRepoAtlas({ root, argv: ["init"], write() {} });
    expect(fs.readFileSync(configPath, "utf8")).toBe(initialConfig);
    expect(fs.readFileSync(path.join(root, ".repoatlas/index.js"), "utf8")).toBe(extension);
    expect(fs.readFileSync(path.join(root, ".repoatlas/manual-notes.md"), "utf8")).toBe(notes);
  });

  it("does not activate Vitest when init adopts a React application without test intent", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-init-testless-react-"));
    roots.push(root);
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      private: true,
      dependencies: { react: "*", "react-dom": "*" },
    }));
    fs.mkdirSync(path.join(root, "src/features/orders"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/features/orders/index.js"), "export {};");

    const initialized = await runRepoAtlas({ root, argv: ["init"], write() {} });
    expect(initialized.ok).toBe(true);
    const config = loadConfig(root);
    expect(config.model.applications).toHaveLength(1);
    expect(config.model.applications[0].testing).toBeNull();
    expect(config.testingSystem).toMatchObject({ suites: [], gates: [] });
    expect(config.testingSystem.owners).toEqual([expect.objectContaining({ owner: "application:defaultclient",
      sourceRoots: ["src"], testRoot: "tests", management: "unmanaged", reason: expect.stringContaining("review this owner") })]);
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
    expect(loadConfig(root).tooling.paths.packages).toBe("packages");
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

    expect(loadConfig(root).tooling.testing.roots).toEqual([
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
    linkConsumerTypeScript(root);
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
    await runRepoAtlas({ root, argv: ["seed", "--feature", "orders"], write() {} });
    prepareReactPlatformFixture(root, "client/src");

    const result = await runRepoAtlas({
      root,
      argv: ["repo"],
      write() {},
      writeOutput() {},
    });

    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(loadConfig(root).workspaces.client).toMatchObject({ root: "client", manifest: "client/package.json" });
    expect(loadConfig(root).tooling.paths.source).toBe("client/src");
  });

  it("runs repository checks with typecheck disabled", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-js-repo-"));
    roots.push(root);
    await runRepoAtlas({ root, argv: ["seed", "--feature", "orders"], write() {} });
    prepareReactPlatformFixture(root, "client/src");
    const config = readRepositoryConfig(root).parsed;
    config.tooling.tools.typecheck.enabled = false;
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(config));
    const output = [];

    const result = await runRepoAtlas({
      root,
      argv: ["repo"],
      write: (line) => output.push(line),
      writeOutput: () => {},
    });

    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(loadConfig(root).tooling.typescript.projects).toEqual(["client/tsconfig.json"]);
    expect(loadConfig(root).tooling.tools.typecheck.enabled).toBe(false);
    expect(fs.existsSync(path.join(root, "client/tsconfig.json"))).toBe(true);
  });

  it("runs the configurable STRUCTURE-001 source-directory check", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-structure-"));
    roots.push(root);
    await runRepoAtlas({ root, argv: ["seed", "--feature", "orders"], write() {} });
    prepareReactPlatformFixture(root, "client/src");
    const configPath = path.join(root, ".repoatlas/config.yaml");
    const config = readRepositoryConfig(root).parsed;
    config.tooling.rules["STRUCTURE-001"] = { enabled: true, severity: null, options: { directory: "application/src" }, exceptions: [] };
    fs.writeFileSync(configPath, JSON.stringify(config));

    const result = await runRepoAtlas({
      root,
      argv: ["repo"],
      write() {},
      writeOutput() {},
    });

    expect(result.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      ruleId: "STRUCTURE-001",
      evidence: expect.objectContaining({ directory: "application/src" }),
    }));
  });

  it("rejects unknown commands instead of forwarding them to ESLint", async () => {
    await expect(
      runRepoAtlas({ argv: ["unknown-command"], write() {} }),
    ).rejects.toThrow("Unknown RepoAtlas command");
  });

  it("stops check with explicit layout errors before loading or running providers", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-layout-"));
    roots.push(root);
    await runRepoAtlas({ root, argv: ["seed", "--feature", "orders"], write() {} });
    const config = readRepositoryConfig(root).parsed;
    config.workspaces.client.manifest = "client/missing-package.json";
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(config));
    const output = [];

    const result = await runRepoAtlas({
      root,
      argv: ["check"],
      write: (line) => output.push(line),
    });

    expect(result.ok).toBe(false);
    expect(result.errors).toContainEqual(expect.objectContaining({
      stage: "configuration",
      field: "workspaces.client.manifest",
    }));
    expect(output.join("\n")).toContain("workspace manifest must be package.json directly inside its declared root");
    expect(output.join("\n")).not.toContain("=== eslint ===");
  });
});
