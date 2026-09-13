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
  const directory = path.join(root, ".repoatlas-custom-rules");
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "config.yaml"), contents);
  return root;
}

describe("RepoAtlas config rule controls", () => {
  it("loads normalized rule controls from .repoatlas-custom-rules/config.yaml", () => {
    const root = writeConfig(`
rules:
  ARCH-001:
    enabled: false
    exceptions:
      - ./src/legacy/**
      - src\\legacy\\**
  ARCH-002: false
`);

    expect(loadConfig(root).rules).toEqual({
      "ARCH-001": { enabled: false, exceptions: ["src/legacy/**"] },
      "ARCH-002": { enabled: false, exceptions: [] },
    });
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
});

