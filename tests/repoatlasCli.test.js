import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runRepoAtlas } from "../src/cli/repoatlas.mjs";

const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe("repoatlas CLI", () => {
  it("documents the stable quality commands", async () => {
    const output = [];
    await expect(
      runRepoAtlas({ argv: ["--help"], write: (line) => output.push(line) }),
    ).resolves.toMatchObject({ ok: true, command: "help" });
    expect(output.join("\n")).toContain("repoatlas typecheck");
    expect(output.join("\n")).toContain("repoatlas dead-code");
  });

  it("initializes .repoatlas without overwriting files", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-"));
    roots.push(root);
    await runRepoAtlas({ root, argv: ["init"], write() {} });
    const configPath = path.join(root, ".repoatlas/config.yaml");
    fs.writeFileSync(configPath, "rules: {}\n");
    await runRepoAtlas({ root, argv: ["init"], write() {} });
    expect(fs.readFileSync(configPath, "utf8")).toBe("rules: {}\n");
  });

  it("rejects unknown commands instead of forwarding them to ESLint", async () => {
    await expect(
      runRepoAtlas({ argv: ["unknown-command"], write() {} }),
    ).rejects.toThrow("Unknown RepoAtlas command");
  });
});
