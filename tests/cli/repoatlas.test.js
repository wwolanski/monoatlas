import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runRepoAtlas } from "@/cli/repoatlas.mjs";
import { loadConfig } from "@/config/load-config.js";
import { lintMessageRegistry } from "@/registry/index.js";

const roots = [];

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
    expect(output.join("\n")).toContain("repoatlas rules [--full]");
    expect(output.join("\n")).toContain("repoatlas inspect-rule <ID>");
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
      apiVersion: "repoatlas.rule-inspection/v1",
      rule: { id: "IMPORT-002" },
      configuration: { path: "rules.IMPORT-002" },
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
    const extensionUrl = new URL("../../src/extension/index.js", import.meta.url).href;
    fs.writeFileSync(
      path.join(root, ".repoatlas/index.js"),
      `import { defineMessage, defineRepoExtension } from ${JSON.stringify(extensionUrl)};\n` +
        "export default defineRepoExtension({\n" +
        "  registry: { custom: { localRule: defineMessage({\n" +
        "    code: 'CUSTOM-101', summary: 'Repository-owned policy.',\n" +
        "    executors: [{ provider: 'custom', integration: 'native', rule: 'local-rule' }]\n" +
        "  }) } }\n" +
        "});\n",
    );

    const output = [];
    await runRepoAtlas({
      root,
      argv: ["inspect-rule", "CUSTOM-101"],
      write: (line) => output.push(line),
    });

    expect(JSON.parse(output.join("")).rule).toMatchObject({
      id: "CUSTOM-101",
      category: "custom",
      name: "localRule",
    });
  });

  it("prints compact rule metadata by default and full metadata with --full", async () => {
    const compactOutput = [];
    await runRepoAtlas({
      argv: ["rules"],
      write: (line) => compactOutput.push(line),
    });

    const compactRegistry = JSON.parse(compactOutput.join(""));
    expect(compactRegistry.apiVersion).toBe("repoatlas.rule-discovery/v1");
    expect(
      compactRegistry.rules.find(({ id }) => id === "TYPE-006"),
    ).toEqual({
      id: "TYPE-006",
      name: "genericTypesFileName",
      category: "types",
      summary: "A file inside a types/ tree must not be named types.ts.",
    });
    expect(compactRegistry.rules.every((rule) => Object.hasOwn(rule, "summary"))).toBe(
      true,
    );

    const fullOutput = [];
    await runRepoAtlas({
      argv: ["rules", "--full"],
      write: (line) => fullOutput.push(line),
    });

    const fullRegistry = JSON.parse(fullOutput.join(""));
    expect(fullRegistry.apiVersion).toBe("repoatlas.rule-discovery/v1");
    expect(
      fullRegistry.rules.find(({ id }) => id === "TYPE-006")?.definition,
    ).toEqual(lintMessageRegistry.types.genericTypesFileName);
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
      'import { defineRepoExtension } from "repoatlas/extension";\n\n' +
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
      "npm link repoatlas --no-save",
    );
    expect(output.join("\n")).toContain(root);
  });

  it("can run the generated dependency-free extension from a monorepo root", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-monorepo-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, "client/src"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "client/package.json"),
      JSON.stringify({ name: "client", private: true }),
    );
    await runRepoAtlas({ root, argv: ["init"], write() {} });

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
    fs.appendFileSync(
      path.join(root, ".repoatlas/config.yaml"),
      "  STRUCTURE-001:\n    options:\n      directory: application/src\n",
    );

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
    fs.writeFileSync(
      path.join(root, ".repoatlas/config.yaml"),
      `paths:
  source: client/src
  features: client/src/features
  packages: packages
  tests: tests
  tsconfig: client/tsconfig.json
tools:
  eslint:
    enabled: true
  typecheck:
    enabled: true
    project: client/tsconfig.json
  knip:
    enabled: false
`,
    );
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
      "tools.typecheck.project",
    ]);
    expect(output.join("\n")).toContain("RepoAtlas configuration is invalid");
    expect(output.join("\n")).toContain("Hint:");
    expect(output.join("\n")).toContain("dedicated test directory");
    expect(output.join("\n")).not.toContain("=== eslint ===");
  });
});
