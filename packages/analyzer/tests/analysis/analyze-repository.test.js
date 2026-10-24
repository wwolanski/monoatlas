import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

import { analyzeRepository } from "@repoatlas/analyzer";
import { explicitFixtureConfig } from "../support/explicit-fixture-config.js";

const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-analysis-"));
  roots.push(root);
  return root;
}

function writeConfig(root, contents) {
  const directory = path.join(root, ".repoatlas");
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "config.yaml"), JSON.stringify(explicitFixtureConfig(parse(contents))));
}

function installTypeScriptCli(root) {
  const typescript = path.join(root, "node_modules/typescript");
  fs.mkdirSync(path.join(typescript, "bin"), { recursive: true });
  fs.mkdirSync(path.join(typescript, "lib"), { recursive: true });
  fs.writeFileSync(path.join(typescript, "package.json"), JSON.stringify({
    name: "typescript", version: "7.0.2", main: "./lib/version.cjs", bin: { tsc: "./bin/tsc" },
  }));
  fs.writeFileSync(path.join(typescript, "lib/version.cjs"), 'module.exports = { version: "7.0.2" };\n');
  fs.writeFileSync(path.join(typescript, "bin/tsc"), "process.exitCode = 0;\n");
  fs.writeFileSync(path.join(root, "tsconfig.json"), "{}\n");
}

function snapshot(root) {
  const entries = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const absolute = path.join(directory, entry.name);
      const relative = path.relative(root, absolute).split(path.sep).join("/");
      if (entry.isDirectory()) {
        entries.push([relative, "directory"]);
        visit(absolute);
      } else if (entry.isFile()) {
        entries.push([relative, "file", fs.readFileSync(absolute, "utf8")]);
      }
    }
  };
  visit(root);
  return entries;
}

