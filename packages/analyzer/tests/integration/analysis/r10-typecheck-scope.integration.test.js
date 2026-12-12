/*
 * @scenario-id monoatlas-analyzer-analysis-r10-typecheck-scope
 * @targets package:analyzer
 * @scenario excludes ignored TypeScript files from uncovered scope but preserves explicit project membership
 * @flow Read a configured repository → run analyzer stages → inspect diagnostics and execution evidence.
 * @expect Ignored files do not create uncovered scope, while files explicitly selected by a project are typechecked.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, expect, it } from "vitest";

import { linkConsumerTypeScript } from "../../../../../scripts/acceptance/fixtures/typescript.mjs";
import { runWorkspaceTypecheck } from "../../../src/features/analysis/infrastructure/adapters/out/typescript/workspace-typecheck.js";

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-r10-ts-scope-"));
  roots.push(root);
  linkConsumerTypeScript(root);
  fs.mkdirSync(path.join(root, "pkg/src"), { recursive: true });
  fs.writeFileSync(path.join(root, "pkg/src/index.ts"), "export const value = 1;\n");
  fs.writeFileSync(path.join(root, "pkg/extra.ts"), "export const unassigned = 2;\n");
  fs.writeFileSync(path.join(root, "pkg/tsconfig.json"), JSON.stringify({ compilerOptions: { skipLibCheck: true }, include: ["src/**/*.ts"] }));
  const inventory = { nodes: [{ id: "pkg", workspaceId: "pkg", root: "pkg", managed: true,
    owner: { kind: "package", packageId: "pkg", workspaceId: "pkg" } }],
    files: [{ path: "pkg/src/index.ts", workspaceId: "pkg" }],
    excluded: [{ path: "pkg/extra.ts", workspaceId: "pkg", reason: "configured-ignore" }] };
  const config = { tooling: { tools: { typecheck: { enabled: true, projects: ["pkg/tsconfig.json"] } }, rules: {} } };
  return { root, inventory, config };
}

it("does not report configured-ignore TypeScript files outside explicit projects", () => {
  const { root, inventory, config } = fixture();
  const result = runWorkspaceTypecheck(root, config, inventory, 30_000);
  expect(result.errors).toEqual([]);
  expect(result.records).toEqual(expect.arrayContaining([expect.objectContaining({ status: "completed", scope: expect.objectContaining({ paths: ["pkg/src/index.ts"] }) })]));
  expect(result.records).not.toEqual(expect.arrayContaining([expect.objectContaining({ status: "unknown", scope: expect.objectContaining({ paths: ["pkg/extra.ts"] }) })]));
});

it("still typechecks ignored files explicitly selected by a configured project", () => {
  const { root, inventory, config } = fixture();
  fs.writeFileSync(path.join(root, "pkg/tsconfig.json"), JSON.stringify({ compilerOptions: { skipLibCheck: true }, files: ["src/index.ts", "extra.ts"] }));
  fs.writeFileSync(path.join(root, "pkg/extra.ts"), "const checked: string = 42;\nexport { checked };\n");

  const result = runWorkspaceTypecheck(root, config, inventory, 30_000);

  expect(result.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({ ruleId: "TYPECHECK-001",
    location: expect.objectContaining({ file: "pkg/extra.ts" }), evidence: expect.objectContaining({ code: 2322 }) })]));
  expect(result.records).toEqual(expect.arrayContaining([expect.objectContaining({ status: "completed",
    scope: expect.objectContaining({ paths: ["pkg/extra.ts", "pkg/src/index.ts"] }) })]));
});

it("keeps an omitted TypeScript project explicitly not-selected", () => {
  const { root, inventory, config } = fixture();
  const result = runWorkspaceTypecheck(root, config, inventory, 30_000, new Set(["$root"]));
  expect(result.errors).toEqual([]);
  expect(result.records).toEqual([expect.objectContaining({ status: "not-selected", scope: expect.objectContaining({ paths: [] }) })]);
});
