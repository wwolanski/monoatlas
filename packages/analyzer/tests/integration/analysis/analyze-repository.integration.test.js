/*
 * @scenario-id repoatlas-analyzer-analysis-analyze-repository
 * @targets package:analyzer
 * @scenario returns a structured failure when repository configuration is missing
 * @flow Read a configured repository → run analyzer stages → inspect diagnostics and execution evidence.
 * @expect The analyzer reports the verified result: returns a structured failure when repository configuration is missing
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

import { analyzeRepository } from "@repoatlas/analyzer";

import { linkConsumerTypeScript } from "../../../../../scripts/acceptance/fixtures/typescript.mjs";
import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";

const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-analysis-"));
  roots.push(root);
  fs.writeFileSync(path.join(root, ".gitignore"), "!**/application/ports/out/\n!**/infrastructure/adapters/out/\n");
  return root;
}

function writeConfig(root, contents) {
  const directory = path.join(root, ".repoatlas");
  fs.mkdirSync(directory, { recursive: true });
  const input = parse(contents);
  fs.writeFileSync(path.join(directory, "config.yaml"), JSON.stringify(explicitFixtureConfig({
    ...input, root: input.applicationRoot === undefined,
  })));
  const manifestPath = path.join(root, "package.json");
  const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : {
    name: "analysis-fixture", private: true, type: "module",
  };
  manifest.workspaces = [...new Set([...(manifest.workspaces ?? []), "."] )];
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

function createArchitectureFolders(root) {
  for (const directory of ["src/app", "src/features/orders", "src/shared/ui/styles", "src/shared/ui/components"]) {
    fs.mkdirSync(path.join(root, directory), { recursive: true });
  }
  fs.writeFileSync(path.join(root, "src/app/main.ts"), 'import "../features/orders/index.js";\nimport "../shared/ui/styles/globals.css";\n');
  fs.writeFileSync(path.join(root, "src/features/orders/index.ts"), "export {};\n");
  fs.writeFileSync(path.join(root, "src/shared/ui/styles/globals.css"), "/* Global styles. */\n");
  fs.writeFileSync(path.join(root, "src/shared/ui/components/.keep"), "");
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
    linkConsumerTypeScript(root);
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

  it("retains reviewed dynamic loads as unknown coverage while unreviewed loads fail the check", async () => {
    const root = createRoot();
    linkConsumerTypeScript(root);
    const config = explicitFixtureConfig({
      applications: {},
      typescript: { projects: [], lintProject: null },
      tools: { eslint: { enabled: false }, typecheck: { enabled: false, projects: [] }, knip: { enabled: false } },
    });
    const reviewed = { path: "loader.js", line: 1, column: 36, code: "import(specifier)", reason: "The loader receives a runtime extension URL." };
    config.tooling.reviewedDynamicLoads = [reviewed];
    fs.mkdirSync(path.join(root, ".repoatlas"));
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(config));
    const loader = path.join(root, reviewed.path);
    fs.writeFileSync(loader, "export const load = (specifier) => import(specifier);\n");

    const accepted = await analyzeRepository({ root, command: "check" });
    const reviewedFact = expect.objectContaining({ path: reviewed.path, status: "unknown", dynamicLoadReview: { reason: reviewed.reason } });
    expect(accepted).toMatchObject({ ok: true, status: "partial", errors: [], diagnostics: [], unknown: [reviewedFact] });
    expect(accepted.graph.unknown).toEqual([reviewedFact]);

    fs.appendFileSync(loader, "const secondLoad = import(specifier);\n");
    const rejected = await analyzeRepository({ root, command: "check" });
    expect(rejected).toMatchObject({ ok: false, status: "unknown", errors: [], diagnostics: [], unknown: [reviewedFact, expect.objectContaining({ code: "import(specifier)", line: 2 })] });
    expect(rejected.unknown[1]).not.toHaveProperty("dynamicLoadReview");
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
          field: "tooling.tools.output.format",
          message: expect.stringContaining("Choose text or json"),
        },
      ],
      diagnostics: [],
    });
  });

  it("returns structured workspace errors when the declared application manifest is missing", async () => {
    const root = createRoot();
    writeConfig(root, JSON.stringify({ applicationRoot: "missing-source", tools: {
      eslint: { enabled: false }, typecheck: { enabled: false }, knip: { enabled: false },
    } }));

    const result = await analyzeRepository({ root, command: "repo" });

    expect(result).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([expect.objectContaining({
        stage: "workspace-discovery", field: "missing-source/package.json", code: "manifest-error",
      })]),
    });
  });

  it("runs repository providers without creating workspace files", async () => {
    const root = createRoot();
    createArchitectureFolders(root);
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
      path.join(root, "src/shared/ui/components", "large.js"),
      "const first = 1;\nconst second = 2;\nconst third = 3;\n",
    );
    fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true },
      include: ["src/**/*.ts"],
    }));
    writeConfig(root, `
paths:
  source: src
  features: null
  packages: null
  tests: null
  tsconfig: tsconfig.json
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
          location: { file: "src/shared/ui/components/large.js" },
        },
      ],
    });
    expect(result.errors).toEqual([]);
    expect(result.execution.records).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "QUALITY-001", status: "completed", owner: expect.objectContaining({ kind: "application" }) }),
    ]));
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
          stage: "eslint",
          message: expect.stringContaining("does not support forwarded ESLint arguments"),
        },
      ],
    });
  });

  it.each([
    { eslintArgs: [], enabled: true, eslintSelected: true, typeLocalitySelected: true },
    { eslintArgs: ["--checks-only"], enabled: true, eslintSelected: false, typeLocalitySelected: true },
    { eslintArgs: ["--eslint-only"], enabled: true, eslintSelected: true, typeLocalitySelected: false },
    { eslintArgs: [], enabled: false, eslintSelected: true, typeLocalitySelected: true },
  ])("selects ESLint and type-locality independently, enabled=$enabled, ESLint selected=$eslintSelected", async ({ eslintArgs, enabled, eslintSelected, typeLocalitySelected }) => {
    const root = createRoot();
    createArchitectureFolders(root);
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
    const eslintRecord = result.execution.records.find(({ executor }) => executor.rule === "eslint");
    expect(eslintRecord?.status).toBe(!eslintSelected ? "not-selected" : enabled ? "completed" : "disabled");
    const typeLocalityRecords = result.execution.records.filter(({ ruleId }) =>
      ["TYPE-001", "TYPE-003", "TYPE-004"].includes(ruleId));
    expect(typeLocalityRecords.map(({ ruleId, status, owner }) => ({ ruleId, status, owner: owner?.kind })))
      .toEqual(typeLocalitySelected ? ["TYPE-001", "TYPE-003", "TYPE-004"].map((ruleId) => ({
        ruleId, status: "completed", owner: "application",
      })) : []);
  });

  it.each([
    { command: "check", lintResults: [], expectedLintRules: ["file-lines"] },
    { command: "typecheck", lintResults: [], expectedLintRules: [] },
  ])("routes $command through only its selected TypeScript project", async ({ command, lintResults, expectedLintRules }) => {
    const root = createRoot();
    createArchitectureFolders(root);
    fs.symlinkSync(path.resolve("node_modules"), path.join(root, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { noEmit: true }, include: ["src/**/*.ts"] }));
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
      executor: expect.objectContaining({ provider: "typescript", integration: "cli", rule: "tsc" }),
      status: "completed",
      scope: expect.objectContaining({ kind: "projects", projects: ["tsconfig.json"] }),
    }));
    expect(result.lintResults.map(({ ruleId }) => ruleId)).toEqual(lintResults);
    expect(result.execution.records.map(({ executor }) => executor.rule).filter((rule) => rule === "file-lines"))
      .toEqual(expectedLintRules);
  });
});
