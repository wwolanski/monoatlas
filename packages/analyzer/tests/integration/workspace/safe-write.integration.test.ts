/*
 * @scenario-id monoatlas-analyzer-workspace-safe-write
 * @targets package:analyzer
 * @scenario rejects symbolic-link targets and directory ancestors
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: rejects symbolic-link targets and directory ancestors
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  assertSafeWriteTargets,
  writeFilesAtomically,
} from "#src/features/repository/infrastructure/observation/safe-write.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-safe-write-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, ".monoatlas"));
  return root;
}

describe("safe workspace writes", () => {
  it("rejects symbolic-link targets and directory ancestors", () => {
    const root = createRoot();
    const outside = path.join(root, "outside.yaml");
    const target = path.join(root, ".monoatlas/config.yaml");
    fs.writeFileSync(outside, "outside\n");
    fs.symlinkSync(outside, target);

    expect(() => assertSafeWriteTargets(root, [".monoatlas/config.yaml"]))
      .toThrow(/symbolic link/);
    expect(() => writeFilesAtomically(root, [{
      path: ".monoatlas/config.yaml",
      contents: "changed\n",
      expected: null,
    }])).toThrow(/symbolic link/);
    expect(fs.readFileSync(outside, "utf8")).toBe("outside\n");

    fs.unlinkSync(target);
    const linkedDirectory = path.join(root, "linked-monoatlas");
    fs.mkdirSync(linkedDirectory);
    fs.symlinkSync(linkedDirectory, path.join(root, ".monoatlas-link"));
    fs.rmdirSync(path.join(root, ".monoatlas"));
    fs.symlinkSync(path.join(root, ".monoatlas-link"), path.join(root, ".monoatlas"));
    expect(() => assertSafeWriteTargets(root, [".monoatlas/config.yaml"]))
      .toThrow(/symbolic link/);
  });

  it("rejects a repository root reached through a symbolic-link ancestor", () => {
    const root = createRoot();
    const parent = path.dirname(root);
    const alias = path.join(root, "linked-parent");
    fs.symlinkSync(parent, alias);

    expect(() => assertSafeWriteTargets(path.join(alias, path.basename(root)), [".monoatlas/config.yaml"]))
      .toThrow(/symbolic link/);
  });

  it("replaces files atomically while preserving their mode and removing temporary files", () => {
    const root = createRoot();
    const target = path.join(root, ".monoatlas/config.yaml");
    fs.writeFileSync(target, "before\n", { mode: 0o640 });
    fs.chmodSync(target, 0o640);

    writeFilesAtomically(root, [{
      path: ".monoatlas/config.yaml",
      contents: "after\n",
      expected: "before\n",
    }]);

    expect(fs.readFileSync(target, "utf8")).toBe("after\n");
    expect(fs.statSync(target).mode & 0o777).toBe(0o640);
    expect(fs.readdirSync(path.join(root, ".monoatlas"))).toEqual(["config.yaml"]);
  });

  it("refuses to replace a target that changed after planning", () => {
    const root = createRoot();
    const target = path.join(root, ".monoatlas/config.yaml");
    fs.writeFileSync(target, "manual update\n");

    expect(() => writeFilesAtomically(root, [{
      path: ".monoatlas/config.yaml",
      contents: "planned update\n",
      expected: "older contents\n",
    }])).toThrow(/changed while synchronization was being planned/);
    expect(fs.readFileSync(target, "utf8")).toBe("manual update\n");
    expect(fs.readdirSync(path.join(root, ".monoatlas"))).toEqual(["config.yaml"]);
  });

  it("removes an incomplete stage file when staging fails", () => {
    const root = createRoot();
    const target = path.join(root, ".monoatlas/config.yaml");
    fs.writeFileSync(target, "before\n");
    const originalWrite = fs.writeFileSync;
    let failed = false;
    const writeSpy: typeof fs.writeFileSync = (file, contents, ...args) => {
      if (typeof file === "number" && !failed) {
        failed = true;
        throw new Error("simulated stage failure");
      }
      return originalWrite(file, contents, ...args);
    };

    try {
      fs.writeFileSync = writeSpy;
      expect(() => writeFilesAtomically(root, [{
        path: ".monoatlas/config.yaml",
        contents: "after\n",
        expected: "before\n",
      }])).toThrow(/simulated stage failure/);
    } finally {
      fs.writeFileSync = originalWrite;
    }

    expect(fs.readFileSync(target, "utf8")).toBe("before\n");
    expect(fs.readdirSync(path.join(root, ".monoatlas"))).toEqual(["config.yaml"]);
  });
});
