/*
 * @scenario-id monoatlas-analyzer-config-load-config
 * @targets package:analyzer
 * @scenario normalizes package policies for nested workspaces and validates their scope
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: normalizes package policies for nested workspaces and validates their scope
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";

import { readConfigurationFiles, patchConfigurationFiles } from "#src/features/configuration/composition/operations/node.js";
import { loadConfig } from "#src/features/configuration/composition/operations/node.js";
import { authorRepositoryConfiguration, repositoryConfigurationCatalog } from "@monoatlas/analyzer/architecture";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function writeConfig(contents: unknown) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-config-"));
  temporaryRoots.push(root);
  const directory = path.join(root, ".monoatlas");
  fs.mkdirSync(directory, { recursive: true });
  const parsed: unknown = typeof contents === "string" ? parse(contents) : contents;
  if (!parsed || typeof parsed !== "object") throw new Error("Expected fixture configuration.");
  fs.writeFileSync(path.join(directory, "config.yaml"), JSON.stringify(explicitFixtureConfig(parsed)));
  return root;
}

function configuredTools(root: string) {
  return loadConfig(root).tooling.tools as ReturnType<typeof loadConfig>["tooling"]["tools"] & {
    eslint: { maxOldSpaceSizeMb: number | null };
    typecheck: { enabled: boolean; projects: string[] };
    knip: { project: string | null; directory: string | null };
  };
}

function packageFixture() {
  const config = explicitFixtureConfig({ paths: { packages: "packages" } });
  config.workspaces.phaser = { root: "packages/adapters/phaser", manifest: "packages/adapters/phaser/package.json" };
  config.packages.phaser = {
    workspaceId: "phaser", name: "@fixture/phaser", capabilities: ["node"],
    policy: {
      enabled: true, sourceLint: true, layout: "layered", layers: { ...(repositoryConfigurationCatalog.packageLayers as Record<"domain" | "application" | "infrastructure" | "composition" | "ui", string>), domain: "src/core", infrastructure: "src/browser" },
      sourceEntrypoints: ["src/index.ts"], allowedDependencies: ["@kukla2d/contracts"], enforcePublicImports: true,
    },
  };
  return config;
}

describe("physical repository configuration files", () => {
  it("retains the canonical owner architecture version in the resolved runtime configuration", () => {
    const root = writeConfig(authorRepositoryConfiguration(packageFixture()));
    expect(loadConfig(root).ownerConfigurationVersion).toBe(3);
  });

  it("loads canonical owner choices and patches their authored paths through included YAML", () => {
    const authored = authorRepositoryConfiguration(packageFixture());
    const { packages, ...rootContract } = authored;
    const sources: Record<string, string> = {
      ".monoatlas/config.yaml": `# canonical choices stay at the repository boundary\n${stringify(rootContract)}packages: !include config/packages.yaml\n`,
      ".monoatlas/config/packages.yaml": `# package declarations remain in their owning fragment\n${stringify(packages)}`,
    };
    const loaded = readConfigurationFiles((file) => sources[file]);

    expect(loaded.authored).toMatchObject({ architectureVersion: 3, packages: { phaser: { architecture: { extensions: { "source-lint": true } } } } });
    expect(loaded.parsed).toStrictEqual(packageFixture());
    const target = structuredClone(loaded.parsed) as ReturnType<typeof packageFixture>;
    target.packages.phaser.policy.sourceLint = false;

    const writes = patchConfigurationFiles(loaded, target);

    expect(writes.map(({ path }) => path)).toEqual([".monoatlas/config/packages.yaml"]);
    expect(writes[0].contents).toContain("# package declarations remain in their owning fragment");
    expect(writes[0].contents).toContain("source-lint: false");
    const patched = readConfigurationFiles((file) => file === writes[0].path ? writes[0].contents ?? undefined : sources[file]);
    expect(patched.parsed).toStrictEqual(target);
    expect((patched.authored as typeof authored).packages.phaser.architecture.extensions["source-lint"]).toBe(false);
  });

  it("cleans retired package overrides from their included document when saving an authored contract", () => {
    const { packages, ...rootContract } = authorRepositoryConfiguration(packageFixture());
    const owner = packages.phaser.architecture;
    Object.assign(owner.extensions, { "type-locality": false });
    Object.assign(owner.decisions, { "public-products": [{ path: "src/browser/client.ts", symbol: "client" }] });
    const sources: Record<string, string> = {
      ".monoatlas/config.yaml": `${stringify(rootContract)}packages: !include config/packages.yaml\n`,
      ".monoatlas/config/packages.yaml": stringify(packages),
    };
    const loaded = readConfigurationFiles((file) => sources[file]);
    expect(loaded.parsed).toStrictEqual(packageFixture());
    const writes = patchConfigurationFiles(loaded, loaded.authored);
    expect(writes.map(({ path }) => path)).toEqual([".monoatlas/config/packages.yaml"]);
    expect(writes[0].contents).not.toMatch(/type-locality|public-products/);
  });

  it("assembles nested fragments before resolving the unchanged explicit contract", () => {
    const config = packageFixture();
    const root = writeConfig(config);
    const monolithic = loadConfig(root);
    const directory = path.join(root, ".monoatlas");
    fs.mkdirSync(path.join(directory, "config/apps"), { recursive: true });
    const { tooling, ...entry } = config;
    const { rules, ...toolInputs } = tooling;
    fs.writeFileSync(path.join(directory, "config.yaml"), `${stringify(entry)}tooling: !include config/tooling.yaml\n`);
    fs.writeFileSync(path.join(directory, "config/tooling.yaml"), `${stringify(toolInputs)}rules: !include config/apps/rules.yaml\n`);
    fs.writeFileSync(path.join(directory, "config/apps/rules.yaml"), stringify(rules));
    expect(loadConfig(root)).toStrictEqual(monolithic);

    Reflect.deleteProperty(toolInputs.paths, "source");
    fs.writeFileSync(path.join(directory, "config/tooling.yaml"), `${stringify(toolInputs)}rules: !include config/apps/rules.yaml\n`);
    expect(() => loadConfig(root)).toThrow("tooling.paths.source");
  });

  it.each([
    ["section: !include ../outside.yaml\n", {}, "must name a YAML file under config/"],
    ["section: !include config/missing.yaml\n", {}, "config/missing.yaml: included configuration file is missing"],
    ["section: !include config/one.yaml\n", { ".monoatlas/config/one.yaml": "section: !include config/one.yaml\n" }, "may only be included once"],
    ["first: !include config/one.yaml\nsecond: !include config/one.yaml\n", { ".monoatlas/config/one.yaml": "{}" }, "may only be included once"],
    ["section: [!include config/one.yaml]\n", {}, "must be an unanchored mapping value"],
    ["section: !include config/one.yaml\n", { ".monoatlas/config/one.yaml": "{broken\n" }, "config/one.yaml: contains invalid YAML"],
    ["section: !include config/one.yaml\n", { ".monoatlas/config/one.yaml": "{key: *anchor}\n" }, "Unresolved alias"],
  ])("rejects invalid fragment declarations in %j", (source, fragments, expected) => {
    const sources: Record<string, string> = { ".monoatlas/config.yaml": source, ...fragments };
    expect(() => readConfigurationFiles((file) => sources[file])).toThrow(expected);
  });

  it("rejects a symbolic link used as a fragment", () => {
    const root = writeConfig(packageFixture());
    const directory = path.join(root, ".monoatlas");
    fs.mkdirSync(path.join(directory, "config"));
    fs.writeFileSync(path.join(directory, "config.yaml"), "tooling: !include config/link.yaml\n");
    fs.writeFileSync(path.join(root, "other.yaml"), "{}\n");
    fs.symlinkSync(path.join(root, "other.yaml"), path.join(directory, "config/link.yaml"));
    expect(() => loadConfig(root)).toThrow("symbolic link");
  });

  it("patches only owning documents while keeping existing alias users independent", () => {
    const sources: Record<string, string> = {
      ".monoatlas/config.yaml": "rules: !include config/rules.yaml # entrypoint\nfeatures: !include config/features.yaml\n",
      ".monoatlas/config/rules.yaml": "first: &control {enabled: false, exceptions: []} # local rule\nsecond: *control\nthird: *control\n",
      ".monoatlas/config/features.yaml": "[orders, catalog]\n",
    };
    const config = readConfigurationFiles((file) => sources[file]);
    const target = structuredClone(config.parsed) as { rules: Record<string, { enabled: boolean; exceptions: string[] }> };
    target.rules.first.enabled = true;
    target.rules.third.exceptions.push("src/legacy/**");
    const writes = patchConfigurationFiles(config, target);
    expect(writes.map(({ path }) => path)).toEqual([".monoatlas/config/rules.yaml"]);
    expect(writes[0].contents).toContain("# local rule");
    const patched = readConfigurationFiles((file) => file === writes[0].path ? writes[0].contents ?? undefined : sources[file]);
    expect(patched.parsed).toStrictEqual({
      rules: {
        first: { enabled: true, exceptions: [] },
        second: { enabled: false, exceptions: [] },
        third: { enabled: false, exceptions: ["src/legacy/**"] },
      },
      features: ["orders", "catalog"],
    });
    expect(patchConfigurationFiles(config, target)).toEqual(writes);
  });
});

describe("MonoAtlas config rule controls", () => {
  it("normalizes package policies for nested workspaces and validates their scope", () => {
    const root = writeConfig(packageFixture());
    const policy = loadConfig(root).model.packages[0].policy;
    expect(policy).toMatchObject({
      layout: "layered",
      layers: { domain: "src/core", infrastructure: "src/browser" },
      sourceEntrypoints: ["src/index.ts"],
      allowedDependencies: ["@kukla2d/contracts"],
      sourceLint: true,
    });
    const incomplete = packageFixture();
    incomplete.packages.phaser.policy.sourceEntrypoints = ["../outside.ts"];
    const invalid = writeConfig(incomplete);
    expect(() => loadConfig(invalid)).toThrow(".monoatlas/config.yaml: incomplete or invalid explicit configuration:");
  });

  it("preserves explicit repository rule controls from .monoatlas/config.yaml", () => {
    const root = writeConfig(`
rules:
  BOUNDARY-001:
    enabled: false
    severity: warn
    options:
      mode: strict
    exceptions:
      - ./src/legacy/**
      - src\\legacy\\**
  BOUNDARY-002: false
`);

    expect(loadConfig(root).tooling.rules).toEqual({
      "BOUNDARY-001": {
        enabled: false,
        exceptions: ["./src/legacy/**", "src\\legacy\\**"],
        severity: "warn",
        options: { mode: "strict" },
      },
      "BOUNDARY-002": {
        enabled: false,
        exceptions: [],
        severity: null,
        options: {},
      },
    });
  });

  it("merges partial tool configuration with defaults", () => {
    const root = writeConfig(`
tools:
  eslint:
    enabled: false
  typecheck:
    projects: [tsconfig.build.json]
  output:
    format: json
`);

    expect(loadConfig(root).tooling.tools).toEqual({
      eslint: { enabled: false, maxOldSpaceSizeMb: 1536 },
      typecheck: {
        enabled: false,
        projects: ["tsconfig.build.json"],
      },
      knip: {
        enabled: true,
        config: ".monoatlas/knip.json",
        directory: null,
        project: ".monoatlas/tsconfig.json",
      },
      output: { format: "json" },
    });
  });

  it("uses fresh default tool and rule controls", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-config-"));
    temporaryRoots.push(root);
    fs.mkdirSync(path.join(root, ".monoatlas"), { recursive: true });
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(explicitFixtureConfig()));
    const first = loadConfig(root);
    const second = loadConfig(root);

    expect(first.tooling.paths).toEqual({
      source: "src",
      features: null,
      packages: null,
      tests: null,
      tsconfig: ".monoatlas/tsconfig.json",
    });
    expect(first.tooling.tools).toEqual({
      eslint: { enabled: true, maxOldSpaceSizeMb: 1536 },
      typecheck: {
        enabled: false,
        projects: [".monoatlas/tsconfig.json"],
      },
      knip: {
        enabled: true,
        config: ".monoatlas/knip.json",
        directory: null,
        project: ".monoatlas/tsconfig.json",
      },
      output: { format: "text" },
    });
    expect(first.tooling.tools).not.toBe(second.tooling.tools);
    expect(first.tooling.rules).not.toBe(second.tooling.rules);
    expect(first.tooling.testing).toMatchObject({
      roots: [],
      filePatterns: expect.arrayContaining([expect.stringContaining("*.{test,spec}")]),
      externalPatterns: expect.arrayContaining([
        expect.stringContaining("integration"),
      ]),
      supportPatterns: expect.arrayContaining([
        expect.stringContaining("fixtures"),
      ]),
    });
  });

  it("rejects a missing configuration instead of assuming empty rule controls", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-config-"));
    temporaryRoots.push(root);
    expect(() => loadConfig(root)).toThrow("Repository configuration is missing");
  });

  it("reports malformed rule controls through the config loader", () => {
    const root = writeConfig(`
rules:
  BOUNDARY-001:
    exceptions:
      - ../outside/**
`);

    expect(() => loadConfig(root)).toThrow("tooling.rules.BOUNDARY-001.exceptions.0: Path or pattern must not escape");
  });

  it("reports malformed tool configuration through the config loader", () => {
    const root = writeConfig(`
tools:
  eslint:
    enabled: "yes"
  output:
    format: yaml
`);

    expect(() => loadConfig(root)).toThrow("tooling.tools.eslint.enabled");
  });

  it("validates the optional ESLint heap limit and accepts null", () => {
    for (const value of [255, 16385, 256.5, '"2048"']) {
      const root = writeConfig(`tools:\n  eslint:\n    maxOldSpaceSizeMb: ${value}\n`);
      expect(() => loadConfig(root)).toThrow("tooling.tools.eslint.maxOldSpaceSizeMb");
    }

    const root = writeConfig("tools:\n  eslint:\n    maxOldSpaceSizeMb: null\n");
    expect(configuredTools(root).eslint.maxOldSpaceSizeMb).toBeNull();
  });

  it("normalizes repository-relative paths and accepts disabled optional scopes", () => {
    const root = writeConfig(`
paths:
  source: client/src
  features: client/src/features
  packages: null
  tests: null
  tsconfig: client/tsconfig.json
tools:
  typecheck:
    projects:
      - client/tsconfig.json
`);

    expect(loadConfig(root).tooling.paths).toEqual({
      source: "client/src",
      features: "client/src/features",
      packages: null,
      tests: null,
      tsconfig: "client/tsconfig.json",
    });
  });

  it("loads and normalizes test ownership conventions", () => {
    const root = writeConfig(`
testing:
  roots:
    - path: tests/unit
      ownership: mirrored
    - path: e2e
      ownership: external
  filePatterns:
    - "qa/**/*.check.ts"
  externalPatterns:
    - "qa/system/**"
  supportPatterns:
    - "qa/data/**"
