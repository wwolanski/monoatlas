import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

import { loadConfig } from "@/infrastructure/configuration/load-config.js";
import { explicitFixtureConfig } from "../support/explicit-fixture-config.js";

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
  fs.writeFileSync(path.join(directory, "config.yaml"), JSON.stringify(explicitFixtureConfig(parse(contents))));
  return root;
}

describe("RepoAtlas config rule controls", () => {
  it("normalizes package policies for nested workspaces and validates their scope", () => {
    const root = writeConfig(`
paths:
  packages: packages
packagePolicy:
  defaultLayout: flat
  typeLocality: true
  packages:
    packages/adapters/phaser:
      layout: layered
      layers:
        domain: src/core
        infrastructure: src/browser
      sourceEntrypoints:
        - src/index.ts
      allowedDependencies:
        - "@kukla2d/contracts"
    packages/legacy:
      enabled: false
      typeLocality: false
`);
    const policy = loadConfig(root).packagePolicy;
    expect(policy.defaultLayout).toBe("flat");
    expect(policy.typeLocality).toBe(true);
    expect(policy.packages["packages/adapters/phaser"]).toMatchObject({
      layout: "layered",
      layers: { domain: "src/core", infrastructure: "src/browser" },
      sourceEntrypoints: ["src/index.ts"],
      allowedDependencies: ["@kukla2d/contracts"],
      typeLocality: true,
    });
    expect(policy.packages["packages/legacy"].enabled).toBe(false);
    expect(policy.packages["packages/legacy"].typeLocality).toBe(false);

    const outside = writeConfig(`paths:\n  packages: packages\npackagePolicy:\n  packages:\n    client/app: { layout: layered }\n`);
    expect(() => loadConfig(outside)).toThrow("must be inside paths.packages");
    const missingRoot = writeConfig(`packagePolicy:\n  packages:\n    packages/foo: {}\n`);
    expect(() => loadConfig(missingRoot)).toThrow("requires paths.packages");
    const unsafe = writeConfig(`paths:\n  packages: packages\npackagePolicy:\n  packages:\n    packages/foo:\n      sourceEntrypoints: [../outside.ts]\n`);
    expect(() => loadConfig(unsafe)).toThrow("parent segments");
    const overlapping = writeConfig(`paths:\n  packages: packages\npackagePolicy:\n  packages:\n    packages/foo:\n      layers: { domain: src/core, ui: src/core/ui }\n`);
    expect(() => loadConfig(overlapping)).toThrow("must not overlap");
    const overlapsDefaultLayer = writeConfig(`paths:\n  packages: packages\npackagePolicy:\n  packages:\n    packages/foo:\n      layers: { domain: src }\n`);
    expect(() => loadConfig(overlapsDefaultLayer)).toThrow("must not overlap");
    const invalidTypeLocality = writeConfig(`paths:\n  packages: packages\npackagePolicy:\n  typeLocality: strict\n`);
    expect(() => loadConfig(invalidTypeLocality)).toThrow("typeLocality must be boolean");
  });

  it("loads normalized rule controls from .repoatlas/config.yaml", () => {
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

    expect(loadConfig(root).rules).toEqual({
      "BOUNDARY-001": {
        enabled: false,
        exceptions: ["src/legacy/**"],
        severity: "warning",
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

    expect(loadConfig(root).tools).toEqual({
      eslint: { enabled: false, maxOldSpaceSizeMb: 1536 },
      typecheck: {
        enabled: false,
        project: ".repoatlas/tsconfig.json",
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

    expect(first.paths).toEqual({
      source: "src",
      features: null,
      packages: null,
      tests: null,
      tsconfig: ".repoatlas/tsconfig.json",
    });
    expect(first.tools).toEqual({
      eslint: { enabled: true, maxOldSpaceSizeMb: 1536 },
      typecheck: {
        enabled: false,
        project: ".repoatlas/tsconfig.json",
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
    expect(first.tools).not.toBe(second.tools);
    expect(first.rules).not.toBe(second.rules);
    expect(first.testing).toMatchObject({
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

    expect(() => loadConfig(root)).toThrow("escape the repository root");
  });

  it("reports malformed tool configuration through the config loader", () => {
    const root = writeConfig(`
tools:
  eslint:
    enabled: yes
  output:
    format: yaml
`);

    expect(() => loadConfig(root)).toThrow("tools.eslint.enabled");
  });

  it("validates the optional ESLint heap limit and accepts null", () => {
    for (const value of [255, 16385, 256.5, '"2048"']) {
      const root = writeConfig(`tools:\n  eslint:\n    maxOldSpaceSizeMb: ${value}\n`);
      expect(() => loadConfig(root)).toThrow("tools.eslint.maxOldSpaceSizeMb");
    }

    const root = writeConfig("tools:\n  eslint:\n    maxOldSpaceSizeMb: null\n");
    expect(loadConfig(root).tools.eslint.maxOldSpaceSizeMb).toBeNull();
  });

  it("normalizes repository-relative paths and accepts disabled optional scopes", () => {
    const root = writeConfig(`
paths:
  source: ./client/src/
  features: ./client/src/features/
  packages: null
  tests: null
  tsconfig: ./client/tsconfig.json
tools:
  typecheck:
    projects:
      - ./client/tsconfig.json
`);

    expect(loadConfig(root).paths).toEqual({
      source: "client/src",
      features: "client/src/features",
      packages: null,
      tests: null,
      tsconfig: "client/tsconfig.json",
    });
    expect(loadConfig(root).tools.typecheck.project).toBe("client/tsconfig.json");
  });

  it("loads and normalizes test ownership conventions", () => {
    const root = writeConfig(`
testing:
  roots:
    - path: ./tests/unit/
      ownership: mirrored
    - path: ./e2e/
      ownership: external
  filePatterns:
    - "qa/**/*.check.ts"
  externalPatterns:
    - "qa/system/**"
  supportPatterns:
    - "qa/data/**"
`);

    expect(loadConfig(root).testing).toEqual({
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
    - { path: ./tests/, ownership: external }
`);
    expect(() => loadConfig(duplicate)).toThrow("duplicate path");

    const invalidOwnership = writeConfig(`
testing:
  roots:
    - { path: tests, ownership: automatic }
`);
    expect(() => loadConfig(invalidOwnership)).toThrow(
      'must be "external" or "mirrored"',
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

    expect(loadConfig(root).tools.typecheck).toEqual({
      enabled: true,
      project: "client/tsconfig.json",
      projects: ["client/tsconfig.json"],
    });
    expect(loadConfig(root).tools.knip.project).toBe("client/tsconfig.json");
  });

  it("uses workspace TypeScript projects for Knip when packages are configured", () => {
    const root = writeConfig(`paths:\n  source: client/src\n  packages: packages\n  tsconfig: client/tsconfig.json\n`);
    expect(loadConfig(root).tools.knip.project).toBe("auto");
  });

  it("keeps nested Knip package discovery disabled when directory is explicitly null", () => {
    const root = writeConfig("paths:\n  source: client/src\n");
    fs.mkdirSync(path.join(root, "client/src"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "client/package.json"),
      JSON.stringify({ name: "client" }),
    );

    expect(loadConfig(root).tools.knip.directory).toBeNull();
  });

  it("makes legacy output ignore patterns recursive", () => {
    const root = writeConfig(`
ignores:
  - dist/**
  - client/generated/**
`);

    expect(loadConfig(root).ignores).toEqual([
      "**/dist/**",
      "client/generated/**",
    ]);
  });

  it("rejects absolute, escaping, and globbed repository paths", () => {
    const absolute = writeConfig(`paths:\n  source: /tmp/source\n`);
    expect(() => loadConfig(absolute)).toThrow("paths.source must be relative");

    const escaping = writeConfig(`paths:\n  source: ../source\n`);
    expect(() => loadConfig(escaping)).toThrow("paths.source must not escape");

    const glob = writeConfig(`paths:\n  source: client/*\n`);
    expect(() => loadConfig(glob)).toThrow("paths.source must be a path");
  });
});
