/*
 * @scenario-id monoatlas-analyzer-entry-closures
 * @targets repository
 * @scenario Feature boundaries survive package emission under both hosts.
 * @flow Resolve runtime edges from each source contract and its emitted file, retaining lazy edges separately.
 * @expect Feature contracts are acyclic, browser-safe entries keep their audience and eager imports preserve isolation.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { loadConfig } from "@monoatlas/analyzer/config";
import { createConfig, ESLint } from "@monoatlas/analyzer/eslint";

import extension from "../../.monoatlas/index.js";
import { analyzerLocation } from "../../.monoatlas/rules/architecture/analyzer-layers.js";
import { featureEntries } from "../../.monoatlas/rules/architecture/feature-entries.js";
import { parseSource } from "../../.monoatlas/rules/architecture/source-bindings.js";

const analyzer = fileURLToPath(new URL("../../packages/analyzer/", import.meta.url));
const validator = "features/analysis/domain/run-validators.js";

// Compare logical runtime addresses. A declaration has no runtime edges, even
// when it supplies the authoritative types of a JS implementation.
function graph(directory, audiences) {
  const root = path.join(analyzer, directory);
  const modules = new Map();
  for (const file of fs.readdirSync(root, { recursive: true })) {
    if (file === "runtime-files.json" || !/\.(?:m?[jt]s|json)$/.test(file)) continue;
    if (!audiences && /\.d\.m?ts$/.test(file)) continue;
    const id = file.replaceAll(path.sep, "/").replace(/\.([m]?)ts$/, ".$1js");
    const imports = file.endsWith(".json") ? [] : parseSource(path.join(root, file)).imports;
    if (audiences) {
      const { layer, owner, adapterGroup } = analyzerLocation(id);
      const caller = layer === "public" ? id.replace(/(?:\.d)?\.js$/, "") : `${layer}/${adapterGroup ?? owner}`;
      for (const { specifier } of imports) audiences.get(specifier)?.add(caller);
    }
    if (/\.d\.m?ts$/.test(file)) continue;
    if (modules.has(id)) throw new Error(`Duplicate producer for ${id}`);
    modules.set(id, imports.filter((edge) => !edge.typeOnly).map(({ specifier, dynamic }) => ({
      address: specifier.startsWith("#src/") ? specifier.slice(5) : specifier.startsWith(".")
        ? path.posix.join(path.posix.dirname(id), specifier) : specifier,
      local: specifier.startsWith("#src/") || specifier.startsWith("."),
      lazy: Boolean(dynamic),
    })));
  }
  // The compiler emits the standalone validator from the schema. Its source
  // declaration describes the API and the emitted implementation must be pure.
  if (directory === "src") modules.set(validator, []);
  return modules;
}

function closure(modules, entries, { eager = false, browser = false } = {}) {
  const active = new Set();
  const visited = new Set();
  const visit = (id) => {
    if (active.has(id)) throw new Error(`Runtime cycle through ${[...active, id].join(" → ")}`);
    if (visited.has(id)) return;
    if (!modules.has(id)) throw new Error(`Unresolved runtime edge to ${id}`);
    active.add(id);
    for (const { address, local, lazy } of modules.get(id)) {
      if (eager && lazy) continue;
      if (local) visit(address);
      else if (browser && address !== "minimatch") throw new Error(`${id} loads ${address} in the browser`);
    }
    active.delete(id);
    visited.add(id);
  };
  entries.forEach(visit);
  return visited;
}

describe("analyzer entry graphs", () => {
  const entries = Object.keys(featureEntries);
  const audiences = new Map(entries.map((name) => [`#src/features/${name}.js`, new Set()]));
  const source = graph("src", audiences);
  const browser = entries.filter((entry) => featureEntries[entry].environment === "browser");

  it("binds every infrastructure export to an explicit tooling product at its defining path", () => {
    const { policy } = loadConfig().model.packages.find(({ id }) => id === "analyzer");
    const declared = policy.publicProducts.map(({ path, symbol }) => path + "#" + symbol);
    const exposed = new Set();
    for (const entry of entries) {
      const file = path.join(analyzer, "src/features", entry + ".ts");
      for (const { specifier, names } of parseSource(file).imports) {
        if (!specifier.includes("/infrastructure/")) continue;
        const source = specifier.replace("#src/", "src/").replace(/js$/, "ts");
        for (const { name } of names) exposed.add(source + "#" + name);
      }
    }
    expect(declared.sort()).toEqual([...exposed].sort());
  });

  it("preserves the CLI's public type alias while keeping the explicit export list mandatory", async () => {
    const config = loadConfig();
    const eslint = new ESLint({
      overrideConfigFile: true,
      overrideConfig: createConfig({ config, packageId: "cli", typescriptProject: null }),
      ruleFilter: ({ ruleId }) => ["local/no-public-api-export-alias", "local/no-public-api-wildcard-export"].includes(ruleId),
    });
    const filePath = path.resolve(analyzer, "../cli/src/browser-operations.ts");
    const [alias] = await eslint.lintFiles([filePath]);
    expect(alias.messages).toEqual([]);
    const [wildcard] = await eslint.lintText('export * from "./command-catalog.js";', { filePath });
    expect(wildcard.messages.map(({ ruleId }) => ruleId)).toEqual(["local/no-public-api-wildcard-export"]);
  });

  it("uses each declared permission for a runtime or type import", () => {
    for (const entry of entries) {
      const callers = audiences.get(`#src/features/${entry}.js`);
      expect([...callers].sort(), entry).toEqual([...featureEntries[entry].consumers].sort());
    }
  });

  it("resolves runtime specifiers in strict TypeScript package tests", async () => {
    const config = loadConfig();
    const rule = "import-x/no-unresolved";
    for (const [packageId, imports] of [
      ["analyzer", ['import "#tests/support/registry-rule.js";', 'import "#src/public/config.js";']],
      ["cli", ['import "#cli/run-cli.js";']],
    ]) {
      const eslint = new ESLint({
        overrideConfigFile: true,
        overrideConfig: createConfig({ config, packageId, extension }),
        ruleFilter: ({ ruleId }) => ruleId === rule,
      });
      const base = path.resolve("packages", packageId);
      const filePath = path.join(base, "tests", fs.readdirSync(path.join(base, "tests"), { recursive: true }).find((name) => name.endsWith(".unit.test.ts")));
      const [result] = await eslint.lintText([...imports, 'import "./missing-helper.js";'].join("\n"), { filePath });
      expect(result.messages).toEqual([expect.objectContaining({ ruleId: rule, line: imports.length + 1 })]);
      const production = await eslint.calculateConfigForFile(path.join(base, "src/example.js"));
      expect(production.settings["import-x/resolver-legacy"]).toBeUndefined();
    }
  });

  it("designates only the exact feature entry files for API-005 during self-check", async () => {
    const config = loadConfig();
    const rule = "local/no-internal-reexports";
    const lint = (customization) => new ESLint({
      overrideConfigFile: true,
      overrideConfig: createConfig({ config, packageId: "analyzer", extension: customization, typescriptProject: null }),
      ruleFilter: ({ ruleId }) => ruleId === rule,
    });
    const scoped = lint(extension);
    const filename = (entry) => path.join(analyzer, "src/features", entry + ".ts");
    const files = [...entries, "analysis/infrastructure/eslint/classes"].map(filename);
    const actual = await scoped.lintFiles(files);
    expect(actual).toHaveLength(files.length);
    expect(actual.flatMap((result) => result.messages)).toEqual([]);
    const builtIn = await lint(null).lintFiles(entries.map(filename));
    expect(builtIn.flatMap((result) => result.messages)).toEqual([]);
    for (const [eslint, entry] of [[scoped, "diagnostics/extensions"], [scoped, "analysis/domain/run-types"],
      [lint(null), "diagnostics/extensions"]]) {
      const [result] = await eslint.lintText('export { example } from "./example.js";', { filePath: filename(entry) });
      expect(result.messages).toContainEqual(expect.objectContaining({ ruleId: rule }));
    }
  });

  it("resolves all ten owners and every browser dependency, including literal dynamic imports", () => {
    expect(entries.filter((entry) => entry.endsWith("/index"))).toHaveLength(10);
    closure(source, [...source.keys()]);
    const loaded = closure(source, ["public/architecture.js", "public/registry-browser.js", "public/run-events.js",
      ...browser.map((entry) => `features/${entry}.js`)], { browser: true });
    for (const name of entries.filter((entry) => !browser.includes(entry))) {
      expect(loaded.has(`features/${name}.js`), name).toBe(false);
    }
  });

  it("keeps paths pure, the ESLint config isolated and the analysis implementation lazy", () => {
    expect([...closure(source, ["features/configuration/paths.js"])]).toEqual([
      "features/configuration/domain/paths.js", "features/configuration/paths.js",
    ]);
    const root = closure(source, ["index.js"], { eager: true });
    expect(root.has("features/analysis/composition/analysis.js")).toBe(false);
    expect([...root].filter((id) => id.startsWith("features/analysis/infrastructure/"))).toEqual([
      "features/analysis/infrastructure/eslint/integration-descriptors.js",
    ]);
    const others = entries.filter((name) => name !== "analysis/eslint-config").map((name) => `features/${name}.js`);
    expect(closure(source, others).has("features/analysis/infrastructure/eslint/config.js")).toBe(false);
  });

  it("emits the same dependency graph without erased type edges", () => {
    const emitted = graph("dist");
    expect([...emitted.keys()].sort()).toEqual([...source.keys()].sort());
    for (const [file, edges] of source) expect(emitted.get(file), file).toEqual(edges);
  });
});
