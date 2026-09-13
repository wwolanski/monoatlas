import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { loadConfig } from "../src/config/load-config.js";
import {
  CUSTOM_RULES_DIR,
  ensureCustomRulesScaffold,
  loadWorkspaceCustomization,
} from "../src/workspace/workspace.js";

describe("repository custom-rules scaffold", () => {
  it("creates documented defaults without overwriting repository files", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-scaffold-"));
    const first = ensureCustomRulesScaffold(root);
    expect(first.created.sort()).toEqual([
      "README.md",
      "config.yaml",
      "index.js",
      "knip.json",
      "tsconfig.json",
    ]);
    expect(first.directory).toBe(path.join(root, ".repoatlas"));
    expect(fs.readFileSync(path.join(first.directory, "README.md"), "utf8"))
      .toContain("npm link repoatlas --no-save");
    expect(fs.readFileSync(path.join(first.directory, "index.js"), "utf8"))
      .toContain('from "repoatlas/extension"');
    expect(fs.readFileSync(path.join(first.directory, "config.yaml"), "utf8"))
      .toMatch(/QUALITY-001[":]+[\s\S]*severity: warning[\s\S]*maxLines: 999[\s\S]*exceptions:/);
    expect(loadConfig(root).paths).toMatchObject({
      source: ".",
      features: null,
      packages: null,
      tests: null,
      tsconfig: ".repoatlas/tsconfig.json",
    });
    expect(loadConfig(root).tools.typecheck).toEqual({
      enabled: false,
      project: ".repoatlas/tsconfig.json",
    });
    expect(
      JSON.parse(
        fs.readFileSync(path.join(first.directory, "tsconfig.json"), "utf8"),
      ),
    ).toMatchObject({
      compilerOptions: { noEmit: true, skipLibCheck: true },
      include: ["../**/*.ts", "../**/*.tsx"],
      exclude: ["../node_modules/**", "../.repoatlas/**"],
    });
    const configPath = path.join(first.directory, "config.yaml");
    expect(
      JSON.parse(
        fs.readFileSync(path.join(first.directory, "knip.json"), "utf8"),
      ),
    ).toMatchObject({
      $schema: "https://unpkg.com/knip@6/schema.json",
      rules: {
        files: "warn",
        exports: "warn",
        types: "warn",
        enumMembers: "warn",
        duplicates: "warn",
        dependencies: "warn",
        devDependencies: "warn",
        cycles: "warn",
        unlisted: "error",
        unresolved: "error",
      },
    });
    const entry = path.join(root, CUSTOM_RULES_DIR, "index.js");
    fs.writeFileSync(entry, "export default { name: 'kept' };\n");
    fs.writeFileSync(configPath, "rules: {}\n");

    const second = ensureCustomRulesScaffold(root);
    expect(second.created).toEqual([]);
    expect(fs.readFileSync(entry, "utf8")).toContain("kept");

    const loaded = await loadWorkspaceCustomization(root);
    expect(loaded.extension.name).toBe("kept");
    expect(loaded.configPath).toBe(
      path.join(root, CUSTOM_RULES_DIR, "config.yaml"),
    );
    expect(loadConfig(root).rules).toEqual({});
  });

  it("detects existing optional directories and creates its own TypeScript project", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-layout-"));
    fs.mkdirSync(path.join(root, "src/features"), { recursive: true });
    fs.mkdirSync(path.join(root, "packages"));
    fs.mkdirSync(path.join(root, "tests"));

    const scaffold = ensureCustomRulesScaffold(root);
    const config = loadConfig(root);

    expect(config.paths).toMatchObject({
      source: "src",
      features: "src/features",
      packages: "packages",
      tests: "tests",
      tsconfig: ".repoatlas/tsconfig.json",
    });
    expect(scaffold.created).toContain("tsconfig.json");
    expect(fs.existsSync(path.join(root, ".repoatlas/tsconfig.json"))).toBe(true);
    expect(
      JSON.parse(fs.readFileSync(path.join(root, ".repoatlas/tsconfig.json"))),
    ).toMatchObject({
      include: [
        "../src/**/*.ts",
        "../src/**/*.tsx",
        "../src/features/**/*.ts",
        "../src/features/**/*.tsx",
        "../packages/**/*.ts",
        "../packages/**/*.tsx",
        "../tests/**/*.ts",
        "../tests/**/*.tsx",
      ],
    });
  });
});
