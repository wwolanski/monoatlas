import path from "node:path";

import { expect, it, vi } from "vitest";

import { lintChangedFiles } from "#src/features/analysis/composition/incremental-lint.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";

type Lint = Awaited<ReturnType<typeof lintChangedFiles>>;

function fixture() {
  const root = process.cwd();
  const names = ["entry.ts", "consumer.ts", "unrelated.ts"];
  const files = names.map((name) => path.resolve(root, name));
  const result = (paths: string[], rule = "eslint"): Lint => ({
    paths, errors: [], diagnostics: [],
    execution: [{ executor: { provider: "eslint", integration: "command", rule }, status: "completed",
      scope: { kind: "paths", paths: paths.map((file) => path.relative(root, file)), coverage: "observed", description: rule } }],
  });
  const stored = result(files);
  stored.diagnostics = names.map((file) => createDiagnostic({ ruleId: "QUALITY-001", capability: "quality",
    provider: { id: "eslint" }, message: file, location: { file } }));
  const previous = { groups: new Map([["client", stored]]), changed: new Set(names.slice(0, 2)) };
  return { root, files, result, previous, stored };
}

it("replaces changed and dependent findings while keeping the observed scope", async () => {
  const { root, files, result, previous, stored } = fixture();
  const run = vi.fn((paths: string[]) => Promise.resolve(result(paths)));
  const updated = await lintChangedFiles(root, files, "client", previous, run);
  expect(run.mock.calls).toEqual([[files.slice(0, 2)]]);
  expect(updated.diagnostics).toEqual([stored.diagnostics[2]]);
  expect(updated.execution).toEqual(stored.execution);
});

it("repeats the complete lint group when evidence changes", async () => {
  const { root, files, result, previous } = fixture();
  const run = vi.fn((paths: string[]) => Promise.resolve(result(paths, "fallback")));
  expect(await lintChangedFiles(root, files, "client", previous, run)).toEqual(result(files, "fallback"));
  expect(run.mock.calls).toEqual([[files.slice(0, 2)], [files]]);
});
