import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";
import { getArchitectureIssues } from "../../scripts/check-architecture.mjs";

const roots = [];
const analyzerSource = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../packages/analyzer/src");
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function importClosure(entry) {
  const files = new Set();
  const runtimeImports = new Set();
  const visit = (file) => {
    if (files.has(file)) return;
    files.add(file);
    const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    for (const statement of source.statements) {
      if (!((ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier))) continue;
      const specifier = statement.moduleSpecifier.text;
      if (!specifier.startsWith("#src/") && !specifier.startsWith(".")) {
        runtimeImports.add(specifier);
        continue;
      }
      const base = specifier.startsWith("#src/")
        ? path.resolve(analyzerSource, specifier.slice("#src/".length))
        : path.resolve(path.dirname(file), specifier);
      const target = [base, ...[".js", ".ts", ".tsx", ".json"].map((extension) => `${base}${extension}`)]
        .find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
      expect(target, `Unresolved local import ${specifier} from ${path.relative(analyzerSource, file)}`).toBeDefined();
      visit(target);
    }
  };
  visit(path.resolve(analyzerSource, entry));
  return { files: [...files], runtimeImports: [...runtimeImports] };
}

function repository(files, directories = [], additionalAnalyzerExports = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-boundaries-"));
  roots.push(root);
  const manifests = {
    "packages/analyzer/package.json": { exports: { ".": "./src/public/index.js", "./architecture": { types: "./src/public/architecture.d.ts", browser: "./src/public/architecture.js", import: "./src/public/architecture.js", default: "./src/public/architecture.js" }, "./registry": { browser: "./src/public/registry.js", default: "./src/public/registry.js" }, "./layered": "./src/public/layered/index.js", ...additionalAnalyzerExports } },
    "packages/cli/package.json": { exports: { ".": "./src/run-cli.js" } },
    "apps/web/package.json": { private: true },
  };
  for (const [name, source] of Object.entries({
    ...Object.fromEntries(Object.entries(manifests).map(([file, manifest]) => [file, JSON.stringify(manifest)])),
    "packages/analyzer/src/public/index.js": 'export { architecture } from "#src/domain/architecture/index.js";',
    "packages/analyzer/src/public/architecture.js": 'export { architecture } from "#src/domain/architecture/index.js";',
    "packages/analyzer/src/public/registry.js": 'export { registry } from "#src/domain/rules/registry/index.js";',
    "packages/analyzer/src/domain/architecture/index.js": "export const architecture = {};",
    "packages/analyzer/src/domain/rules/registry/index.js": "export const registry = {};",
    ...files,
  })) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), source);
  }
  for (const directory of directories) fs.mkdirSync(path.join(root, directory), { recursive: true });
  return getArchitectureIssues(root);
}

