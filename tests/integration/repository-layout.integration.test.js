/*
 * @scenario-id monoatlas-repository-layout
 * @targets repository, package:analyzer
 * @scenario keeps registry contract tests complete under their package owner
 * @flow Run repository layout and architecture checks → inspect package and test boundaries → assert the accepted repository structure.
 * @expect The repository produces this verified result: keeps registry contract tests complete under their package owner
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { loadConfig } from "@monoatlas/analyzer/config";
import { createConfig, ESLint } from "@monoatlas/analyzer/eslint";

import extension from "../../.monoatlas/index.js";
import { getRegistryCoverage } from "../../scripts/check-registry-coverage.mjs";

const root = process.cwd();
const workspaces = ["packages/analyzer", "packages/cli", "apps/web"];

describe("repository structure", () => {
  it("keeps registry contract tests complete under their package owner", () => {
    const coverage = getRegistryCoverage(root);
    expect(coverage.total).toBeGreaterThan(0);
    expect(coverage.missing).toEqual([]);
    expect(coverage.orphan).toEqual([]);
    expect(coverage.percentage).toBe(100);
  });

  it("owns production and tests inside each workspace", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    expect(manifest.private).toBe(true);
    expect(manifest.main).toBeUndefined();
    expect(manifest.bin).toBeUndefined();
    for (const workspace of workspaces) {
      for (const directory of ["src", "tests"]) {
        expect(fs.statSync(path.join(root, workspace, directory)).isDirectory()).toBe(true);
      }
    }
    expect(fs.existsSync(path.join(root, "src"))).toBe(false);
    const rootTests = fs.readdirSync(path.join(root, "tests"), { recursive: true })
      .filter((file) => /\.(?:unit|integration|e2e)\.test\.[jt]sx?$/.test(file));
    expect(rootTests.length).toBeGreaterThan(0);
    expect(rootTests.every((file) => file.startsWith(`scripts${path.sep}`) || file.startsWith(`integration${path.sep}`))).toBe(true);
    expect(fs.readdirSync(path.join(root, "tests"), { withFileTypes: true })
      .some((entry) => entry.isFile() && /\.(?:test|spec)\.[jt]sx?$/.test(entry.name))).toBe(false);
  });

  it("enforces analyzer layer boundaries through package aliases", async () => {
    const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-layout-"));
    const validFile = "packages/analyzer/src/features/architecture/domain/valid.js";
    const boundaryFile = "packages/analyzer/src/features/architecture/domain/invalid.js";
    try {
      for (const [file, contents] of Object.entries({
        "packages/analyzer/package.json": JSON.stringify({ name: "@monoatlas/analyzer", type: "module", imports: { "#src/*": "./src/*" } }),
        "packages/analyzer/src/features/architecture/domain/model.js": "export const model = 42;",
        "packages/analyzer/src/features/architecture/infrastructure/adapters/out/internal.js": "export const internal = 42;",
        [validFile]: 'import "#src/features/architecture/domain/model.js";\nexport function load(require) { return require("#src/features/architecture/infrastructure/adapters/out/internal.js"); }',
        [boundaryFile]: 'import "#src/features/architecture/infrastructure/adapters/out/internal.js";',
      })) {
        const filename = path.join(fixtureRoot, file);
        fs.mkdirSync(path.dirname(filename), { recursive: true });
        fs.writeFileSync(filename, contents);
      }

      const eslint = new ESLint({ cwd: fixtureRoot, overrideConfigFile: true,
        overrideConfig: createConfig({ config: { ...loadConfig(root), root: fixtureRoot }, packageId: "analyzer", clientRuntime: false }),
      });
      const [valid, invalid] = await eslint.lintFiles([validFile, boundaryFile]);
      expect(valid.messages.filter(({ ruleId }) => ruleId === "local/boundary-002")).toEqual([]);
      expect(invalid.messages).toContainEqual(expect.objectContaining({
        ruleId: "local/boundary-002", message: expect.stringContaining("BOUNDARY-002:"),
      }));
    } finally {
      fs.rmSync(fixtureRoot, { recursive: true, force: true });
    }
  });

  it("enforces the repository JavaScript baseline through the analyzer profile", async () => {
    const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-lint-baseline-"));
    const filename = "packages/analyzer/src/features/architecture/domain/legacy.cjs";
    const repositoryFilename = "scripts/unused-argument.js";
    try {
      const absolute = path.join(fixtureRoot, filename);
      fs.mkdirSync(path.dirname(absolute), { recursive: true });
      fs.writeFileSync(absolute, "module.exports = function pick(value, value) { return value + 012; };\n");
      const repositoryAbsolute = path.join(fixtureRoot, repositoryFilename);
      fs.mkdirSync(path.dirname(repositoryAbsolute), { recursive: true });
      fs.writeFileSync(repositoryAbsolute, "export function read(_unused) { return 1; }\n");

      const eslint = new ESLint({ cwd: fixtureRoot, overrideConfigFile: true,
        overrideConfig: createConfig({ config: { ...loadConfig(root), root: fixtureRoot }, packageId: "analyzer", clientRuntime: false, extension }),
      });
      const results = await eslint.lintFiles([filename, repositoryFilename]);
      const result = results[0];
      expect(result.messages.map(({ ruleId }) => ruleId)).toEqual(expect.arrayContaining(["no-dupe-args", "no-octal"]));
      expect(results[1].messages.map(({ ruleId }) => ruleId)).toContain("no-unused-vars");
    } finally {
      fs.rmSync(fixtureRoot, { recursive: true, force: true });
    }
  });

  it("enforces the browser JSX baseline through the web application profile", async () => {
    const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-web-lint-baseline-"));
    const filename = "apps/web/src/app/views.jsx";
    try {
      const absolute = path.join(fixtureRoot, filename);
      fs.mkdirSync(path.dirname(absolute), { recursive: true });
      fs.writeFileSync(absolute, "export const Views = () => [<span />];\n");

      const eslint = new ESLint({ cwd: fixtureRoot, overrideConfigFile: true,
        overrideConfig: createConfig({ config: { ...loadConfig(root), root: fixtureRoot }, applicationId: "web", clientRuntime: true, extension }),
      });
      const [result] = await eslint.lintFiles([filename]);
      expect(result.messages.map(({ ruleId }) => ruleId)).toContain("react/jsx-key");
    } finally {
      fs.rmSync(fixtureRoot, { recursive: true, force: true });
    }
  });

  it("publishes explicit existing entrypoints without exposing tests", () => {
    const targets = (entry) => typeof entry === "string" ? [entry] : Object.values(entry).flatMap(targets);
    for (const workspace of workspaces.slice(0, 2)) {
      const manifest = JSON.parse(fs.readFileSync(path.join(root, workspace, "package.json"), "utf8"));
      const entries = [...Object.values(manifest.exports), ...Object.values(manifest.bin ?? {})]
        .flatMap(targets);
      expect(manifest.files).not.toContain("tests");
      expect(entries.length).toBeGreaterThan(0);
      for (const entry of entries) expect(fs.existsSync(path.join(root, workspace, entry)), entry).toBe(true);
    }
  });
});
