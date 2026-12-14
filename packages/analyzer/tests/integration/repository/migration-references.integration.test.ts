/*
 * @scenario-id monoatlas-analyzer-repository-migration-references
 * @targets package:analyzer
 * @scenario observes incoming TypeScript aliases distinct from the configured source alias
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: observes incoming TypeScript aliases distinct from the configured source alias
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { dependencyLiterals, observeArchitectureChange } from "#src/features/changes/infrastructure/repository/change-observation.js";
import { planMigrationReferences } from "#src/features/changes/infrastructure/repository/migration-references.js";

function observeFixtureArchitectureChange(root: string, settings: {
  root: string; paths: { source: string; tests: null; packages: null }; rules: object; alias: string; testing: { roots: never[] };
}, comparison: Parameters<typeof observeArchitectureChange>[2]) {
  return observeArchitectureChange(root, settings as typeof settings & Parameters<typeof observeArchitectureChange>[1], comparison);
}

function migrationObservation(observation: ReturnType<typeof observeArchitectureChange>) {
  const { imports } = observation;
  if (!imports.every((edge): edge is typeof edge & { specifier: string } => typeof edge.specifier === "string")) {
    throw new TypeError("Expected a literal specifier for each migration reference");
  }
  return { ...observation, imports };
}

const roots: string[] = [];
function setup(files: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-migration-refs-"));
  roots.push(root);
  for (const [file, contents] of Object.entries(files)) {
    const absolute = path.join(root, file);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, contents);
  }
  const config = { root, alias: "@", paths: { source: "src" } };
  const entries: { path: string; kind: "file" | "directory" }[] = [];
  function walk(dir = "src") {
    const absolute = path.join(root, dir);
    if (!fs.existsSync(absolute)) return;
    for (const item of fs.readdirSync(absolute, { withFileTypes: true })) {
      const relative = `${dir}/${item.name}`;
      if (item.isDirectory()) {
        entries.push({ path: relative, kind: "directory" });
        walk(relative);
      } else entries.push({ path: relative, kind: "file" });
    }
  }
  walk();
  return { root, config, entries };
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("planMigrationReferences", () => {
  it("observes incoming TypeScript aliases distinct from the configured source alias", () => {
    const { root, config } = setup({
      "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@admin/*": ["./src/*"] } } }),
      "src/features/orders/api.ts": "export const api = 1;\n",
      "src/shared/consumer.ts": 'import { api } from "@admin/features/orders/api.js";\n',
    });
    const observation = observeFixtureArchitectureChange(root, { ...config, alias: "@client/src",
      paths: { source: "src", packages: null, tests: null }, testing: { roots: [] }, rules: {},
    }, { scope: { path: "src/features/orders" }, requirements: [], boundaries: [] });

    expect(observation.imports).toContainEqual(expect.objectContaining({
      path: "src/shared/consumer.ts", specifier: "@admin/features/orders/api.js",
      target: "src/features/orders/api.ts", status: "resolved",
    }));
  });

  it("never rewrites a TypeScript alias using another application's tooling alias", () => {
    const importer = "src/app/main.ts";
    const original = 'import { api } from "@admin/features/orders/api.js";\n';
    const { root, config, entries } = setup({
      "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@admin/*": ["./src/*"] } } }),
      "src/features/orders/api.ts": "export const api = 1;\n",
      [importer]: original,
    });
    config.alias = "@client/src";
    const observation = { entries, imports: dependencyLiterals(importer, original).dependencies.map((dependency) => ({ path: importer, ...dependency })) };
    const movedImporter = planMigrationReferences({ root, config, observation,
      moves: [{ from: importer, to: "src/app/bootstrap/main.ts" }] });
    expect(movedImporter.blockers).toEqual([]);
    expect(movedImporter.updates).toEqual([]);

    const movedTarget = planMigrationReferences({ root, config, observation,
      moves: [{ from: "src/features/orders/api.ts", to: "src/features/orders/data/api.ts" }] });
    expect(movedTarget.blockers).toEqual([]);
    expect(movedTarget.updates).toMatchObject([{ path: importer,
      contents: 'import { api } from "@admin/features/orders/data/api.js";\n' }]);
  });

  it.each([
    "import { api }",
    "import type { Api }",
    "import * as api",
    "import defaultApi, { api }",
  ])("rewrites mixed %s and unshadowed require references", (clause) => {
    const importer = "src/app/main.ts";
    const specifier = "@/features/orders/api.js";
    const contents = `${clause} from '${specifier}';\nconst common = require('${specifier}');\n`;
    const { root, config, entries } = setup({
      "src/features/orders/api.ts": "export const api = 1;\n",
      [importer]: contents,
    });
    const result = planMigrationReferences({
      root, config,
      observation: {
        entries,
        imports: dependencyLiterals(importer, contents).dependencies.map((reference) => ({ path: importer, ...reference })),
      },
      moves: [{ from: "src/features/orders/api.ts", to: "src/features/orders/data/api.ts" }],
    });

    expect(result.blockers).toEqual([]);
    expect(result.updates).toEqual([
      expect.objectContaining({ path: importer, contents: contents.replaceAll(specifier, "@/features/orders/data/api.js") }),
    ]);
  });

  it("rewrites only module literal ranges in moved files and incoming importers", () => {
    const { root, config, entries } = setup({
      "src/features/orders/api.ts": "export const api = 1;\n",
      "src/features/orders/service.ts": "import { api } from './api.js'; // keep this comment\nexport type T = import('./api.js').Api;\n",
      "src/shared/consumer.ts": "export { api } from '@/features/orders/api.js';\n",
    });
    const service = "src/features/orders/service.ts";
    const consumer = "src/shared/consumer.ts";
    const observation = {
      entries,
      imports: [
        { path: service, specifier: "./api.js", position: fs.readFileSync(path.join(root, service), "utf8").indexOf("'./api.js'") , target: "src/features/orders/api.ts" },
        { path: service, specifier: "./api.js", position: fs.readFileSync(path.join(root, service), "utf8").lastIndexOf("'./api.js'") , target: "src/features/orders/api.ts" },
        { path: consumer, specifier: "@/features/orders/api.js", position: fs.readFileSync(path.join(root, consumer), "utf8").indexOf("'@/features/orders/api.js'") , target: "src/features/orders/api.ts" },
      ],
    };
    const result = planMigrationReferences({
      root, config, observation,
      moves: [{ from: "src/features/orders/api.ts", to: "src/features/orders/data/api.ts" }],
    });
    expect(result.blockers).toEqual([]);
    expect(result.updates.map(({ path: file, contents }) => [file, contents])).toEqual(expect.arrayContaining([
      [service, "import { api } from './data/api.js'; // keep this comment\nexport type T = import('./data/api.js').Api;\n"],
      [consumer, "export { api } from '@/features/orders/data/api.js';\n"],
    ]));
    expect(result.updates.every((entry) => entry.sourceFingerprint && entry.contentFingerprint)).toBe(true);
  });

  it("uses an explicit index path when extensionless resolution would become ambiguous", () => {
    const { root, config, entries } = setup({
      "src/features/orders/api/index.ts": "export const api = 1;\n",
      "src/features/orders/service.ts": "import './api';\n",
      "src/features/orders/data/read.ts": "export const read = 1;\n",
    });
    entries.push({ path: "src/features/orders/data/read/index.ts", kind: "file" });
    const result = planMigrationReferences({
      root, config, observation: { entries, imports: [{
        path: "src/features/orders/service.ts", specifier: "./api", position: 7, target: "src/features/orders/api/index.ts",
      }] },
      moves: [{ from: "src/features/orders/api/index.ts", to: "src/features/orders/data/read/index.ts" }],
    });
    expect(result.blockers).toEqual([]);
    expect(result.updates[0].contents).toContain("./data/read/index");
  });

  it.each(["src", "client/src"])("observes unchanged alias targets outside the selected feature under %s", (source) => {
    const from = `${source}/features/orders/api.ts`;
    const shared = `${source}/shared/http/fetch-json.ts`;
    const contents = 'import { fetchJson } from "@/shared/http/fetch-json.js";\nexport const api = fetchJson;\n';
    const { root, config } = setup({
      [from]: contents,
      [shared]: "export const fetchJson = () => [];\n",
    });
    config.paths.source = source;
    const result = planMigrationReferences({ root, config,
      observation: { entries: [{ path: from, kind: "file" }], imports: [] },
      moves: [{ from, to: `${source}/features/orders/read/api.ts` }],
    });
    expect(result.blockers).toEqual([]);
    expect(result.entries).toContainEqual(expect.objectContaining({ path: shared, kind: "file" }));
    expect(result.updates).toEqual([]);
    expect(fs.readFileSync(path.join(root, from), "utf8")).toBe(contents);
  });

  it("blocks computed dependencies in moved sources and unresolved local references", () => {
    const { root, config, entries } = setup({
      "src/features/orders/service.ts": "const path = './missing.js'; import(path);\n",
      "src/features/orders/api.ts": "export {};\n",
    });
    const result = planMigrationReferences({
      root, config, observation: { entries, imports: [] },
      moves: [{ from: "src/features/orders/service.ts", to: "src/features/orders/data/service.ts" }],
    });
    expect(result.blockers).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "computed-dependency", path: "src/features/orders/service.ts" }),
    ]));
    expect(result.updates).toEqual([]);
  });

  it("blocks incoming runtime-extension references that become ambiguous after a move", () => {
    const { root, config, entries } = setup({
      "src/features/orders/fetch.ts": "export {}\n",
      "src/features/orders/data/fetch.js": "export {}\n",
      "src/features/orders/consumer.ts": "import './fetch.js';\n",
    });
    const importer = "src/features/orders/consumer.ts";
    const contents = fs.readFileSync(path.join(root, importer), "utf8");
    const result = planMigrationReferences({
      root, config,
      observation: { entries, imports: dependencyLiterals(importer, contents).dependencies.map((reference) => ({ path: importer, ...reference })) },
      moves: [{ from: "src/features/orders/fetch.ts", to: "src/features/orders/data/fetch.ts" }],
    });
    expect(result.blockers).toContainEqual(expect.objectContaining({
      code: "projected-resolution-ambiguous", path: importer, specifier: "./fetch.js",
      proposedSpecifier: "./data/fetch.js", target: "src/features/orders/data/fetch.ts",
    }));
  });

  it("accepts an empty source and blocks invalid UTF-8 bytes", () => {
    const { root, config, entries } = setup({ "src/features/orders/empty.ts": "" });
    const empty = planMigrationReferences({ root, config, observation: { entries, imports: [] }, moves: [{ from: "src/features/orders/empty.ts", to: "src/features/orders/data/empty.ts" }] });
    expect(empty.blockers).not.toContainEqual(expect.objectContaining({ code: "move-source-unreadable" }));
    const invalid = "src/features/orders/invalid.ts";
    fs.writeFileSync(path.join(root, invalid), Buffer.from([0x66, 0x80]));
    const result = planMigrationReferences({
      root, config, observation: { entries: [...entries, { path: invalid, kind: "file" }], imports: [] },
      moves: [{ from: invalid, to: "src/features/orders/data/invalid.ts" }],
    });
    expect(result.blockers).toContainEqual(expect.objectContaining({ code: "source-not-utf8", path: invalid }));
  });

  it("blocks moved path references and observed incoming mock references", () => {
    const { root, config, entries } = setup({
      "src/features/orders/api.ts": "export {}\n",
      "src/features/orders/helper.ts": "export {}\n",
      "src/features/orders/resource.json": "{}\n",
      "src/features/orders/runtime.ts": "const file = __filename; const url = import.meta.url; new URL('./resource.json', import.meta.url); require.resolve('./helper.js');\n",
      "src/shared/consumer.ts": "vi.mock('@/features/orders/api.js'); const resolved = import.meta.resolve('@/features/orders/api.js'); const required = require.resolve('@/features/orders/api.js');\n",
      "src/shared/stable.ts": "const base = __dirname; import '@/features/orders/api.js';\n",
    });
    const consumer = "src/shared/consumer.ts";
    const stable = "src/shared/stable.ts";
    const observation = { entries, imports: [consumer, stable].flatMap((file) => dependencyLiterals(file, fs.readFileSync(path.join(root, file), "utf8")).dependencies.map((entry) => ({ path: file, ...entry }))) };
    const result = planMigrationReferences({
      root, config, observation,
      moves: [{ from: "src/features/orders/api.ts", to: "src/features/orders/data/api.ts" }, { from: "src/features/orders/runtime.ts", to: "src/features/orders/runtime/server.ts" }],
    });
    expect(result.blockers).toContainEqual(expect.objectContaining({ code: "path-sensitive-reference", path: "src/features/orders/runtime.ts" }));
    expect(result.blockers).toContainEqual(expect.objectContaining({ code: "path-sensitive-reference", path: consumer }));
    expect(result.blockers).not.toContainEqual(expect.objectContaining({ code: "path-sensitive-reference", path: stable }));
  });

  it.each([
    'module.require("../features/orders/api.js");',
    'module["require"]("../features/orders/api.js");',
  ])("blocks incoming CommonJS module.require references when the target moves: %s", (reference) => {
    const { root, config } = setup({
      "src/features/orders/api.ts": "export const api = 1;\n",
      "src/shared/consumer.ts": `${reference}\n`,
    });
    const settings = { ...config, paths: { source: "src", packages: null, tests: null }, testing: { roots: [] }, rules: {} };
    const observation = observeFixtureArchitectureChange(root, settings, {
      scope: { path: "src/features/orders" }, requirements: [], boundaries: [],
    });
    expect(observation.imports).toContainEqual(expect.objectContaining({
      path: "src/shared/consumer.ts", specifier: "../features/orders/api.js",
      target: "src/features/orders/api.ts", referenceKind: "path-sensitive",
    }));
    const result = planMigrationReferences({
      root,
      config: settings,
      observation: migrationObservation(observation),
      moves: [{ from: "src/features/orders/api.ts", to: "src/features/orders/data/api.ts" }],
    });
    expect(result.blockers).toContainEqual(expect.objectContaining({
      code: "path-sensitive-reference", path: "src/shared/consumer.ts", specifier: "../features/orders/api.js",
    }));
    expect(result.updates).toEqual([]);
  });

  it("distinguishes unresolved local references from bare modules without assuming bare names are packages", () => {
    const { root, config } = setup({
      "src/features/orders/consumer.ts": [
        'import "./missing.js";',
        'import "@/features/orders/missing.js";',
        'import "react";',
        'import "zustand/vanilla";',
        'import "@custom/feature";',
      ].join("\n"),
    });
    const settings = { ...config, paths: { source: "src", packages: null, tests: null }, testing: { roots: [] }, rules: {} };
    const observation = observeFixtureArchitectureChange(root, settings, {
      scope: { path: "src/features/orders" }, requirements: [], boundaries: [],
    });
    const limitations = observation.limitations.filter((entry) => entry.code === "unresolved-dependency");

    expect(observation.imports).toEqual(expect.arrayContaining([
      expect.objectContaining({ specifier: "./missing.js", status: "unresolved" }),
      expect.objectContaining({ specifier: "@/features/orders/missing.js", status: "unresolved" }),
      expect.objectContaining({ specifier: "react", status: "unresolved" }),
      expect.objectContaining({ specifier: "zustand/vanilla", status: "unresolved" }),
      expect.objectContaining({ specifier: "@custom/feature", status: "unresolved" }),
    ]));
    expect(limitations.find((entry) => entry.specifier === "./missing.js")!.message).toContain("repository target");
    expect(limitations.find((entry) => entry.specifier === "@/features/orders/missing.js")!.message).toContain("repository target");
    for (const specifier of ["react", "zustand/vanilla", "@custom/feature"]) {
      expect(limitations.find((entry) => entry.specifier === specifier)!.message).toContain("may name an installed package or a project-specific alias");
    }
    expect(observation.limitations.find((entry) => entry.code === "dependency-scope")!.message).toContain("does not inspect installed packages");
  });

  it("blocks require calls when require is locally bound", () => {
    const { root, config, entries } = setup({
      "src/features/orders/api.ts": "export {}\n",
      "src/features/orders/service.ts": "function run(require) { return require('./api.js'); }\n",
    });
    const service = "src/features/orders/service.ts";
    const dependencies = dependencyLiterals(service, fs.readFileSync(path.join(root, service), "utf8")).dependencies;
    const result = planMigrationReferences({ root, config, observation: { entries, imports: dependencies.map((entry) => ({ path: service, ...entry })) }, moves: [{ from: "src/features/orders/api.ts", to: "src/features/orders/data/api.ts" }] });
    expect(result.blockers).toContainEqual(expect.objectContaining({ code: "shadowed-require", path: "src/features/orders/service.ts" }));
    expect(result.updates).toEqual([]);
  });

  it("blocks absolute local references instead of treating them as external packages", () => {
    const { root, config, entries } = setup({
      "src/features/orders/api.ts": "export {}\n",
      "src/features/orders/service.ts": "",
    });
    const absolute = path.join(root, "src/features/orders/api.ts");
    const service = "src/features/orders/service.ts";
    fs.writeFileSync(path.join(root, service), `import ${JSON.stringify(absolute)};\n`);
    const position = fs.readFileSync(path.join(root, service), "utf8").indexOf(JSON.stringify(absolute));
    const result = planMigrationReferences({
      root, config, observation: { entries, imports: [{ path: service, specifier: absolute, position, target: "src/features/orders/api.ts", referenceKind: "unsupported-path" }] },
      moves: [{ from: "src/features/orders/api.ts", to: "src/features/orders/data/api.ts" }],
    });
    expect(result.blockers).toContainEqual(expect.objectContaining({ code: "unsupported-reference", path: service, specifier: absolute }));
  });

  it("rewrites JSDoc import tags and import types through their literal ranges", () => {
    const { root, config, entries } = setup({
      "src/features/orders/api.ts": "export interface Api {}\n",
      "src/features/orders/service.js": "/** @import {Api} from './api.js'\n * @type {import('./api.js').Api}\n */\nexport const value = {};\n",
    });
    const source = "src/features/orders/service.js";
    const contents = fs.readFileSync(path.join(root, source), "utf8");
    const dependencies = dependencyLiterals(source, contents).dependencies;
    expect(dependencies).toHaveLength(2);
    const result = planMigrationReferences({
      root, config,
      observation: { entries, imports: dependencies.map((entry) => ({ path: source, ...entry })) },
      moves: [{ from: "src/features/orders/api.ts", to: "src/features/orders/data/api.ts" }],
    });
    expect(result.blockers).toEqual([]);
    expect(result.updates[0].contents).toContain("@import {Api} from './data/api.js'");
    expect(result.updates[0].contents).toContain("import('./data/api.js').Api");
  });

  it("rewrites external import-equals and literal require references", () => {
    const { root, config, entries } = setup({
      "src/features/orders/api.ts": "export const api = 1;\n",
      "src/features/orders/service.ts": 'import api = require("./api.js");\nexport const required = require("./api.js");\nexport const dynamic = () => import("./api.js");\n',
    });
    const service = "src/features/orders/service.ts";
    const contents = fs.readFileSync(path.join(root, service), "utf8");
    const result = planMigrationReferences({
      root,
      config,
      observation: { entries, imports: dependencyLiterals(service, contents).dependencies.map((entry) => ({ path: service, ...entry })) },
      moves: [{ from: "src/features/orders/api.ts", to: "src/features/orders/data/api.ts" }],
    });
    expect(result.blockers).toEqual([]);
    expect(result.updates).toContainEqual(expect.objectContaining({
      path: service,
      contents: 'import api = require("./data/api.js");\nexport const required = require("./data/api.js");\nexport const dynamic = () => import("./data/api.js");\n',
    }));
  });

  it("observes incoming absolute and file URL references to a moved feature file", () => {
    const { root, config } = setup({
      "src/features/orders/index.ts": "export {}\n",
      "src/features/orders/api.ts": "export {}\n",
    });
    const target = path.join(root, "src/features/orders/api.ts");
    const absoluteImporter = "src/shared/absolute.ts";
    const urlImporter = "src/shared/file-url.ts";
    fs.mkdirSync(path.join(root, "src/shared"), { recursive: true });
    fs.writeFileSync(path.join(root, absoluteImporter), `import ${JSON.stringify(target)};\n`);
    fs.writeFileSync(path.join(root, urlImporter), `export * from ${JSON.stringify(pathToFileURL(target).href)};\n`);
    const observation = observeFixtureArchitectureChange(root, {
      ...config, paths: { source: "src", packages: null, tests: null }, testing: { roots: [] }, rules: {},
    }, { scope: { path: "src/features/orders" }, requirements: [], boundaries: [] });
    expect(observation.imports).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: absoluteImporter, target: "src/features/orders/api.ts", referenceKind: "unsupported-path" }),
      expect.objectContaining({ path: urlImporter, target: "src/features/orders/api.ts", referenceKind: "unsupported-path" }),
    ]));
    const result = planMigrationReferences({
      root, config, observation: migrationObservation(observation),
      moves: [{ from: "src/features/orders/api.ts", to: "src/features/orders/data/api.ts" }],
    });
    expect(result.blockers.filter(({ code }) => code === "unsupported-reference")).toHaveLength(2);
  });
});
