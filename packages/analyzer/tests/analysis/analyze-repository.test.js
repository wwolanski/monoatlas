import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { analyzeRepository } from "@repoatlas/analyzer";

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
  fs.writeFileSync(path.join(directory, "config.yaml"), contents);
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
  it("retains library defaults without requiring or creating configuration", async () => {
    const root = createRoot();
    const before = snapshot(root);

    const result = await analyzeRepository({ root, command: "typecheck" });

    expect(result).toMatchObject({ ok: true, root, command: "typecheck", errors: [], diagnostics: [] });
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
      scripts: { check: "repoatlas check", test: "vitest run" },
    }, null, 2) + "\n");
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
});
