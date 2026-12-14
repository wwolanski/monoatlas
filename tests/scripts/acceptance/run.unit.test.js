import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

const directory = path.resolve(import.meta.dirname, "../../../scripts/acceptance");
const runner = path.join(directory, "run.mjs");

it("lists runnable acceptance suites and rejects unknown names", () => {
  const list = spawnSync(process.execPath, [runner, "--list"], { encoding: "utf8" });
  expect(list.status).toBe(0);
  const names = list.stdout.trim().split(/\r?\n/);
  expect(names).toEqual([...new Set(names)].sort());
  expect(names).toEqual(expect.arrayContaining(["workspace-graph", "beta-pilot", "testing-system", "lifecycle"]));
  for (const name of names) expect(fs.existsSync(path.join(directory, name + ".mjs"))).toBe(true);
  expect(spawnSync(process.execPath, [runner, "../build-packages"]).status).toBe(1);
});

it("forwards arguments to one suite and stops a full run at the first failure", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acceptance-runner-"));
  try {
    fs.copyFileSync(runner, path.join(root, "run.mjs"));
    fs.writeFileSync(path.join(root, "lifecycle.mjs"), "process.exitCode = 7;");
    fs.writeFileSync(path.join(root, "react.mjs"), "console.log(JSON.stringify(process.argv.slice(2)));");
    const run = (...args) => spawnSync(process.execPath, ["run.mjs", ...args], { cwd: root, encoding: "utf8" });
    const single = run("react", "--output", "a file.json");
    expect(single.status).toBe(0);
    expect(single.stdout).toContain('["--output","a file.json"]');
    expect(run().status).toBe(7);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
