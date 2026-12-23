import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { expect, it } from "vitest";

import { analysisSnapshot } from "#src/features/repository/infrastructure/observation/analysis-snapshot.js";

it("ignores Vitest transforms in a linked installation but still fingerprints installed code and sources", ({ onTestFinished }) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-installation-"));
  onTestFinished(() => fs.rmSync(parent, { recursive: true, force: true }));
  const root = path.join(parent, "consumer");
  const modules = path.join(parent, "shared", "node_modules");
  fs.mkdirSync(root);
  fs.mkdirSync(path.join(modules, "example"), { recursive: true });
  fs.symlinkSync(modules, path.join(root, "node_modules"), "junction");
  const source = path.join(modules, "example", "index.js");
  fs.writeFileSync(source, "export default 1");
  const snapshot = () => analysisSnapshot({ root, config: { model: {} }, providers: true });
  const before = snapshot();
  const cache = path.join(modules, ".vitest-cache");
  fs.mkdirSync(cache);
  fs.writeFileSync(path.join(cache, "transform"), "compiled");
  expect(snapshot().installation).toBe(before.installation);
  fs.writeFileSync(source, "export default 2");
  expect(snapshot().installation).not.toBe(before.installation);
  fs.mkdirSync(path.join(root, ".vitest-cache"));
  fs.writeFileSync(path.join(root, ".vitest-cache", "source.ts"), "export default 1");
  expect(snapshot().snapshot).not.toBe(before.snapshot);
});

it("invalidates lightweight and provider snapshots on nested rules and index-only changes", ({ onTestFinished }) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-selection-snapshot-"));
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
  git("init", "-q");
  fs.mkdirSync(path.join(root, "nested"));
  const rule = path.join(root, "nested", ".gitignore");
  fs.writeFileSync(rule, ".gitignore\n");
  fs.writeFileSync(path.join(root, "nested", "generated.ts"), "export const value = 1;");
  const read = () => [false, true].map((providers) => analysisSnapshot({ root, config: { model: {} }, providers }));
  const expectChanged = (before: ReturnType<typeof read>, after: ReturnType<typeof read>) => {
    for (const [index, snapshot] of after.entries()) {
      expect(snapshot.layout).not.toBe(before[index].layout);
      expect(snapshot.inventorySnapshot).not.toBe(before[index].inventorySnapshot);
      expect(snapshot.common).not.toBe(before[index].common);
      expect(snapshot.snapshot).not.toBe(before[index].snapshot);
    }
  };
  const initial = read();
  fs.writeFileSync(rule, ".gitignore\ngenerated.ts\n");
  const ignored = read();
  expectChanged(initial, ignored);
  git("add", "-f", "nested/generated.ts");
  const tracked = read();
  expectChanged(ignored, tracked);
  git("rm", "--cached", "-f", "nested/generated.ts");
  expectChanged(tracked, read());
  fs.rmSync(rule);
  expectChanged(ignored, read());
});
