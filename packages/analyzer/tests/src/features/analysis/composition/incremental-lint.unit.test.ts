import path from "node:path";

import { expect, it, vi } from "vitest";

import { includeContextPeers, includeDependentFiles, lintChangedFiles } from "#src/features/analysis/composition/incremental-lint.js";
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

it("invalidates transitive consumers of a changed wrapper or re-export in either graph order", () => {
  const edges: [string, string[]][] = [
    ["view.ts", ["barrel.ts"]], ["barrel.ts", ["wrapper.ts"]], ["wrapper.ts", ["selector.ts"]],
    ["cycle.ts", ["view.ts"]], ["view.ts", ["barrel.ts", "cycle.ts"]], ["other.ts", []],
  ];
  for (const order of [edges, [...edges].reverse()]) {
    for (const changedFile of ["selector.ts", "wrapper.ts", "barrel.ts"]) {
      const changed = new Set([changedFile]);
      includeDependentFiles(changed, new Map(order));
      expect(changed.has("view.ts")).toBe(true);
      expect(changed.has("other.ts")).toBe(false);
    }
  }
});

it("invalidates context consumers when their sibling provider or its workspace hook changes", () => {
  const graph = new Map<string, string[]>([
    ["provider.tsx", ["context.ts", "workspace.ts", "utility.ts"]],
    ["binding.ts", ["context.ts"]], ["view.tsx", ["binding.ts"]],
    ["unrelated.ts", ["utility.ts"]], ["other.ts", []],
  ]);
  for (const edited of ["workspace.ts", "provider.tsx", "context.ts"]) {
    const changed = new Set([edited]);
    includeContextPeers(changed, graph, (file) => file === "context.ts");
    expect(changed).toEqual(new Set([edited, ...["provider.tsx", "binding.ts", "view.tsx"].filter((file) => file !== edited)]));
    expect(changed.has("unrelated.ts")).toBe(false);
    expect(changed.has("other.ts")).toBe(false);
  }
  const unrelated = new Set(["other.ts"]);
  includeContextPeers(unrelated, graph, (file) => file === "context.ts");
  expect(unrelated).toEqual(new Set(["other.ts"]));
});
