/*
 * @scenario-id monoatlas-analyzer-repository-input-freshness
 * @targets package:analyzer
 * @scenario detects same-mtime edits to arbitrary files and extensionless assets
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: detects same-mtime edits to arbitrary files and extensionless assets
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { workspaceInputFingerprint } from "../../../src/features/repository/composition/operations/workspace.js";

const roots: string[] = [];
function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-input-freshness-"));
  roots.push(root);
  return root;
}
function write(root: string, relative: string, contents: string) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("workspace input freshness", () => {
  it("detects edits to configuration fragments inside an ignored directory", () => {
    const root = makeRoot();
    write(root, ".monoatlas/config.yaml", "tooling: !include config/tooling.yaml\n");
    write(root, ".monoatlas/config/tooling.yaml", "{}\n");
    const config = { tooling: { ignores: [".monoatlas/**"] } };
    const before = workspaceInputFingerprint(root, [], config);
    write(root, ".monoatlas/config/tooling.yaml", "alias: '@'\n");
    expect(workspaceInputFingerprint(root, [], config)).not.toBe(before);
  });

  it("retains the parent ignore when a required file forces traversal", () => {
    const root = makeRoot();
    const config = { tooling: { ignores: ["output"] } };
    const observed = ["output/nested/required.txt"];
    write(root, observed[0], "first");
    const before = workspaceInputFingerprint(root, observed, config);
    write(root, "output/nested/other.txt", "unrelated");
    expect(workspaceInputFingerprint(root, observed, config)).toBe(before);
    write(root, observed[0], "other");
    expect(workspaceInputFingerprint(root, observed, config)).not.toBe(before);
  });

  it("detects same-mtime edits to arbitrary files and extensionless assets", () => {
    const root = makeRoot();
    const asset = write(root, "assets/theme", "blue");
    const before = workspaceInputFingerprint(root);
    const stamp = fs.statSync(asset).mtime;
    fs.writeFileSync(asset, "green");
    fs.utimesSync(asset, stamp, stamp);
    expect(workspaceInputFingerprint(root)).not.toBe(before);
  });

  it("detects added and deleted filenames", () => {
    const root = makeRoot();
    write(root, "source.js", "export {};");
    const before = workspaceInputFingerprint(root);
    write(root, "new arbitrary.data", "new");
    const afterAdd = workspaceInputFingerprint(root);
    expect(afterAdd).not.toBe(before);
    fs.rmSync(path.join(root, "new arbitrary.data"));
    expect(workspaceInputFingerprint(root)).toBe(before);
  });

  it("hashes names of symlinks without following their targets", () => {
    const root = makeRoot();
    write(root, "target.txt", "target");
    const before = workspaceInputFingerprint(root);
    try {
      fs.symlinkSync("target.txt", path.join(root, "alias.txt"));
    } catch (error) {
      if (["EPERM", "EACCES", "ENOTSUP", "EOPNOTSUPP"].includes((error as NodeJS.ErrnoException).code ?? "")) return;
      throw error;
    }
    expect(workspaceInputFingerprint(root)).not.toBe(before);
  });

  it("includes external observed artifacts and omitted output only when observed", () => {
    const root = makeRoot();
    const omitted = write(root, "dist/generated.js", "first");
    const baseline = workspaceInputFingerprint(root);
    const observedBefore = workspaceInputFingerprint(root, ["dist/generated.js"]);
    fs.writeFileSync(omitted, "second");
    expect(workspaceInputFingerprint(root)).toBe(baseline);
    expect(workspaceInputFingerprint(root, ["dist/generated.js"])).not.toBe(observedBefore);

    const externalRoot = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-observed-artifact-"));
    roots.push(externalRoot);
    const artifact = write(externalRoot, "artifact.bin", "one");
    const before = workspaceInputFingerprint(root, [artifact]);
    fs.writeFileSync(artifact, "two");
    expect(workspaceInputFingerprint(root, [artifact])).not.toBe(before);
  });

  it("includes tracked and explicitly re-included conventional output sources without cache", () => {
    const root = makeRoot();
    execFileSync("git", ["init", "-q"], { cwd: root });
    write(root, ".gitignore", "dist/\nbuild/*\n!build/selected/\n");
    const tracked = write(root, "dist/entry.ts", "first");
    const selected = write(root, "build/selected/entry.ts", "first");
    execFileSync("git", ["add", "-f", "dist/entry.ts"], { cwd: root });
    const before = workspaceInputFingerprint(root);
    fs.writeFileSync(tracked, "second");
    const afterTracked = workspaceInputFingerprint(root);
    expect(afterTracked).not.toBe(before);
    fs.writeFileSync(selected, "second");
    expect(workspaceInputFingerprint(root)).not.toBe(afterTracked);
  });
});
