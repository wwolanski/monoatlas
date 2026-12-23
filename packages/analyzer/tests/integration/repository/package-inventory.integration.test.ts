/*
 * @scenario-id monoatlas-analyzer-repository-package-inventory
 * @targets package:analyzer
 * @scenario rejects a symlink in the selected inventory scope, including intermediate directories
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: rejects a symlink in the selected inventory scope, including intermediate directories
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, expect, it } from "vitest";

import { scanPackageInventory } from "#src/features/repository/composition/operations/observations.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-inventory-"));
  roots.push(root);
  return root;
}

it("rejects a symlink in the selected inventory scope, including intermediate directories", () => {
  const root = fixture();
  const outside = fixture();
  fs.mkdirSync(path.join(outside, "packages"));
  fs.symlinkSync(outside, path.join(root, "linked"), "dir");
  expect(() => scanPackageInventory(root, { scope: "linked" })).toThrow(/symbolic link/);
  expect(() => scanPackageInventory(root, { scope: "linked/packages" })).toThrow(/symbolic link/);
});

it("rejects a linked package manifest without reading its target", () => {
  const root = fixture();
  const outside = fixture();
  fs.writeFileSync(path.join(outside, "manifest.json"), "not JSON");
  fs.symlinkSync(path.join(outside, "manifest.json"), path.join(root, "package.json"));
  expect(() => scanPackageInventory(root)).toThrow(/manifest is a symbolic link/);
});

it("selects package manifests using Git rules while preserving tracked packages", () => {
  const root = fixture();
  execFileSync("git", ["init", "-q", root]);
  fs.writeFileSync(path.join(root, ".gitignore"), "packages/hidden/\npackages/tracked/\n");
  for (const name of ["hidden", "tracked", "visible"]) {
    fs.mkdirSync(path.join(root, "packages", name), { recursive: true });
    fs.writeFileSync(path.join(root, "packages", name, "package.json"), JSON.stringify({ name }));
  }
  execFileSync("git", ["-C", root, "add", "-f", "packages/tracked/package.json"]);
  expect(scanPackageInventory(root, { scope: "packages" }).packages.map((entry) => entry.relative))
    .toEqual(["packages/tracked", "packages/visible"]);
  expect(scanPackageInventory(root, { scope: "packages/hidden", required: true }).packages.map((entry) => entry.relative))
    .toEqual(["packages/hidden"]);
});

it("does not traverse technical boundaries even for a required scope", () => {
  const root = fixture();
  fs.mkdirSync(path.join(root, "node_modules", "pkg"), { recursive: true });
  fs.writeFileSync(path.join(root, "node_modules", "pkg", "package.json"), "{}");
  expect(scanPackageInventory(root, { scope: "node_modules/pkg", required: true }).packages).toEqual([]);
});


it("restricts conventional output discovery to re-included or tracked packages", () => {
  const root = fixture();
  execFileSync("git", ["init", "-q", root]);
  fs.writeFileSync(path.join(root, ".gitignore"), "build/*\n!build/selected/\n");
  for (const dir of ["build/selected", "build/hidden", "dist/tracked", "dist/untracked"]) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
    fs.writeFileSync(path.join(root, dir, "package.json"), "{}");
  }
  execFileSync("git", ["-C", root, "add", "dist/tracked/package.json"]);
  expect(scanPackageInventory(root).packages.map((entry) => entry.relative)).toEqual(["build/selected", "dist/tracked"]);
});
