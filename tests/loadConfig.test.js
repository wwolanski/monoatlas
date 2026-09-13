import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { loadConfig } from "../src/config/load-config.js";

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
  fs.writeFileSync(path.join(directory, "config.yaml"), contents);
  return root;
}

describe("RepoAtlas config rule controls", () => {
  it("loads normalized rule controls from .repoatlas/config.yaml", () => {
    const root = writeConfig(`
rules:
  ARCH-001:
    enabled: false
    severity: warn
    options:
      mode: strict
    exceptions:
      - ./src/legacy/**
      - src\\legacy\\**
  ARCH-002: false
`);

    expect(loadConfig(root).rules).toEqual({
      "ARCH-001": {
        enabled: false,
        exceptions: ["src/legacy/**"],
        severity: "warning",
        options: { mode: "strict" },
      },
      "ARCH-002": {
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
    project: tsconfig.build.json
  output:
    format: json
`);

    expect(loadConfig(root).tools).toEqual({
      eslint: { enabled: false },
      typecheck: { enabled: true, project: "tsconfig.build.json" },
      knip: { enabled: true, config: ".repoatlas/knip.json" },
      output: { format: "json" },
    });
  });

  it("uses fresh default tool and rule controls", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-config-"));
    temporaryRoots.push(root);
    const first = loadConfig(root);
    const second = loadConfig(root);

    expect(first.tools).toEqual({
      eslint: { enabled: true },
      typecheck: { enabled: true, project: "tsconfig.json" },
      knip: { enabled: true, config: ".repoatlas/knip.json" },
      output: { format: "text" },
    });
    expect(first.tools).not.toBe(second.tools);
    expect(first.rules).not.toBe(second.rules);
  });

  it("uses an empty rule-control map when no config exists", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-config-"));
    temporaryRoots.push(root);
    expect(loadConfig(root).rules).toEqual({});
  });

  it("reports malformed rule controls through the config loader", () => {
    const root = writeConfig(`
rules:
  ARCH-001:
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
});
