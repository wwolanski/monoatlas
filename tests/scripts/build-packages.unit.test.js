import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { emit, outputs, validator, validatorDeclaration } from "../../scripts/build-output.mjs";
import { acquireBuildLock } from "../../scripts/build-lock.mjs";

describe("TypeScript package source inventory", () => {
  it("preserves assets and maps MTS and TS to ESM outputs", () => {
    const sources = outputs(["worker.mts", "data.json", "index.ts"], false);
    expect(Object.fromEntries(sources)).toEqual({
      "worker.mjs": "worker.mts", "data.json": "data.json", "index.js": "index.ts",
    });
  });

  it.each([
    ["index.js", "index.ts"], ["worker.mjs", "worker.mts"], ["index.d.ts", "index.ts"],
    ["index.d.ts"], ["worker.d.mts"], [validator], ["asset.txt"], ["a.js", "a.d.ts"],
    [validator.replace(/\.js$/, ".ts")], ["a.js"], ["worker.mjs"],
  ])("rejects ambiguous or unowned outputs for %s", (...files) => {
    expect(() => outputs(files, true)).toThrow(/Multiple producers|Unknown package source/);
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

it("requires a declaration only for the generated analyzer validator", () => {
  expect(() => outputs(["index.ts"], true)).toThrow(/Missing .*run-validators.d.ts/);
  expect(() => outputs([validatorDeclaration], false)).toThrow(/Unknown package source/);
  expect(outputs([validatorDeclaration, "index.ts"], true).get(validator)).toBeNull();
});

it("rejects a deleted source even when its previous declaration still resolves through package imports", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-"));
  try {
    fs.mkdirSync(path.join(root, "src"));
    fs.mkdirSync(path.join(root, "dist"));
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      type: "module", imports: { "#cli/*": "./dist/*" },
    }));
    fs.writeFileSync(path.join(root, "tsconfig.build.json"), JSON.stringify({
      compilerOptions: {
        strict: true, noEmitOnError: true, types: [], module: "NodeNext",
        paths: { "#cli/*": ["./src/*"] }, rootDir: "./src",
      },
      include: ["src/**/*"],
    }));
    fs.writeFileSync(path.join(root, "dist/removed.d.ts"), "export declare const total: number;");
    fs.writeFileSync(path.join(root, "src/index.ts"), 'export { total } from "#cli/removed.js";');
    const stage = path.join(root, "stage");
    expect(() => emit(root, stage)).toThrow(/TS2307.*#cli\/removed\.js/);
    expect(fs.existsSync(stage)).toBe(false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 30_000);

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
