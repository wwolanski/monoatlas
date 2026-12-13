/*
 * @scenario-id monoatlas-analyzer-repository-package-inventory
 * @targets package:analyzer
 * @scenario rejects a symlink in the selected inventory scope, including intermediate directories
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: rejects a symlink in the selected inventory scope, including intermediate directories
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, expect, it } from "vitest";

import { scanPackageInventory } from "#src/features/repository/infrastructure/observation/package-inventory.js";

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
