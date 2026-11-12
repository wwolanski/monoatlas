/*
 * @scenario-id repoatlas-analyzer-config-load-config
 * @targets package:analyzer
 * @scenario normalizes package policies for nested workspaces and validates their scope
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: normalizes package policies for nested workspaces and validates their scope
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

import { loadConfig } from "@/infrastructure/configuration/load-config.js";
import { repositoryConfigurationCatalog } from "@repoatlas/analyzer/architecture";
import { explicitFixtureConfig } from "../../support/explicit-fixture-config.js";

const temporaryRoots = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function writeConfig(contents) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-config-"));
  temporaryRoots.push(root);
  const directory = path.join(root, ".repoatlas");
  fs.mkdirSync(directory, { recursive: true });
  const parsed = typeof contents === "string" ? parse(contents) : contents;
  fs.writeFileSync(path.join(directory, "config.yaml"), JSON.stringify(explicitFixtureConfig(parsed)));
  return root;
}

function packageFixture() {
  const config = explicitFixtureConfig({ paths: { packages: "packages" } });
  config.workspaces.phaser = { root: "packages/adapters/phaser", manifest: "packages/adapters/phaser/package.json" };
  config.packages.phaser = {
    workspaceId: "phaser", name: "@fixture/phaser", capabilities: ["node"],
    policy: {
      enabled: true, layout: "layered", layers: { ...repositoryConfigurationCatalog.packageLayers, domain: "src/core", infrastructure: "src/browser" },
      sourceEntrypoints: ["src/index.ts"], allowedDependencies: ["@kukla2d/contracts"], enforcePublicImports: true, typeLocality: true,
    },
  };
  return config;
}

describe("RepoAtlas config rule controls", () => {
  it("normalizes package policies for nested workspaces and validates their scope", () => {
    const root = writeConfig(packageFixture());
    const policy = loadConfig(root).model.packages[0].policy;
    expect(policy).toMatchObject({
      layout: "layered",
      layers: { domain: "src/core", infrastructure: "src/browser" },
      sourceEntrypoints: ["src/index.ts"],
      allowedDependencies: ["@kukla2d/contracts"],
      typeLocality: true,
    });
    const incomplete = packageFixture();
    incomplete.packages.phaser.policy.sourceEntrypoints = ["../outside.ts"];
    const invalid = writeConfig(incomplete);
    expect(() => loadConfig(invalid)).toThrow();
  });

  it("preserves explicit repository rule controls from .repoatlas/config.yaml", () => {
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
        config: ".repoatlas/knip.json",
        directory: null,
        project: ".repoatlas/tsconfig.json",
      },
      output: { format: "json" },
    });
  });

  it("uses fresh default tool and rule controls", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-config-"));
    temporaryRoots.push(root);
    fs.mkdirSync(path.join(root, ".repoatlas"), { recursive: true });
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), JSON.stringify(explicitFixtureConfig()));
    const first = loadConfig(root);
    const second = loadConfig(root);

    expect(first.tooling.paths).toEqual({
      source: "src",
      features: null,
      packages: null,
      tests: null,
      tsconfig: ".repoatlas/tsconfig.json",
    });
    expect(first.tooling.tools).toEqual({
      eslint: { enabled: true, maxOldSpaceSizeMb: 1536 },
      typecheck: {
        enabled: false,
        projects: [".repoatlas/tsconfig.json"],
      },
      knip: {
        enabled: true,
        config: ".repoatlas/knip.json",
        directory: null,
        project: ".repoatlas/tsconfig.json",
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
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-config-"));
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
    expect(loadConfig(root).tooling.tools.eslint.maxOldSpaceSizeMb).toBeNull();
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

  it("uses the RepoAtlas project as the default for TypeScript tools", () => {
    const root = writeConfig(`
paths:
  source: client/src
  tsconfig: client/tsconfig.json
tools:
  typecheck:
    enabled: true
`);

    expect(loadConfig(root).tooling.tools.typecheck).toEqual({
      enabled: true,
      projects: ["client/tsconfig.json"],
    });
    expect(loadConfig(root).tooling.tools.knip.project).toBe(".repoatlas/tsconfig.json");
  });

  it("uses workspace TypeScript projects for Knip when packages are configured", () => {
    const root = writeConfig(`paths:\n  source: client/src\n  packages: packages\n  tsconfig: client/tsconfig.json\n`);
    expect(loadConfig(root).tooling.tools.knip.project).toBe("auto");
  });

  it("keeps nested Knip package discovery disabled when directory is explicitly null", () => {
    const root = writeConfig("paths:\n  source: client/src\n");
    fs.mkdirSync(path.join(root, "client/src"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "client/package.json"),
      JSON.stringify({ name: "client" }),
    );

    expect(loadConfig(root).tooling.tools.knip.directory).toBeNull();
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
