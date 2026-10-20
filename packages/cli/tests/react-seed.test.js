import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { runRepoAtlas } from "../src/run-cli.js";

const roots = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
function root() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-cli-react-"));
  roots.push(directory);
  return directory;
}

it("discovers, previews and generates a React project through CLI options", async () => {
  const directory = root(), output = [];
  const invoke = (argv) => runRepoAtlas({ root: directory, argv, write: (line) => output.push(line) });
  await invoke(["seed", "--help"]);
  expect(output.join("\n")).toContain("--runtime");
  expect(output.join("\n")).toContain("npm install");
  const preview = await invoke(["seed", "--runtime=react-vite", "--feature", "orders", "--dry-run"]);
  expect(fs.readdirSync(directory)).toEqual([]);
  const result = await invoke(["seed", "--runtime", "react-vite", "--feature", "orders"]);
  expect(result.seed.projection).toEqual(preview.seed.projection);
  expect(output.at(-1)).toContain("npm run dev");
  expect(result.seed.design.runtime).toBe("react-vite");
});

it.each([
  ["seed", "--runtime", "unknown"],
  ["seed", "--runtime", "react-vite", "--runtime", "react-vite"],
  ["seed", "--runtime", "react-vite", "--design", "missing.json"],
  ["reference", "--runtime", "react-vite"],
])("rejects malformed runtime commands without filesystem changes: %j", async (...argv) => {
  const directory = root();
  await expect(runRepoAtlas({ root: directory, argv, write() {} })).rejects.toThrow();
  expect(fs.readdirSync(directory)).toEqual([]);
});
