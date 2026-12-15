/*
 * @scenario-id monoatlas-cli-react-seed
 * @targets package:cli
 * @scenario discovers, previews and generates the default React project
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: discovers, previews and generates the default React project
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, expect, it } from "vitest";

import { isRecord } from "#cli/presentation/json-view.js";
import { runMonoAtlas } from "#cli/run-cli.js";

function readSeed(value: unknown) {
  if (!isRecord(value) || !isRecord(value.seed) || !isRecord(value.seed.design)
    || !Array.isArray(value.seed.projection)) throw new Error("Missing React seed project");
  const projection: unknown[] = value.seed.projection;
  const paths = projection.map((entry) => {
    if (!isRecord(entry) || typeof entry.path !== "string") throw new Error("Invalid projection path");
    return entry.path;
  });
  return { projection, paths, design: value.seed.design };
}

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
function root() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-cli-react-"));
  roots.push(directory);
  return directory;
}

it("discovers, previews and generates the default React project", async () => {
  const directory = root();
  const output: string[] = [];
  const invoke = (argv: string[]) => runMonoAtlas({ root: directory, argv, write: (line) => output.push(line) });
  await invoke(["seed", "--help"]);
  expect(output.join("\n")).not.toContain("--runtime");
  expect(output.join("\n")).toContain("npm install");
  const preview = readSeed(await invoke(["seed", "--feature", "orders", "--dry-run"]));
  expect(fs.readdirSync(directory)).toEqual([]);
  const result = readSeed(await invoke(["seed", "--feature", "orders"]));
  expect(result.projection).toEqual(preview.projection);
  expect(result.design.paths).toMatchObject({ source: "client/src", features: "client/src/features" });
  expect(result.paths).toContain("client/src/app/main.ts");
  expect(output.at(-1)).toContain("npm run dev");
  expect(result.design.apiVersion).toBe("monoatlas.seed-design/v2");
  expect(result.design).not.toHaveProperty("runtime");
});

it.each([
  ["seed", "--runtime", "react-vite"],
  ["seed", "--design", "missing.json", "--feature", "orders"],
  ["reference", "--runtime", "react-vite"],
])("rejects removed runtime or conflicting design options without filesystem changes: %j", async (...argv) => {
  const directory = root();
  await expect(runMonoAtlas({ root: directory, argv, write() {} })).rejects.toThrow(/runtime|design/i);
  expect(fs.readdirSync(directory)).toEqual([]);
});
