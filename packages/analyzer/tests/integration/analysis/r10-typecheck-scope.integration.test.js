/*
 * @scenario-id repoatlas-analyzer-analysis-r10-typecheck-scope
 * @targets package:analyzer
 * @scenario does not use observer ignores to hide TypeScript files outside their own project contract
 * @flow Read a configured repository → run analyzer stages → inspect diagnostics and execution evidence.
 * @expect The analyzer reports the verified result: does not use observer ignores to hide TypeScript files outside their own project contract
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { linkConsumerTypeScript } from "../../../../../scripts/acceptance/fixtures/typescript.mjs";
import { runWorkspaceTypecheck } from "../../../src/infrastructure/typescript/workspace-typecheck.js";

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-r10-ts-scope-"));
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

it("does not use observer ignores to hide TypeScript files outside their own project contract", () => {
  const { root, inventory, config } = fixture();
  const result = runWorkspaceTypecheck(root, config, inventory, 30_000);
  expect(result.errors).toEqual(expect.arrayContaining([expect.objectContaining({ stage: "typecheck", message: expect.stringContaining("pkg/extra.ts") })]));
  expect(result.records).toEqual(expect.arrayContaining([expect.objectContaining({ status: "unknown", scope: expect.objectContaining({ paths: ["pkg/extra.ts"] }) })]));
});

it("keeps an omitted TypeScript project explicitly not-selected", () => {
  const { root, inventory, config } = fixture();
  const result = runWorkspaceTypecheck(root, config, inventory, 30_000, new Set(["$root"]));
  expect(result.errors).toEqual([]);
  expect(result.records).toEqual([expect.objectContaining({ status: "not-selected", scope: expect.objectContaining({ paths: [] }) })]);
});