describe("architecture enforcement", () => {
  it("allows app composition through a feature's public entrypoint", () => {
    expect(repository({
      "apps/web/src/app/main.ts": 'import { feature } from "@web/features/orders/index.js";',
      "apps/web/src/features/orders/index.ts": 'export { feature } from "@web/features/orders/ui/view.js";',
      "apps/web/src/features/orders/ui/view.ts": 'export const feature = "orders";',
    })).toEqual([]);
  });

  it("requires every analyzer package export condition to target a public facade", () => {
    const issues = repository({}, [], {
      "./workspace": "./src/workspace/index.js",
      "./private": "./src/domain/architecture/model.js",
      "./conditional": { types: "./src/public/conditional.d.ts", browser: "./src/public/conditional.js", default: "./src/domain/architecture/model.js" },
    }).join("\n");
    expect(issues).toContain("Export ./workspace points outside src/public");
    expect(issues).toContain("Export ./private points outside src/public");
    expect(issues).toContain("Export ./conditional (default) points outside src/public");
  });

  it("rejects private imports, layer inversions and cross-package source imports", () => {
    const issues = repository({
      "apps/web/src/app/main.ts": 'import "@web/features/orders/domain/order.js"; import "@repoatlas/analyzer/src/private.js";',
      "apps/web/src/features/orders/domain/order.ts": 'import "@web/features/orders/ui/view.js";',
      "apps/web/src/features/orders/ui/view.ts": 'import "../../../../../../packages/analyzer/src/domain/rules/registry/index.js";',
    }).join("\n");
    expect(issues).toContain("through its index.js public API");
    expect(issues).toContain("Layer domain cannot depend on ui");
    expect(issues).toContain("not a declared public package export");
    expect(issues).toContain("crosses a package boundary");
  });

  it("rejects bare and prefixed Node built-ins reachable through browser exports", () => {
    const issues = repository({
      "packages/analyzer/src/public/architecture.js": 'export { architecture } from "#src/domain/architecture/index.js";',
      "packages/analyzer/src/domain/architecture/index.js": 'import "#src/domain/architecture/read.js";',
      "packages/analyzer/src/domain/architecture/read.js": 'import "#src/domain/architecture/runtime.js";',
      "packages/analyzer/src/domain/architecture/runtime.js": 'import fs from "fs"; import path from "node:path";',
    });
    expect(issues.some((issue) => issue.includes("runtime.js") && issue.includes("reachable from a browser export"))).toBe(true);
  });

  it("rejects runtime cycles across application and its concrete adapter", () => {
    const issues = repository({
      "packages/analyzer/src/application/analysis/check.js": 'import "#src/infrastructure/repository/check.js";',
      "packages/analyzer/src/infrastructure/repository/check.js": 'import "#src/application/analysis/check.js";',
    }).join("\n");
    expect(issues).toContain("Runtime import cycle");
    expect(issues).toContain("Analyzer application may import only domain and application");
  });

  it("keeps browser data exports independent of third-party runtime adapters", () => {
    const issues = repository({
      "packages/analyzer/src/public/architecture.js": 'export { architecture } from "#src/domain/architecture/index.js";',
      "packages/analyzer/src/domain/architecture/index.js": 'import "#src/domain/architecture/read.js";',
      "packages/analyzer/src/domain/architecture/read.js": 'import adapter from "runtime-adapter";',
    }).join("\n");
    expect(issues).toContain("independent of runtime packages such as runtime-adapter");
  });

  it("audits the installed pure glob dependency and rejects a transitive Node import", () => {
    const files = {
      "packages/analyzer/src/domain/architecture/index.js": 'import { Minimatch } from "minimatch"; export const architecture = new Minimatch("**");',
      "node_modules/minimatch/package.json": JSON.stringify({ name: "minimatch", main: "index.js" }),
      "node_modules/minimatch/index.js": 'export class Minimatch {}',
    };
    const pure = repository(files).join("\n");
    expect(pure).not.toContain("pure browser dependency");
    expect(pure).not.toContain("independent of runtime packages");
    const unsafe = repository({ ...files,
      "node_modules/minimatch/index.js": 'import "./runtime.js"; export class Minimatch {}',
      "node_modules/minimatch/runtime.js": 'import fs from "node:fs"; export { fs };',
    }).join("\n");
    expect(unsafe).toContain("reachable from a browser export and cannot import Node runtime modules");
    const unsafeImportBranch = repository({ ...files,
      "node_modules/minimatch/package.json": JSON.stringify({ name: "minimatch", exports: {
        ".": { import: "./browser.js", require: "./index.js" }, "./package.json": "./package.json",
      } }),
      "node_modules/minimatch/browser.js": 'import fs from "node:fs"; export { fs };',
    }).join("\n");
    expect(unsafeImportBranch).toContain("reachable from a browser export and cannot import Node runtime modules");
  });

  it("keeps configuration dependency closures inside domain contracts", () => {
    expect(repository({
      "packages/analyzer/src/domain/configuration/index.js": 'import { Configuration } from "#src/domain/configuration/contracts.js"; export { Configuration };',
      "packages/analyzer/src/domain/configuration/contracts.js": "export class Configuration {}",
    })).toEqual([]);

    const issues = repository({
      "packages/analyzer/src/domain/configuration/index.js": 'import { Configuration } from "#src/domain/configuration/contracts.js"; export { Configuration };',
      "packages/analyzer/src/domain/configuration/contracts.js": 'import { serialize } from "#src/infrastructure/generation/serialize.js"; export class Configuration { static serialize = serialize; }',
      "packages/analyzer/src/infrastructure/generation/serialize.js": "export const serialize = (value) => JSON.stringify(value);",
    }).join("\n");
    expect(issues).toContain("Analyzer domain may import only domain");
  });

  it("keeps normalizeScaffolding's real dependency closure domain-only and runtime-free", () => {
    const closure = importClosure("domain/architecture/scaffolding.js");
    expect(closure.files.length).toBeGreaterThan(1);
    expect(closure.files.every((file) => file.startsWith(path.join(analyzerSource, "domain") + path.sep))).toBe(true);
    expect(closure.files.some((file) => /[\\/](?:application|generation|composition)[\\/]/.test(file))).toBe(false);
    expect(closure.runtimeImports).toEqual([]);
  });

  it("does not classify inline type dependencies as runtime cycles", () => {
    expect(repository({
      "apps/web/src/features/orders/domain/order.ts": 'import { type Customer } from "@web/features/orders/domain/customer.js"; export interface Order { customer: Customer }',
      "apps/web/src/features/orders/domain/customer.ts": 'import { type Order } from "@web/features/orders/domain/order.js"; export interface Customer { orders: Order[] }',
    })).toEqual([]);
  });

  it("allows declared layered dependencies and a public re-export facade", () => {
    expect(repository({
      "packages/analyzer/src/domain/architecture/model.js": "export const model = {};",
      "packages/analyzer/src/application/analysis/use-case.js": 'import semver from "semver"; import { model } from "#src/domain/architecture/model.js"; export const useCase = [semver, model];',
      "packages/analyzer/src/infrastructure/repository/store.js": 'import fs from "node:fs"; import semver from "semver"; import { model } from "#src/domain/architecture/model.js"; import { useCase } from "#src/application/analysis/use-case.js"; export const store = [fs, semver, model, useCase];',
      "packages/analyzer/src/composition/wire.js": 'import { store } from "#src/infrastructure/repository/store.js"; export const service = store;',
      "packages/analyzer/src/public/layered/index.js": 'export { service } from "#src/composition/wire.js";',
    })).toEqual([]);
  });

  it("rejects application-to-infrastructure imports, Node and tool executors in inner layers", () => {
    const issues = repository({
      "packages/analyzer/src/domain/architecture/model.js": 'import fs from "node:fs"; export const model = fs;',
      "packages/analyzer/src/application/analysis/use-case.js": 'import "#src/infrastructure/repository/store.js"; import "eslint-plugin-react"; import "typescript-eslint"; import "eslint-import-resolver-typescript"; import "@vitest/eslint-plugin"; import "@tanstack/eslint-plugin-query";',
      "packages/analyzer/src/infrastructure/repository/store.js": "export const store = {};",
    }).join("\n");
    expect(issues).toContain("Analyzer application may import only domain and application");
    expect(issues).toContain("Domain modules cannot depend on Node runtime modules");
    for (const executor of ["eslint-plugin-react", "typescript-eslint", "eslint-import-resolver-typescript", "@vitest/eslint-plugin", "@tanstack/eslint-plugin-query"]) {
      expect(issues).toContain(`concrete tool executors such as ${executor}`);
    }
  });

  it("rejects application imports from composition", () => {
    const issues = repository({
      "packages/analyzer/src/application/analysis/use-case.js": 'import "#src/composition/wire.js";',
      "packages/analyzer/src/composition/wire.js": "export const service = {};",
    }).join("\n");
    expect(issues).toContain("Analyzer application may import only domain and application");
  });

  it("requires explicit owners for empty and import-free analyzer source areas", () => {
    const issues = repository({
      "packages/analyzer/src/domain/unlisted/file.js": "export const value = 1;",
      "packages/analyzer/src/unassigned.js": "export const orphan = 1;",
    }, ["packages/analyzer/src/undocumented-empty"] ).join("\n");
    expect(issues).toContain("Analyzer domain owner unlisted is not declared");
    expect(issues).toContain("Analyzer source directory undocumented-empty has no declared layer and owner");
    expect(issues).toContain("Analyzer source file unassigned.js has no declared layer and owner");
  });

  it("checks ownership of non-code files while accepting catalog data under its owner", () => {
    const issues = repository({
      "packages/analyzer/src/unassigned.json": "{}",
      "packages/analyzer/src/domain/unlisted.json": "{}",
      "packages/analyzer/src/domain/architecture/catalog.json": "{}",
    }).join("\n");
    expect(issues).toContain("Analyzer source file unassigned.json has no declared layer and owner");
    expect(issues).toContain("Analyzer domain owner unlisted.json is not declared");
    expect(issues).not.toContain("packages/analyzer/src/domain/architecture/catalog.json");
  });

  it("rejects source files and directories outside the layered architecture", () => {
    const issues = repository({
      "packages/analyzer/src/domain/architecture/model.js": 'import "#src/repository/legacy.js";',
      "packages/analyzer/src/repository/legacy.js": 'import "#src/domain/architecture/model.js";',
    }).join("\n");
    expect(issues).toContain("Analyzer source directory repository has no declared layer and owner");
    expect(issues.match(/Analyzer imports must stay inside declared layers and owners/g)).toHaveLength(2);
  });

  it("allows dependencies between infrastructure adapters with different owners", () => {
    expect(repository({
      "packages/analyzer/src/infrastructure/repository/checks/lint.js": 'import "#src/infrastructure/eslint/runner.js";',
      "packages/analyzer/src/infrastructure/eslint/runner.js": "export const run = () => {};",
    })).toEqual([]);
  });

  it("prevents layer internals from importing their own public facade", () => {
    const issues = repository({
      "packages/analyzer/src/domain/architecture/model.js": 'import "#src/public/layered/index.js";',
      "packages/analyzer/src/public/layered/index.js": 'export { model } from "#src/domain/architecture/model.js";',
    }).join("\n");
    expect(issues).toContain("Analyzer internals cannot import public facades");
  });

  it("prevents public facades from depending on another public facade", () => {
    const issues = repository({
      "packages/analyzer/src/public/architecture.js": 'export { service } from "#src/public/layered/index.js";',
      "packages/analyzer/src/public/layered/index.js": 'export { model } from "#src/domain/architecture/model.js";',
      "packages/analyzer/src/domain/architecture/model.js": "export const model = {};",
    }).join("\n");
    expect(issues).toContain("Public facades cannot depend on other public facades");
  });

  it("enforces same-layer owner dependencies while allowing declared infrastructure adapters", () => {
    const issues = repository({
      "packages/analyzer/src/infrastructure/generation/render.js": 'import "#src/infrastructure/workspace/scaffold.js";',
      "packages/analyzer/src/infrastructure/workspace/scaffold.js": "export const scaffold = {};",
    }).join("\n");
    expect(issues).toContain("Analyzer infrastructure owner generation cannot depend on infrastructure owner workspace");
    expect(repository({
      "packages/analyzer/src/infrastructure/repository/checks/lint.js": 'import "#src/infrastructure/eslint/runner.js";',
      "packages/analyzer/src/infrastructure/eslint/runner.js": "export const run = () => {};",
    })).toEqual([]);
  });

  it("resolves declaration-only imports to layered domain model types", () => {
    expect(repository({
      "packages/analyzer/src/public/architecture.d.ts": 'export type { ArchitectureReferenceNode } from "#src/domain/architecture/model.js";',
      "packages/analyzer/src/domain/architecture/model.d.ts": "export interface ArchitectureReferenceNode { readonly path: string }",
    })).toEqual([]);
  });

  it("rejects type-query imports of Node and private layer dependencies", () => {
    const nodeIssues = repository({
      "packages/analyzer/src/domain/architecture/model.d.ts": 'export type NodeStats = import("node:fs").Stats;',
    }).join("\n");
    expect(nodeIssues).toContain("Domain modules cannot depend on Node runtime modules or concrete tool executors such as node:fs");

    const privateIssues = repository({
      "packages/analyzer/src/domain/architecture/model.d.ts": 'export type Private = import("#src/infrastructure/repository/model.js").Private;',
      "packages/analyzer/src/infrastructure/repository/model.d.ts": "export interface Private { readonly value: string }",
    }).join("\n");
    expect(privateIssues).toContain("Analyzer domain may import only domain");
  });

  it("allows type-query facade declarations without runtime cycles or browser imports", () => {
    expect(repository({
      "packages/analyzer/src/public/architecture.d.ts": 'export type Architecture = import("#src/domain/architecture/model.js").Architecture;',
      "packages/analyzer/src/domain/architecture/model.d.ts": 'export type Architecture = import("#src/domain/architecture/contracts.js").Architecture;',
      "packages/analyzer/src/domain/architecture/contracts.d.ts": 'export type Architecture = import("#src/domain/architecture/model.js").Architecture;',
      "packages/analyzer/src/public/architecture.js": 'export { value } from "#src/composition/architecture.js";',
      "packages/analyzer/src/composition/architecture.js": 'export { value } from "#src/composition/types.ts";',
      "packages/analyzer/src/composition/types.ts": 'export type NodeStats = import("node:fs").Stats; export const value = 1;',
    })).toEqual([]);
  });
});
