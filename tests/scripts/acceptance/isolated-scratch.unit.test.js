import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assertIsolatedTemporaryRoot } from "../../../scripts/acceptance/isolated-scratch.mjs";

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function temporaryRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-scratch-isolation-"));
  roots.push(root);
  return root;
}

function expectRejected(directory) {
  expect(() => assertIsolatedTemporaryRoot(directory)).toThrow(/TMPDIR.*TEMP.*external directory/i);
}

describe("acceptance scratch isolation", () => {
  it("returns the real path for a standalone temporary directory", () => {
    const directory = temporaryRoot();
    expect(assertIsolatedTemporaryRoot(directory)).toBe(fs.realpathSync(directory));
  });

  it("rejects a scratch directory below a .git directory marker", () => {
    const workspace = path.join(temporaryRoot(), "workspace");
    const scratch = path.join(workspace, "tmp");
    fs.mkdirSync(path.join(workspace, ".git"), { recursive: true });
    fs.mkdirSync(scratch);
    expectRejected(scratch);
  });

  it("rejects a scratch directory below a .git worktree-file marker", () => {
    const workspace = path.join(temporaryRoot(), "worktree");
    const scratch = path.join(workspace, "tmp");
    fs.mkdirSync(scratch, { recursive: true });
    fs.writeFileSync(path.join(workspace, ".git"), "gitdir: ../main/.git/worktrees/test\n");
    expectRejected(scratch);
  });

  it("rejects a symlink whose real target is inside a Git worktree", () => {
    const root = temporaryRoot();
    const workspace = path.join(root, "workspace");
    const target = path.join(workspace, "scratch");
    const link = path.join(root, "scratch-link");
    fs.mkdirSync(path.join(workspace, ".git"), { recursive: true });
    fs.mkdirSync(target);
    fs.symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
    expectRejected(link);
  });

  it("has no filesystem effects when imported", async () => {
    const directory = temporaryRoot();
    const before = fs.readdirSync(directory);
    const moduleUrl = new URL("../../../scripts/acceptance/isolated-scratch.mjs?import-check", import.meta.url);
    const imported = await import(moduleUrl.href);
    expect(imported.assertIsolatedTemporaryRoot).toBeTypeOf("function");
    expect(fs.readdirSync(directory)).toEqual(before);
  });
});
