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

import { runMonoAtlas } from "../../src/run-cli.js";

const roots = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
function root() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-cli-react-"));
  roots.push(directory);
  return directory;
}

it("discovers, previews and generates the default React project", async () => {
  const directory = root(), output = [];
  const invoke = (argv) => runMonoAtlas({ root: directory, argv, write: (line) => output.push(line) });
  await invoke(["seed", "--help"]);
  expect(output.join("\n")).not.toContain("--runtime");
  expect(output.join("\n")).toContain("npm install");
  const preview = await invoke(["seed", "--feature", "orders", "--dry-run"]);
  expect(fs.readdirSync(directory)).toEqual([]);
  const result = await invoke(["seed", "--feature", "orders"]);
  expect(result.seed.projection).toEqual(preview.seed.projection);
  expect(result.seed.design.paths).toMatchObject({ source: "client/src", features: "client/src/features" });
  expect(result.seed.projection.map(({ path }) => path)).toContain("client/src/app/main.ts");
  expect(output.at(-1)).toContain("npm run dev");
  expect(result.seed.design.apiVersion).toBe("monoatlas.seed-design/v2");
  expect(result.seed.design).not.toHaveProperty("runtime");
});

it.each([
  ["seed", "--runtime", "react-vite"],
  ["seed", "--design", "missing.json", "--feature", "orders"],
  ["reference", "--runtime", "react-vite"],
])("rejects removed runtime or conflicting design options without filesystem changes: %j", async (...argv) => {
  const directory = root();
  await expect(runMonoAtlas({ root: directory, argv, write() {} })).rejects.toThrow();
  expect(fs.readdirSync(directory)).toEqual([]);
});
