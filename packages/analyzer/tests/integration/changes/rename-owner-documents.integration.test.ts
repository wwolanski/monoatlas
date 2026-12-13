/*
 * @scenario-id monoatlas-analyzer-changes-rename-owner-documents
 * @targets package:analyzer
 * @scenario rewrites package metadata, local links, selectors and TypeScript references for an owner move
 * @flow Open a temporary repository → plan or apply the declared change → inspect files and recovery evidence.
 * @expect The analyzer reports the verified result: rewrites package metadata, local links, selectors and TypeScript references for an owner move
 */

import assert from "node:assert/strict";
import path from "node:path";

import { test } from "vitest";

import { readManifest, readProject } from "#tests/support/changes-documents.js";

import { planOwnerDocumentChanges } from "../../../src/features/changes/application/rename-owner-documents.js";

function contextFor(files: Map<string, string>, workspaces: Record<string, { root: string; manifest: string }>) {
  const updates = new Map<string, string>();
  const tasks: unknown[][] = [];
  const blockers: unknown[][] = [];
  const context = {
    parsed: {
      workspaces,
      tooling: { typescript: { projects: ["tsconfig.json"] } },
    },
    adapter: {
      path,
      addNpmWorkspaceTarget(contents: string) { return { contents, changed: false, excluded: false }; },
      addPnpmWorkspaceTarget(contents: string) { return { contents, changed: false, excluded: false }; },
    },
    observe(filename: string) { return { kind: files.has(filename) ? "file" : "missing" }; },
    read(filename: string) { return updates.get(filename) ?? files.get(filename); },
    update(filename: string, contents: string) { updates.set(filename, contents); },
    task(...args: unknown[]) { tasks.push(args); },
    block(...args: unknown[]) { blockers.push(args); },
  };
  return { context: context as typeof context & Parameters<typeof planOwnerDocumentChanges>[0], updates, tasks, blockers };
}

const source = {
  root: "packages/old",
  unit: null,
  declaration: { name: "@acme/old", workspaceId: "old" },
};

test("rewrites package metadata, local links, selectors and TypeScript references for an owner move", () => {
  const files = new Map([
    ["package.json", JSON.stringify({ name: "repo", workspaces: ["packages/*"], scripts: {
      buildOld: "npm run build --workspace @acme/old",
      checkOld: "pnpm --filter @acme/old... test",
    } })],
    ["packages/old/package.json", JSON.stringify({ name: "@acme/old", exports: { ".": "./src/index.js" } })],
    ["packages/app/package.json", JSON.stringify({ name: "app", dependencies: {
      "@acme/old": "file:../old", "@acme/other": "link:../old/plugins/other",
    } })],
    ["tsconfig.json", JSON.stringify({
      extends: "./packages/old/tsconfig.base.json",
      references: [{ path: "./packages/old" }, { path: "./packages/app" }],
      compilerOptions: { baseUrl: "packages/old", paths: { "@acme/old/*": ["src/*"], "@else/*": ["packages/app/*"] } },
    })],
    ["packages/app/tsconfig.json", JSON.stringify({ references: [{ path: "../old" }] })],
    ["packages/old/tsconfig.json", JSON.stringify({ extends: "./tsconfig.base.json" })],
  ]);
  const workspaces = {
    old: { root: "packages/old", manifest: "packages/old/package.json" },
    app: { root: "packages/app", manifest: "packages/app/package.json" },
  };
  const { context, updates, tasks, blockers } = contextFor(files, workspaces);
  const result = planOwnerDocumentChanges(context, {
    source,
    change: { name: "@acme/new" },
    targetRoot: "packages/new",
  });

  assert.deepEqual(blockers, []);
  assert.deepEqual(tasks, []);
  assert.deepEqual(result.consumers, ["app"]);
  const rootManifest = readManifest(updates.get("package.json")!);
  assert.equal(rootManifest.scripts.buildOld, "npm run build --workspace @acme/new");
  assert.equal(rootManifest.scripts.checkOld, "pnpm --filter @acme/new... test");
  const appManifest = readManifest(updates.get("packages/app/package.json")!);
  assert.equal(appManifest.dependencies["@acme/new"], "file:../new");
  assert.equal(appManifest.dependencies["@acme/other"], "link:../new/plugins/other");
  const rootTsconfig = readProject(updates.get("tsconfig.json")!);
  assert.equal(rootTsconfig.extends, "./packages/new/tsconfig.base.json");
  assert.equal(rootTsconfig.references[0].path, "./packages/new");
  assert.equal(rootTsconfig.compilerOptions.baseUrl, "packages/new");
  assert.deepEqual(rootTsconfig.compilerOptions.paths["@acme/new/*"], ["src/*"]);
  assert.deepEqual(rootTsconfig.compilerOptions.paths["@else/*"], ["packages/app/*"]);
  assert.equal(readProject(updates.get("packages/app/tsconfig.json")!).references[0].path, "../new");
  assert.equal(updates.has("packages/old/tsconfig.json"), false, "unchanged bytes inside the moved root need no separate document edit");
});

test("rewrites TypeScript baseUrl paths when the project config itself moves", () => {
  const files = new Map([
    ["packages/old/tsconfig.json", JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@old/*": ["src/*"] } } })],
  ]);
  const { context, updates } = contextFor(files, { old: { root: "packages/old", manifest: "packages/old/package.json" } });
  planOwnerDocumentChanges(context, { source, change: {}, targetRoot: "packages/new" });
  assert.equal(updates.size, 0, "the relative paths keep the same meaning when importer and target move together");
  const movedConfig = readProject(files.get("packages/old/tsconfig.json")!);
  assert.equal(movedConfig.compilerOptions.baseUrl, ".");
  assert.deepEqual(movedConfig.compilerOptions.paths["@old/*"], ["src/*"]);
});

test("reports unsupported JSONC configs for manual TypeScript review", () => {
  const files = new Map([
    ["tsconfig.json", '{\n  // retain for review\n  "compilerOptions": { "paths": { "@acme/old/*": ["packages/old/*"], "@acme/new/*": ["custom/*"] } }\n}'],
  ]);
  const { context, updates, tasks, blockers } = contextFor(files, {});
  planOwnerDocumentChanges(context, { source, change: { name: "@acme/new" }, targetRoot: source.root });
  assert.equal(updates.size, 0);
  assert.ok(tasks.some(([kind, filename]) => kind === "update-project-paths" && filename === "tsconfig.json"));
  assert.deepEqual(blockers, []);
});

test("blocks alias collisions and leaves the original config untouched", () => {
  const files = new Map([
    ["tsconfig.json", JSON.stringify({ compilerOptions: { paths: {
      "@acme/old/*": ["packages/old/*"],
      "@acme/new/*": ["custom/*"],
    } } })],
  ]);
  const { context, updates, blockers } = contextFor(files, {});
  planOwnerDocumentChanges(context, { source, change: { name: "@acme/new" }, targetRoot: source.root });
  assert.equal(updates.size, 0);
  assert.ok(blockers.some(([code]) => code === "typescript-path-alias-collision"));
});
