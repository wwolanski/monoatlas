import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { observeAgentContextSources } from "#src/infrastructure/repository/agent-context-observation.js";

const roots = [];

function repository(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-agent-context-"));
  roots.push(root);
  for (const [filename, source] of Object.entries(files)) {
    const absolute = path.join(root, filename);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, source);
  }
  return root;
}

function observe(root, target, symbol, testPaths = []) {
  const sourceFiles = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (/\.[cm]?[jt]sx?$/i.test(entry.name)) sourceFiles.push({ path: path.relative(root, absolute).split(path.sep).join("/"), host: "node" });
    }
  };
  visit(root);
  const resolver = ({ path: importer, specifier }) => {
    const base = path.resolve(root, path.dirname(importer), specifier);
    const withoutJsSuffix = base.replace(/\.js$/, "");
    const candidates = [base, withoutJsSuffix, ...[".ts", ".tsx", ".js", ".mjs"].map((extension) => `${withoutJsSuffix}${extension}`), ...["index.ts", "index.js"].map((entry) => path.join(withoutJsSuffix, entry))];
    const targetPath = candidates.find((candidate) => fs.existsSync(candidate));
    return targetPath ? { status: "resolved", target: targetPath } : { status: "unresolved" };
  };
  return observeAgentContextSources({ root, target, symbol, files: sourceFiles, resolve: resolver, tests: testPaths });
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("observeAgentContextSources", () => {
  it("resolves JavaScript extension imports to TypeScript declarations and tracks the imported name", () => {
    const root = repository({
      "server/src/modules/library/application/ports/catalog-sync.types.ts": "export interface CatalogSyncStore { page(): void }\n",
      "server/src/modules/library/application/ports/catalog-sync.ts": "export type { CatalogSyncStore } from './catalog-sync.types.js';\n",
      "server/src/modules/library/application/catalog-sync-service.ts": "import type { CatalogSyncStore } from './ports/catalog-sync.js';\nexport function createCatalogSyncService(store: CatalogSyncStore) {}\n",
      "server/tests/catalog-sync-service.unit.test.ts": "import { CatalogSyncStore } from '../src/modules/library/application/ports/catalog-sync.types.js';\n",
    });

    const result = observe(root, "server/src/modules/library/application/ports/catalog-sync.types.ts", "CatalogSyncStore",
      ["server/tests/catalog-sync-service.unit.test.ts"]);

    expect(result.declarations).toEqual([expect.objectContaining({ name: "CatalogSyncStore", path: "server/src/modules/library/application/ports/catalog-sync.types.ts", line: 1, kind: "interface" })]);
    expect(result.importers).toEqual(expect.arrayContaining([expect.objectContaining({ path: "server/src/modules/library/application/catalog-sync-service.ts", importedName: "CatalogSyncStore", evidence: "named-import" })]));
    expect(result.tests).toEqual([expect.objectContaining({ path: "server/tests/catalog-sync-service.unit.test.ts", evidence: "named-import" })]);
  });

  it("keeps similarly named and module-only imports distinct from a named symbol use", () => {
    const root = repository({
      "src/port.ts": "export interface StorePort {}\nexport interface OtherPort {}\n",
      "src/consumer.ts": "import { OtherPort } from './port.js';\n",
      "src/module-consumer.ts": "import * as Ports from './port.js';\nvoid Ports;\n",
    });

    const result = observe(root, "src/port.ts", "StorePort");

    expect(result.importers).toEqual([]);
  });

  it("returns every declaration in a path query with its source location", () => {
    const root = repository({ "src/store.ts": "export interface FirstStore {}\nexport type SecondStore = string;\n" });
    const result = observe(root, "src/store.ts");
    expect(result.declarations).toEqual([
      expect.objectContaining({ name: "FirstStore", line: 1 }),
      expect.objectContaining({ name: "SecondStore", line: 2 }),
    ]);
  });

  it("restricts an exact symbol to the requested file before finding imports", () => {
    const root = repository({
      "src/first.ts": "export interface Store {}",
      "src/second.ts": "export interface Store {}",
      "src/consumer.ts": "import type { Store } from './first.js';",
    });

    expect(observe(root, "src/first.ts", "Store").importers.map(({ path }) => path)).toEqual(["src/consumer.ts"]);
    expect(observe(root, "src/consumer.ts", "Store").declarations).toEqual([]);
  });

  it("follows renamed re-exports and reports the re-export facade separately", () => {
    const root = repository({
      "src/source.ts": "export interface OriginalStore {}\n",
      "src/index.ts": "export { OriginalStore as PublicStore } from './source.js';\n",
      "src/consumer.ts": "import { PublicStore } from './index.js';\n",
    });

    const result = observe(root, "src/source.ts", "OriginalStore");

    expect(result.importers).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "src/index.ts", evidence: "reexport", exportedName: "PublicStore" }),
      expect.objectContaining({ path: "src/consumer.ts", evidence: "named-import", importedName: "PublicStore" }),
    ]));
  });

  it("maps default imports and namespace member accesses to their declarations", () => {
    const root = repository({
      "src/model.ts": "export default class MainModel {}\nexport namespace Models { export interface Item {} }\n",
      "src/consumer.ts": "import MainModel, * as Model from './model.js';\nvoid Model.Models.Item;\n",
    });

    const defaultResult = observe(root, "src/model.ts", "MainModel");
    const qualifiedResult = observe(root, "src/model.ts", "Models.Item");

    expect(defaultResult.importers).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "src/consumer.ts", kind: "default-import", importedName: "default" }),
    ]));
    expect(qualifiedResult.declarations).toEqual([expect.objectContaining({ qualifiedName: "Models.Item", exported: true })]);
    expect(qualifiedResult.importers).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "src/consumer.ts", kind: "namespace-import", evidence: "namespace-member-access" }),
    ]));
  });

  it("follows an imported binding through a separate default export into a namespace type reference", () => {
    const root = repository({
      "src/model.ts": "export class Store {}",
      "src/index.ts": "import { Store as Local } from './model.js'; export default Local;",
      "src/use.ts": "import type * as Types from './index.js'; type Value = Types.default;",
    });
    expect(observe(root, "src/model.ts", "Store").importers).toContainEqual(expect.objectContaining({
      path: "src/use.ts", evidence: "namespace-member-access",
    }));
  });

  it("does not treat an unused namespace import as a reference to every symbol in the file", () => {
    const root = repository({
      "src/model.ts": "export interface Store {}\nexport interface Other {}\n",
      "src/consumer.ts": "import * as Model from './model.js';\nvoid Model;\n",
    });

    const result = observe(root, "src/model.ts", "Store");

    expect(result.importers).toEqual([]);
  });

  it("includes side-effect imports for a path query and keeps private declarations unsupported", () => {
    const root = repository({
      "src/setup.ts": "initialize();\n",
      "src/consumer.ts": "import './setup.js';\n",
      "src/private.ts": "interface InternalStore {}\n",
      "src/private-consumer.ts": "import { InternalStore } from './private.js';\n",
    });

    const pathResult = observe(root, "src/setup.ts");
    const privateResult = observe(root, "src/private.ts", "InternalStore");

    expect(pathResult.importers).toEqual([expect.objectContaining({ path: "src/consumer.ts", evidence: "side-effect-import" })]);
    expect(privateResult.importers).toEqual([]);
    expect(privateResult.limitations).toEqual(expect.arrayContaining([expect.objectContaining({ code: "private-declaration" })]));
  });

  it("retains known source targets when a host artifact is missing and observes each inventory host", () => {
    const root = repository({
      "src/store.ts": "export interface Store {}\n",
      "src/consumer.ts": "import type { Store } from './store.js';\n",
    });
    const files = [
      { path: "src/store.ts", hosts: ["browser"] },
      { path: "src/consumer.ts", hosts: ["browser", "node"] },
    ];
    const hosts = [];
    const resolve = ({ path: importer, host }) => {
      hosts.push(host);
      if (importer === "src/consumer.ts") return {
        status: "missing-artifact",
        target: "src/dist/store.d.ts",
        sourceTarget: "src/store.ts",
      };
      return { status: "resolved", target: "src/store.ts" };
    };

    const result = observeAgentContextSources({ root, target: "src/store.ts", symbol: "Store", files, resolve });

    expect(result.importers).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "src/consumer.ts", host: "browser", resolutionStatus: "missing-artifact" }),
      expect.objectContaining({ path: "src/consumer.ts", host: "node", resolutionStatus: "missing-artifact" }),
    ]));
    expect(hosts).toEqual(expect.arrayContaining(["browser", "node"]));
  });
});