describe("public analyzeRepository API", () => {
  it("returns a structured failure when repository configuration is missing", async () => {
    const root = createRoot();
    const before = snapshot(root);

    const result = await analyzeRepository({ root, command: "typecheck" });

    expect(result).toMatchObject({
      ok: false, root, command: "typecheck", diagnostics: [],
      errors: [expect.objectContaining({ stage: "configuration", field: ".repoatlas/config.yaml", message: expect.stringContaining("configuration is missing") })],
    });
    expect(snapshot(root)).toEqual(before);
  });

  it("accepts an explicit command without depending on CLI argv", async () => {
    const root = createRoot();
    const originalArgv = process.argv;
    process.argv = [process.execPath, "repoatlas", "check"];
    try {
      await expect(analyzeRepository({ root, command: "unknown" })).rejects.toThrow(
        "Unknown analysis command: unknown",
      );
    } finally {
      process.argv = originalArgv;
    }
  });

  it("returns structured configuration errors for invalid configuration", async () => {
    const root = createRoot();
    writeConfig(root, "tools:\n  output:\n    format: yaml\n");

    const result = await analyzeRepository({ root, command: "repo" });

    expect(result).toMatchObject({
      ok: false,
      command: "repo",
      errors: [
        {
          stage: "configuration",
          field: ".repoatlas/config.yaml",
          message: expect.stringContaining("tools.output.format"),
        },
      ],
      diagnostics: [],
    });
  });

  it("returns structured layout errors for missing required paths", async () => {
    const root = createRoot();
    writeConfig(root, `
paths:
  source: missing-source
  features: null
  packages: null
  tests: null
  tsconfig: null
tools:
  eslint: { enabled: false }
  typecheck: { enabled: false }
  knip: { enabled: false }
`);

    const result = await analyzeRepository({ root, command: "repo" });

    expect(result).toMatchObject({
      ok: false,
      errors: [
        {
          stage: "configuration",
          field: "paths.source",
          message: expect.stringContaining("existing directory"),
        },
      ],
    });
  });

  it("runs repository providers without creating workspace files", async () => {
    const root = createRoot();
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      name: "analysis-fixture",
      dependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
      scripts: { check: "repoatlas check", test: "vitest run" },
    }, null, 2) + "\n");
    for (const [name, version] of [["react", "19.3.1"], ["react-dom", "19.3.1"]]) {
      const packageDirectory = path.join(root, "node_modules", name);
      fs.mkdirSync(packageDirectory, { recursive: true });
      fs.writeFileSync(path.join(packageDirectory, "package.json"), JSON.stringify({ name, version, main: "index.js" }));
      fs.writeFileSync(path.join(packageDirectory, "index.js"), "module.exports = {};\n");
    }
    fs.writeFileSync(
      path.join(root, "src", "large.js"),
      "const first = 1;\nconst second = 2;\nconst third = 3;\n",
    );
    writeConfig(root, `
paths:
  source: src
  features: null
  packages: null
  tests: null
  tsconfig: null
tools:
  eslint: { enabled: false }
  typecheck: { enabled: false }
  knip: { enabled: false }
  output: { format: json }
rules:
  QUALITY-001:
    severity: error
    options: { maxLines: 2 }
`);
    const before = snapshot(root);
    const output = [];

    const result = await analyzeRepository({
      root,
      command: "repo",
      write: (message) => output.push(message),
      writeOutput: (message, stream) => output.push({ message, stream }),
    });

    expect(result).toMatchObject({
      command: "repo",
      ok: false,
      format: "json",
      diagnostics: [
        {
          ruleId: "QUALITY-001",
          severity: "error",
          location: { file: "src/large.js" },
        },
      ],
    });
    expect(result.errors).toEqual([]);
    expect(output.map((item) => typeof item === "string" ? item : item.message).join(" "))
      .toContain("Type locality: skipped");
    expect(snapshot(root)).toEqual(before);
  });

  it("returns runner failures as structured errors", async () => {
    const root = createRoot();
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    writeConfig(root, `
paths:
  source: src
  features: null
  packages: null
  tests: null
  tsconfig: null
tools:
  typecheck: { enabled: false }
  knip: { enabled: false }
`);

    const result = await analyzeRepository({
      root,
      command: "lint",
      eslintArgs: ["--config", "custom.config.js"],
    });

    expect(result).toMatchObject({
      ok: false,
      errors: [
        {
          stage: "lint",
          message: expect.stringContaining("owns the ESLint configuration"),
        },
      ],
    });
  });

  it.each([
    { eslintArgs: [], enabled: true, stages: ["eslint", "type-locality"], reported: true },
    { eslintArgs: ["--checks-only"], enabled: true, stages: ["type-locality"], reported: true },
    { eslintArgs: ["--eslint-only"], enabled: true, stages: ["eslint"], reported: false },
    { eslintArgs: [], enabled: false, stages: ["type-locality"], reported: true },
  ])("runs the requested lint stages: $stages, ESLint enabled=$enabled", async ({ eslintArgs, enabled, stages, reported }) => {
    const root = createRoot();
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    fs.writeFileSync(path.join(root, "src", "unused.types.ts"), "export interface Unused { id: string }\n");
    fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true },
      include: ["src/**/*.ts"],
    }));
    writeConfig(root, JSON.stringify({
      paths: { source: "src", features: null, packages: null, tests: null, tsconfig: "tsconfig.json" },
      typescript: { manifest: ["src/**/*.ts"] },
      tools: { eslint: { enabled }, typecheck: { enabled: false }, knip: { enabled: false } },
    }));

    const result = await analyzeRepository({ root, command: "lint", eslintArgs });

    expect(result.errors).toEqual([]);
    expect(result.lintResults.map(({ name }) => name)).toEqual(stages);
    expect(result.diagnostics.some(({ ruleId }) => ruleId === "TYPE-003")).toBe(reported);
  });

  it.each(["check", "typecheck"])("routes %s through only its selected TypeScript project", async (command) => {
    const root = createRoot();
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    installTypeScriptCli(root);
    writeConfig(root, JSON.stringify({
      paths: { source: "src", features: null, packages: null, tests: null, tsconfig: null },
      tools: {
        eslint: { enabled: false },
        typecheck: { enabled: true, projects: ["tsconfig.json"] },
        knip: { enabled: false },
      },
    }));

    const result = await analyzeRepository({ root, command });

    expect(result.execution.records).toContainEqual(expect.objectContaining({
      executor: { provider: "typescript", integration: "library", rule: "tsc" },
      status: "completed",
      scope: expect.objectContaining({ kind: "projects", paths: ["tsconfig.json"] }),
    }));
    if (command === "typecheck") {
      expect(result.lintResults).toEqual([]);
      expect(result.execution.records.map(({ executor }) => executor.rule)).not.toContain("file-lines");
    } else {
      expect(result.execution.records.map(({ executor }) => executor.rule)).toContain("file-lines");
    }
  });
});
