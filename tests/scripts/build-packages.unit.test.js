import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { emit, outputs, validator } from "../../scripts/build-output.mjs";
import { acquireBuildLock } from "../../scripts/build-lock.mjs";

describe("mixed package source inventory", () => {
  it("preserves assets, maps MTS to MJS and keeps JS contracts authoritative", () => {
    const { sources, declarations } = outputs(["a.js", "a.d.ts", "worker.mts", "data.json", "index.ts"], false);
    expect(Object.fromEntries(sources)).toEqual({
      "a.js": "a.js", "worker.mjs": "worker.mts", "data.json": "data.json", "index.js": "index.ts",
    });
    expect(declarations).toEqual(["a.d.ts"]);
  });

  it.each([
    ["index.js", "index.ts"], ["worker.mjs", "worker.mts"], ["index.d.ts", "index.ts"],
    ["index.d.ts"], ["worker.d.mts"], [validator], ["asset.txt"],
  ])("rejects ambiguous or unowned outputs for %s", (...files) => {
    expect(() => outputs(files, true)).toThrow(/Multiple producers|Orphan|Unknown package source/);
  });
});

it("blocks a type error even when the previous output was valid", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-"));
  try {
    fs.mkdirSync(path.join(root, "src"));
    fs.mkdirSync(path.join(root, "dist"));
    const previous = path.join(root, "dist/index.js");
    fs.writeFileSync(previous, "export const total = 1;");
    fs.writeFileSync(path.join(root, "src/index.ts"), 'export const total: number = "broken";');
    fs.writeFileSync(path.join(root, "package.json"), '{"type":"module"}');
    fs.writeFileSync(path.join(root, "tsconfig.build.json"), JSON.stringify({
      compilerOptions: { strict: true, noEmitOnError: true, types: [], module: "NodeNext", paths: {} },
      include: ["src/**/*"],
    }));
    const stage = path.join(root, "stage");
    expect(() => emit(root, stage)).toThrow(/TS2322/);
    expect(fs.existsSync(stage)).toBe(false);
    expect(fs.readFileSync(previous, "utf8")).toBe("export const total = 1;");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 30_000);

it("requires the authored declaration while its legacy JS implementation exists", () => {
  expect(() => outputs(["public/testing.js"], true)).toThrow(/Missing owned JS declaration/);
  expect(() => outputs(["public/testing.ts"], true)).not.toThrow();
});

it("recovers a dead build owner and serializes active builders", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-lock-"));
  try {
    const deadPid = execFileSync(process.execPath, ["-p", "process.pid"], { encoding: "utf8" }).trim();
    const lock = path.join(root, "building");
    fs.mkdirSync(lock);
    fs.writeFileSync(path.join(lock, deadPid), "");
    const release = await acquireBuildLock(lock);
    const second = acquireBuildLock(lock);
    expect(fs.readdirSync(lock)).toEqual([String(process.pid)]);
    release();
    const finish = await second;
    finish();
    expect(fs.existsSync(lock)).toBe(false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
