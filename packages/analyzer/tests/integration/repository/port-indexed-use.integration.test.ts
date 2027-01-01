/*
 * @scenario-id monoatlas-analyzer-port-indexed-use
 * @targets package:analyzer
 * @scenario Recognize production calls on indexed and forwarded port operations.
 * @flow Resolve a workspace port, pass it through a component and inspect use evidence.
 * @expect Only a reachable call on an owned operation establishes production use.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, expect, it } from "vitest";

import { createResolverContext } from "#src/features/repository/application/resolver-context.js";
import { collectPortAdapterFacts } from "#src/features/repository/composition/operations/typescript.js";
import { createWorkspaceResolver } from "#src/features/repository/composition/operations/workspace.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function observed(body: string, port = "export interface Source { clear(): void; openFolder(): void }", accessor?: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "port-indexed-use-"));
  roots.push(root);
  const base = "src/features/log";
  const files = [`${base}/application/ports/source.ts`, `${base}/ui/view.tsx`];
  const sources = [[files[0], port], [files[1], body]];
  if (accessor) sources.push([`${base}/ui/use-source.ts`, accessor]);
  for (const [file, text] of sources) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  const nodes = [
    { owner: "log", nodeId: "feature.application", path: `${base}/application`, role: "application" },
    { owner: "log", nodeId: "feature.ports-dir", path: `${base}/application/ports`, role: "application" },
    { owner: "log", nodeId: "feature.ui", path: `${base}/ui`, role: "ui" },
  ];
  const graph = collectPortAdapterFacts({ root, references: { nodes }, files: sources.map(([file]) => file) });
  return graph.uses.filter((use) => use.kind === "invocation" && use.status === "observed");
}

it("recognizes bounded calls on conditional aliases of the same owned port", () => {
  const prefix = 'import type { Source } from "../application/ports/source.js";';
  const body = `${prefix}
    function View({ source: initialSource, alternateSource }: { source: Source; alternateSource?: Source }) {
      const source = (true ? initialSource : alternateSource) ?? initialSource;
      function run(action: "openFolder" | "clear") { source[action](); }
    }`;
  expect(observed(body)).toHaveLength(1);
  expect(observed(body.replace("source[action]()", "source.clear()"))).toHaveLength(1);
  expect(observed(body.replace("source[action]()", "source.clear"))).toHaveLength(0);
  expect(observed(body.replace("source[action]()", "source.other()"))).toHaveLength(0);
  expect(observed(body.replace('"openFolder" | "clear"', 'string'))).toHaveLength(0);
  expect(observed(body.replace('source[action]()', 'source[action]'))).toHaveLength(0);
  expect(observed(body.replace('function run(action:', 'function run(source: { clear(): void }, action:'))).toHaveLength(0);
});

it("recognizes selected callable members of a named port declared with Pick", () => {
  const port = `interface Bridge { clear(): void; openFolder(): void; label: string }
    export type Source = Pick<Bridge, "clear" | "label"> & { state: string }`;
  const view = `import type { Source } from "../application/ports/source.js";
    export function View(source: Source) { source.clear(); }`;
  expect(observed(view, port)).toHaveLength(1);
  expect(observed(view.replace("clear()", "openFolder()"), port)).toHaveLength(0);
  expect(observed(view.replace("clear()", "label()"), port)).toHaveLength(0);
  expect(observed(view.replace("clear()", "clear"), port)).toHaveLength(0);
  expect(observed(view, `type Pick<T, K> = { label: string }; ${port}`)).toHaveLength(0);
});

it("follows a same-owner accessor's declared result to a port invocation", () => {
  const port = `interface Bridge { clear(): void; openFolder(): void }
    export type Source = Pick<Bridge, "clear">`;
  const accessor = `import type { Source } from "../application/ports/source.js";
    declare const state: { source: Source };
    export function useSource(): Source { return state.source; }`;
  const view = `import { useSource } from "./use-source.js";
    export function View() { const source = useSource(); source.clear(); }`;
  expect(observed(view, port, accessor)).toHaveLength(1);
  expect(observed(view.replace("const source = useSource(); source.clear()", "useSource().clear()"), port, accessor)).toHaveLength(1);
  expect(observed(view.replace("source.clear()", "source.clear"), port, accessor)).toHaveLength(0);
  expect(observed(view.replace("View()", "View(useSource: () => { clear(): void })"), port, accessor)).toHaveLength(0);
  expect(observed(view, port, accessor.replace("(): Source", "(): { clear(): void }"))).toHaveLength(0);
  expect(observed(view, port, accessor.replace("useSource(): Source", "useSource<Source>(): Source"))).toHaveLength(0);
});

it("follows a port destructured from a parameter with an explicit field", () => {
  const port = `interface Bridge { clear(): void }
    export type Source = Pick<Bridge, "clear">`;
  const view = `import type { Source } from "../application/ports/source.js";
    type Resources = { source: Source };
    export function View(resources: Resources) {
      const { source: selected } = resources;
      selected.clear();
    }`;
  expect(observed(view, port)).toHaveLength(1);
  expect(observed(view.replace("selected.clear()", "selected.clear"), port)).toHaveLength(0);
  expect(observed(view.replace("{ source: Source }", "{ source: { clear(): void } }"), port)).toHaveLength(0);
  expect(observed(view.replace("= resources;", "= { source: { clear() {} } };"), port)).toHaveLength(0);
  expect(observed(view.replace("const { source: selected }", "let { source: selected }"), port)).toHaveLength(0);
  expect(observed(view.replace("const { source: selected }", "const { source: selected = { clear() {} } }"), port)).toHaveLength(0);
});

it("follows a typed port through resolved JSX props and spread into a consumer", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "port-jsx-use-"));
  roots.push(root);
  const base = "src/features/catalog";
  const sources: Record<string, string> = {
    [`${base}/application/ports/share.ts`]: "export interface Share { preview(): void }",
    [`${base}/composition/page.tsx`]: `import type { Share } from "../application/ports/share.js";
      import { Preview } from "../../../package/preview.js";
      declare const port: Share;
      export function Page() { return <Preview port={port} />; }`,
    "src/package/preview.tsx": `export function Preview(props: { port: unknown }) { return <Content {...props} />; }
      function Content({ port }: { port: { preview(): void } }) { port.preview(); return null; }`,
  };
  for (const [file, text] of Object.entries(sources)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  const nodes = [
    { owner: "catalog", nodeId: "feature.application", path: `${base}/application`, role: "application" },
    { owner: "catalog", nodeId: "feature.ports-dir", path: `${base}/application/ports`, role: "application" },
    { owner: "catalog", nodeId: "feature.composition", path: `${base}/composition`, role: "composition" },
  ];
  const collect = () => collectPortAdapterFacts({ root, references: { nodes }, files: Object.keys(sources).slice(0, 2) })
    .uses.filter((use) => use.kind === "invocation" && use.status === "observed");
  expect(collect()).toHaveLength(1);
  const consumer = path.join(root, "src/package/preview.tsx");
  fs.writeFileSync(consumer, sources["src/package/preview.tsx"].replace("port.preview()", "port.preview"));
  expect(collect()).toHaveLength(0);
  fs.writeFileSync(consumer, sources["src/package/preview.tsx"].replace("port.preview(); return null;", "function other(port: { preview(): void }) { port.preview(); } return null;"));
  expect(collect()).toHaveLength(0);
  fs.writeFileSync(consumer, sources["src/package/preview.tsx"].replace("<Content {...props} />", "<Content port={{ preview() {} }} />"));
  expect(collect()).toHaveLength(0);
});
it("resolves indexed port members through the workspace package and JSX re-exports", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "port-workspace-jsx-")); roots.push(root);
  const appManifest = { name: "@shop/web", version: "1.0.0", dependencies: { "@shop/online": "file:../packages/online" } };
  const pkgManifest = { name: "@shop/online", version: "1.0.0", type: "module", exports: { ".": "./src/index.ts" } };
  const base = "web/src/features/catalog";
  const sources: Record<string, string> = {
    "web/package.json": JSON.stringify(appManifest), "packages/online/package.json": JSON.stringify(pkgManifest),
    [`${base}/application/ports/share.ts`]: `import type { SharePort } from "@shop/online"; export interface CatalogSharePort { preview: SharePort["preview"]; title: string; unresolved: MissingType }`,
    [`${base}/composition/page.tsx`]: `import type { CatalogSharePort } from "../application/ports/share.js"; import { Preview } from "@shop/online";
      declare const port: CatalogSharePort; export function Page() { return <Preview port={port} />; }`,
    "packages/online/src/index.ts": `export { Preview } from "./preview.js"; export type { SharePort } from "./share-port.js";`,
    "packages/online/src/share-port.ts": `export interface SharePort { preview(): void }`,
    "packages/online/src/preview.tsx": `export function Preview(props: { port: unknown }) { return <Content {...props} />; }
      function Content({ port }: { port: { preview(): void } }) { port.preview(); return null; }`,
  };
  for (const [file, text] of Object.entries(sources)) { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); }
  fs.mkdirSync(path.join(root, "node_modules/@shop"), { recursive: true });
  fs.symlinkSync(path.join(root, "packages/online"), path.join(root, "node_modules/@shop/online"), "dir");
  const node = (id: string, dir: string, manifest: typeof appManifest | typeof pkgManifest) => ({ id, workspaceId: id, root: dir,
    manifestPath: `${dir}/package.json`, manifest, managed: true, owner: null, packagePolicy: null });
  const inventory = { root, nodes: [node("web", "web", appManifest), node("online", "packages/online", pkgManifest)], files: [], issues: [], excluded: [],
    apiVersion: "monoatlas.workspace-inventory/v1" as const, manager: { name: "npm", declaration: null, lockfiles: [] } };
  const resolver = createWorkspaceResolver({ root, inventory, resolverContext: createResolverContext() });
  const nodes = [
    { owner: "catalog", nodeId: "feature.application", path: `${base}/application`, role: "application" },
    { owner: "catalog", nodeId: "feature.ports-dir", path: `${base}/application/ports`, role: "application" },
    { owner: "catalog", nodeId: "feature.composition", path: `${base}/composition`, role: "composition" },
  ];
  const files = [`${base}/application/ports/share.ts`, `${base}/composition/page.tsx`];
  const collect = () => collectPortAdapterFacts({ root, references: { nodes }, files, resolveTypeSpecifier: resolver.resolve }).uses;
  expect(collect()).toContainEqual(expect.objectContaining({ kind: "invocation", status: "observed", context: "production", site: expect.objectContaining({ file: "packages/online/src/preview.tsx" }) }));
  fs.writeFileSync(path.join(root, "packages/online/src/preview.tsx"), sources["packages/online/src/preview.tsx"].replace("port.preview()", "port.title()"));
  expect(collect().filter((use) => use.kind === "invocation")).toHaveLength(0);
  fs.writeFileSync(path.join(root, "packages/online/src/preview.tsx"), sources["packages/online/src/preview.tsx"].replace("port.preview()", "port.unresolved()"));
  expect(collect()).toContainEqual(expect.objectContaining({ kind: "invocation", status: "unknown" }));
  fs.writeFileSync(path.join(root, "packages/online/src/preview.test.tsx"), sources["packages/online/src/preview.tsx"]);
  fs.writeFileSync(path.join(root, "packages/online/src/index.ts"), sources["packages/online/src/index.ts"].replace("./preview.js", "./preview.test.js"));
  expect(collect()).toContainEqual(expect.objectContaining({ kind: "invocation", status: "observed", context: "test" }));
  expect(collect().filter((use) => use.kind === "invocation" && use.context === "production")).toHaveLength(0);
  fs.writeFileSync(path.join(root, files[1]), sources[files[1]].replace('import { Preview } from "@shop/online"', 'import { Preview } from "@shop/missing"'));
  expect(collect()).toContainEqual(expect.objectContaining({ kind: "forwarding", status: "unknown" }));
});