`);

    expect(loadConfig(root).tooling.testing).toEqual({
      packages: null,
      roots: [
        { path: "tests/unit", ownership: "mirrored" },
        { path: "e2e", ownership: "external" },
      ],
      filePatterns: ["qa/**/*.check.ts"],
      externalPatterns: ["qa/system/**"],
      supportPatterns: ["qa/data/**"],
    });
  });

  it("rejects ambiguous or malformed test ownership configuration", () => {
    const duplicate = writeConfig(`
testing:
  roots:
    - { path: tests, ownership: mirrored }
    - { path: tests, ownership: external }
`);
    expect(() => loadConfig(duplicate)).toThrow("duplicate path");

    const invalidOwnership = writeConfig(`
testing:
  roots:
    - { path: tests, ownership: automatic }
`);
    expect(() => loadConfig(invalidOwnership)).toThrow(
      'Choose one of "mirrored", "external"',
    );
  });

  it("uses the MonoAtlas project as the default for TypeScript tools", () => {
    const root = writeConfig(`
paths:
  source: client/src
  tsconfig: client/tsconfig.json
tools:
  typecheck:
    enabled: true
`);

    expect(configuredTools(root).typecheck).toEqual({
      enabled: true,
      projects: ["client/tsconfig.json"],
    });
    expect(configuredTools(root).knip.project).toBe(".monoatlas/tsconfig.json");
  });

  it("uses workspace TypeScript projects for Knip when packages are configured", () => {
    const root = writeConfig(`paths:\n  source: client/src\n  packages: packages\n  tsconfig: client/tsconfig.json\n`);
    expect(configuredTools(root).knip.project).toBe("auto");
  });

  it("keeps nested Knip package discovery disabled when directory is explicitly null", () => {
    const root = writeConfig("paths:\n  source: client/src\n");
    fs.mkdirSync(path.join(root, "client/src"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "client/package.json"),
      JSON.stringify({ name: "client" }),
    );

    expect(configuredTools(root).knip.directory).toBeNull();
  });

  it("makes legacy output ignore patterns recursive", () => {
    const root = writeConfig(`
ignores:
  - dist/**
  - client/generated/**
`);

    expect(loadConfig(root).tooling.ignores).toEqual([
      "dist/**",
      "client/generated/**",
    ]);
  });

  it("rejects absolute, escaping, and globbed repository paths", () => {
    const absolute = writeConfig(`paths:\n  source: /tmp/source\n`);
    expect(() => loadConfig(absolute)).toThrow("tooling.paths.source");

    const escaping = writeConfig(`paths:\n  source: ../source\n`);
    expect(() => loadConfig(escaping)).toThrow("tooling.paths.source");

    const glob = writeConfig(`paths:\n  source: client/*\n`);
    expect(() => loadConfig(glob)).toThrow("tooling.paths.source");
  });
});
