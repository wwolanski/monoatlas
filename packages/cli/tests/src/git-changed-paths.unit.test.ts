import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { parseArguments } from "#cli/arguments.js";
import { readChangedRepositoryPaths } from "#cli/git-changed-paths.js";

const roots: string[] = [];

function command(root: string, args: string[]) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

function repository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-git-scope-"));
  roots.push(root);
  command(root, ["init", "--quiet"]);
  command(root, ["config", "user.email", "monoatlas@example.test"]);
  command(root, ["config", "user.name", "MonoAtlas tests"]);
  fs.writeFileSync(path.join(root, ".gitignore"), "ignored.txt\n");
  fs.writeFileSync(path.join(root, "retained.txt"), "retained\n");
  fs.writeFileSync(path.join(root, "renamed.txt"), "rename me\n");
  fs.writeFileSync(path.join(root, "removed.txt"), "remove me\n");
  command(root, ["add", "."]);
  command(root, ["commit", "--quiet", "-m", "base"]);
  return root;
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("readChangedRepositoryPaths", () => {
  it("includes modifications, both rename paths, deletions and ignored untracked inputs", () => {
    const root = repository();
    fs.writeFileSync(path.join(root, "retained.txt"), "updated\n");
    fs.renameSync(path.join(root, "renamed.txt"), path.join(root, "new-name.txt"));
    fs.rmSync(path.join(root, "removed.txt"));
    fs.writeFileSync(path.join(root, "untracked\nname.txt"), "new\n");
    fs.writeFileSync(path.join(root, "ignored.txt"), "ignored\n");

    const changed = readChangedRepositoryPaths({ root: path.join(root, "."), revision: "HEAD" });
    expect(changed.paths).toEqual(["ignored.txt", "new-name.txt", "removed.txt", "renamed.txt", "retained.txt", "untracked\nname.txt"]);
    expect(changed.baseRevision).toMatch(/^[a-f0-9]{40,64}$/);
  });

  it("keeps explicitly required inputs and nested rule files even when ignored", () => {
    const root = repository();
    fs.writeFileSync(path.join(root, ".gitignore"), "ignored.txt\nprivate/\n");
    fs.mkdirSync(path.join(root, "private"));
    fs.writeFileSync(path.join(root, "private", ".gitignore"), "secret.ts\n");
    fs.writeFileSync(path.join(root, "private", "secret.ts"), "export {}\n");

    const changed = readChangedRepositoryPaths({ root, revision: "HEAD", requiredPaths: ["private/secret.ts"] });
    expect(changed.paths.some((filename) => filename === "private" || filename.startsWith("private/"))).toBe(true);
    expect(changed.paths).toContain("private/secret.ts");
  });

  it("returns an empty list for a clean worktree and accepts a nested invocation directory", () => {
    const root = repository();
    const nested = path.join(root, "nested");
    fs.mkdirSync(nested);
    const changed = readChangedRepositoryPaths({ root: nested, revision: "HEAD" });
    expect(changed.paths).toEqual([]);
    expect(parseArguments(["repo", "--since=HEAD"], { root: nested })).toMatchObject({
      scope: { mode: "affected", paths: [] },
      gitBase: changed.baseRevision,
    });
  });

  it("parses a staged rename as both its old and new paths", () => {
    const root = repository();
    fs.renameSync(path.join(root, "renamed.txt"), path.join(root, "new-name.txt"));
    command(root, ["add", "-A"]);
    const changed = readChangedRepositoryPaths({ root, revision: "HEAD" });
    expect(changed.paths).toContain("renamed.txt");
    expect(changed.paths).toContain("new-name.txt");
  });

  it("reports invalid revisions and repositories before analysis starts", () => {
    const root = repository();
    expect(() => readChangedRepositoryPaths({ root, revision: "missing-branch" })).toThrow(/does not resolve to a commit/);
    expect(() => readChangedRepositoryPaths({ root: os.tmpdir(), revision: "HEAD" })).toThrow(/requires a Git repository/);
  });
});
