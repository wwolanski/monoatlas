/*
 * @scenario-id monoatlas-self-architecture
 * @targets repository
 * @scenario applies the repository's declared source boundaries
 * @flow Write workspace manifests and source fixtures → collect architectural findings → compare allowed and rejected cases.
 * @expect The owner matrix, layer directions, public facades and browser dependency closure are enforced.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";
import { writeSelfRepository } from "../../scripts/acceptance/fixtures/self-architecture.mjs";
import { collectArchitectureFindings } from "../../.monoatlas/rules/architecture/observe.js";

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
      if (ts.isImportDeclaration(statement) ? statement.importClause?.isTypeOnly : statement.isTypeOnly) continue;
      const specifier = statement.moduleSpecifier.text;
      if (!specifier.startsWith("#src/") && !specifier.startsWith(".")) {
        runtimeImports.add(specifier);
        continue;
      }
      const base = specifier.startsWith("#src/")
        ? path.resolve(analyzerSource, specifier.slice("#src/".length))
        : path.resolve(path.dirname(file), specifier);
      const targets = base.endsWith(".js")
        ? [base, base.slice(0, -3) + ".ts", base.slice(0, -3) + ".tsx"]
        : [base, ...[".js", ".ts", ".tsx", ".json"].map((extension) => `${base}${extension}`)];
      const target = targets
        .find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
      expect(target, `Unresolved local import ${specifier} from ${path.relative(analyzerSource, file)}`).toBeDefined();
      visit(target);
    }
  };
  visit(path.resolve(analyzerSource, entry));
  return { files: [...files], runtimeImports: [...runtimeImports] };
}

function repository(...args) {
  const root = writeSelfRepository(...args);
  roots.push(root);
  return [...collectArchitectureFindings(root).values()]
    .flatMap((issues) => issues.map(({ file, message }) => `${file}: ${message}`));
}

describe("architecture enforcement", () => {
  it("reports missing browser alias branches and unresolved source targets", () => {
    const issues = repository({
      "packages/analyzer/src/features/architecture/domain/index.js": 'import "#no-browser"; import "#missing"; export const architecture = {};',
    }, [], {}, { "#no-browser": { node: "./src/features/architecture/domain/index.js" }, "#missing": "./dist/missing.js" }).join("\n");
    expect(issues).toContain("Browser dependency does not resolve: #no-browser.");
    expect(issues).toContain("Browser dependency does not resolve: #missing.");
  });

  it("audits dist aliases against unique source producers and separately verifies built exports", () => {
    const files = {
      "packages/analyzer/src/public/registry.js": 'export { value } from "#src/features/rules/domain/value.mjs";',
      "packages/analyzer/src/features/rules/domain/value.mts": 'import type { Stats } from "node:fs"; export const value = 1;',
      "packages/analyzer/dist/public/registry.js": "export {};",
      "packages/analyzer/dist/features/rules/domain/value.mjs": "export {};",
    };
    const inspect = (extra = {}) => repository({ ...files, ...extra }, [], {
      "./registry": { browser: { types: "./dist/public/registry.d.ts", default: "./dist/public/registry.js" } },
    }, { "#src/*": "./dist/*" }).join("\n");
    expect(inspect()).toContain("requires built target ./dist/public/registry.d.ts");
    expect(inspect()).not.toContain("reachable from a browser export");
    expect(inspect()).not.toContain("value.mjs does not resolve");
    expect(inspect({ "packages/analyzer/src/features/rules/domain/value.mts": 'import "node:fs"; export const value = 1;' }))
      .toContain("reachable from a browser export");
    expect(inspect({ "packages/analyzer/src/features/rules/domain/value.mjs": "export {};" }))
      .toContain("value.mjs does not resolve");
    expect(inspect({ "packages/analyzer/src/public/registry.js": 'export { old } from "#src/features/rules/domain/old.js";',
      "packages/analyzer/dist/features/rules/domain/old.js": "export const old = 1;" })).toContain("old.js does not resolve");
  });

  it("allows CLI catalog types in the browser and rejects the Node catalog loader", () => {
    const issues = repository({
      "packages/cli/package.json": JSON.stringify({ exports: { ".": "./src/run-cli.js", "./operations": "./src/browser-operations.js" } }),
      "apps/web/src/app/catalog.ts": 'import type { BrowserOperationCatalog } from "@monoatlas/cli/operations";',
      "apps/web/src/app/runtime.ts": 'import { loadBrowserOperationCatalog } from "@monoatlas/cli/operations";',
    });
    expect(issues.filter((issue) => issue.includes("apps/web/src/app/catalog.ts"))).toEqual([]);
    expect(issues).toContainEqual(expect.stringContaining("apps/web/src/app/runtime.ts: Use the architecture, registry, run-events or workspace route API in browser code"));
  });

  it("allows the workspace route package public export and rejects undeclared subpaths", () => {
    const issues = repository({
      "apps/web/src/app/routes.ts": 'import { workspaceRoutes } from "@monoatlas/workspace-routes";',
      "apps/web/src/app/private-routes.ts": 'import { workspaceRoutes } from "@monoatlas/workspace-routes/private";',
    });
    expect(issues.filter((issue) => issue.includes("apps/web/src/app/routes.ts"))).toEqual([]);
    expect(issues).toContainEqual(expect.stringContaining(
      "apps/web/src/app/private-routes.ts: Import @monoatlas/workspace-routes/private is not a declared public package export.",
    ));
  });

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
      "./private": "./src/features/architecture/domain/model.js",
      "./conditional": { types: "./src/public/conditional.d.ts", browser: "./src/public/conditional.js", default: "./src/features/architecture/domain/model.js" },
    }).join("\n");
    expect(issues).toContain("Export ./workspace points outside src/public");
    expect(issues).toContain("Export ./private points outside src/public");
    expect(issues).toContain("Export ./conditional (default) points outside src/public");
  });

  it("rejects private imports, layer inversions and cross-package source imports", () => {
    const issues = repository({
      "apps/web/src/app/main.ts": 'import "@monoatlas/analyzer/src/private.js";',
      "apps/web/src/features/orders/domain/order.ts": 'import "@web/features/orders/ui/view.js";',
      "apps/web/src/features/orders/ui/view.ts": 'import "../../../../../../packages/analyzer/src/features/rules/domain/registry/index.js";',
    }).join("\n");
    expect(issues).toContain("Layer domain cannot depend on ui");
    expect(issues).toContain("not a declared public package export");
    expect(issues).toContain("crosses a package boundary");
  });

  it("rejects bare and prefixed Node built-ins reachable through browser exports", () => {
    const issues = repository({
      "packages/analyzer/src/public/architecture.js": 'export { architecture } from "#src/features/architecture/domain/index.js";',
      "packages/analyzer/src/features/architecture/domain/index.js": 'import "#src/features/architecture/domain/read.js";',
      "packages/analyzer/src/features/architecture/domain/read.js": 'import "#src/features/architecture/domain/runtime.js";',
      "packages/analyzer/src/features/architecture/domain/runtime.js": 'import fs from "fs"; import path from "node:path";',
    });
    expect(issues.some((issue) => issue.includes("runtime.js") && issue.includes("reachable from a browser export"))).toBe(true);
  });

  it("recognizes web imports into sibling workspaces and attributes only the actual boundary violation", () => {
    const issues = repository({
      "apps/web/src/app/routes.ts": 'import "../../../../packages/workspace-routes/src/index.js";',
      "packages/cli/src/main.js": 'import "../../analyzer/src/features/architecture/domain/repository-model.js";',
    });
    for (const file of ["apps/web/src/app/routes.ts", "packages/cli/src/main.js"]) {
      const findings = issues.filter((issue) => issue.startsWith(file));
      expect(findings).toEqual([expect.stringContaining("crosses a package boundary")]);
    }
  });

  it("limits the shared-only requirement to the web shared root", () => {
    const issues = repository({
      "apps/web/src/features/orders/ui/shared/format.ts": 'import "@web/features/orders/domain/order.js";',
      "apps/web/src/features/orders/domain/order.ts": "export const order = {};",
      "apps/web/src/shared/lib/format.ts": 'import "@web/features/orders/domain/order.js";',
    });
    expect(issues.filter((issue) => issue.includes("Shared code may only"))).toEqual([
      expect.stringContaining("apps/web/src/shared/lib/format.ts"),
    ]);
  });

  it("keeps browser data exports independent of third-party runtime adapters", () => {
    const issues = repository({
      "packages/analyzer/src/public/architecture.js": 'export { architecture } from "#src/features/architecture/domain/index.js";',
      "packages/analyzer/src/features/architecture/domain/index.js": 'import "#src/features/architecture/domain/read.js";',
      "packages/analyzer/src/features/architecture/domain/read.js": 'import adapter from "runtime-adapter";',
    }).join("\n");
    expect(issues).toContain("independent of runtime packages such as runtime-adapter");
  });

  it("audits the installed pure glob dependency and rejects a transitive Node import", () => {
    const files = {
      "packages/analyzer/src/features/architecture/domain/index.js": 'import { Minimatch } from "minimatch"; export const architecture = new Minimatch("**");',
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
      "packages/analyzer/src/features/configuration/domain/index.js": 'import { Configuration } from "#src/features/configuration/domain/contracts.js"; export { Configuration };',
      "packages/analyzer/src/features/configuration/domain/contracts.js": "export class Configuration {}",
    })).toEqual([]);

    const issues = repository({
      "packages/analyzer/src/features/configuration/domain/index.js": 'import { Configuration } from "#src/features/configuration/domain/contracts.js"; export { Configuration };',
      "packages/analyzer/src/features/configuration/domain/contracts.js": 'import { serialize } from "#src/features/seed/infrastructure/adapters/out/generation/serialize.js"; export class Configuration { static serialize = serialize; }',
      "packages/analyzer/src/features/seed/infrastructure/adapters/out/generation/serialize.js": "export const serialize = (value) => JSON.stringify(value);",
    }).join("\n");
    expect(issues).toContain("Analyzer domain may import only domain");
  });

  it("keeps normalizeScaffolding's real dependency closure domain-only and runtime-free", () => {
    const closure = importClosure("features/architecture/domain/scaffolding.ts");
    expect(closure.files.length).toBeGreaterThan(1);
    expect(closure.files.every((file) => file.startsWith(path.join(analyzerSource, "features") + path.sep) && file.includes(`${path.sep}domain${path.sep}`))).toBe(true);
    expect(closure.files.some((file) => /[\\/](?:application|generation|composition)[\\/]/.test(file))).toBe(false);
    expect(closure.runtimeImports).toEqual([]);
  });

  it("allows declared layered dependencies and a public re-export facade", () => {
    expect(repository({
      "packages/analyzer/src/features/analysis/application/use-case.js": 'import semver from "semver"; import { architecture as model } from "#src/features/architecture/index.js"; export const useCase = [semver, model];',
      "packages/analyzer/src/features/repository/infrastructure/adapters/out/store.js": 'import fs from "node:fs"; import { architecture } from "#src/features/architecture/index.js"; export const store = [fs, architecture];',
      "packages/analyzer/src/features/repository/composition/operations/store.js": 'import { store } from "#src/features/repository/infrastructure/adapters/out/store.js"; export const read = () => store;',
      "packages/analyzer/src/features/repository/index.ts": 'export { read as store } from "#src/features/repository/composition/operations/store.js";',
      "packages/analyzer/src/features/analysis/composition/wire.js": 'import { store } from "#src/features/repository/index.js"; export const service = store;',
      "packages/analyzer/src/features/analysis/index.ts": 'export { service as value } from "#src/features/analysis/composition/wire.js";',
    })).toEqual([]);
  });

  it("rejects application-to-infrastructure imports, Node and tool executors in inner layers", () => {
    const issues = repository({
      "packages/analyzer/src/features/architecture/domain/model.js": 'import fs from "node:fs"; export const model = fs;',
      "packages/analyzer/src/features/analysis/application/use-case.js": 'import "#src/features/repository/infrastructure/adapters/out/store.js"; import "eslint-plugin-react"; import "typescript-eslint"; import "eslint-import-resolver-typescript"; import "@vitest/eslint-plugin"; import "@tanstack/eslint-plugin-query";',
      "packages/analyzer/src/features/repository/infrastructure/adapters/out/store.js": "export const store = {};",
    }).join("\n");
    expect(issues).toContain("Analyzer application may import only domain and application");
    expect(issues).toContain("Domain modules cannot depend on Node runtime modules");
    for (const executor of ["eslint-plugin-react", "typescript-eslint", "eslint-import-resolver-typescript", "@vitest/eslint-plugin", "@tanstack/eslint-plugin-query"]) {
      expect(issues).toContain(`concrete tool executors such as ${executor}`);
    }
  });

  it("allows directional ports and adapters and rejects missing or invalid directions", () => {
    expect(repository({
      "packages/analyzer/src/features/testing/application/ports/in/operations.js": "export const operations = {};",
      "packages/analyzer/src/features/testing/application/ports/out/store.js": "export const store = {};",
      "packages/analyzer/src/features/analysis/infrastructure/adapters/in/provider-worker.js": 'import { Worker } from "node:worker_threads"; export const worker = Worker;',
      "packages/analyzer/src/features/analysis/infrastructure/adapters/out/checks/check.js": "export const check = {};",
    }, [
      "packages/analyzer/src/features/testing/application/ports",
      "packages/analyzer/src/features/analysis/infrastructure/adapters/in",
    ])).toEqual([]);

    const issues = repository({
      "packages/analyzer/src/features/testing/application/ports/unknown/store.js": "export const store = {};",
      "packages/analyzer/src/features/analysis/infrastructure/worker.js": "export const worker = {};",
      "packages/analyzer/src/features/analysis/infrastructure/adapters/sideways/worker.js": "export const worker = {};",
      "packages/analyzer/src/features/analysis/infrastructure/adapters/out/mystery/worker.js": "export const worker = {};",
    }).join("\n");
    expect(issues).toContain("Application ports in features/testing/application/ports/unknown");
    expect(issues).toContain("must be under adapters/in or adapters/out");
    expect(issues).toContain("Infrastructure adapter group analysis/mystery is not declared");
  });

  it("keeps outbound adapters independent of inbound adapters", () => {
    const issues = repository({
      "packages/analyzer/src/features/analysis/infrastructure/adapters/out/checks/runner.js": 'import "#src/features/analysis/infrastructure/adapters/in/provider-worker.js";',
      "packages/analyzer/src/features/analysis/infrastructure/adapters/in/provider-worker.js": "export const worker = {};",
    }).join("\n");
    expect(issues).toContain("Infrastructure adapters cannot depend across inbound and outbound directions");
  });

  it("keeps both infrastructure directions separate and allows inbound application ports to use outbound ports", () => {
    const issues = repository({
      "packages/analyzer/src/features/analysis/infrastructure/adapters/in/consumer.js": 'import "#src/features/analysis/infrastructure/adapters/out/checks/runner.js";',
      "packages/analyzer/src/features/analysis/infrastructure/adapters/out/checks/runner.js": "export const runner = {};",
      "packages/analyzer/src/features/testing/infrastructure/adapters/in/consumer.js": 'import "#src/features/analysis/infrastructure/adapters/in/provider.js";',
      "packages/analyzer/src/features/analysis/infrastructure/adapters/in/provider.js": "export const provider = {};",
      "packages/analyzer/src/features/testing/application/ports/in/consumer.js": 'import "#src/features/testing/application/ports/out/store.js";',
      "packages/analyzer/src/features/testing/application/ports/out/store.js": "export const store = {};",
    }).join("\n");
    expect(issues).toContain("Infrastructure adapters cannot depend across inbound and outbound directions");
    expect(issues).toContain("Analyzer infrastructure owner testing cannot depend on infrastructure owner analysis");
    expect(issues).not.toContain("application/ports/in/consumer.js:");
  });

  it("rejects outbound application port dependencies on inbound ports", () => {
    const issues = repository({
      "packages/analyzer/src/features/testing/application/ports/out/consumer.js": 'import "#src/features/testing/application/ports/in/operations.js";',
      "packages/analyzer/src/features/testing/application/ports/in/operations.js": "export const operations = {};",
    }).join("\n");
    expect(issues).toContain("Outbound application ports cannot depend on inbound ports");
  });

  it("rejects future linter executors from domain and application layers", () => {
    const issues = repository({
      "packages/analyzer/src/features/architecture/domain/model.js": 'import "oxlint"; import "@oxlint/binding"; import "biome"; import "@biomejs/biome";',
      "packages/analyzer/src/features/analysis/application/use-case.js": 'import "oxlint/config"; import "@oxlint/core"; import "@biomejs/js-api";',
      "packages/analyzer/src/features/repository/infrastructure/adapters/out/effects.js": 'import "eslint"; import "oxlint"; import "@biomejs/biome";',
    }).join("\n");
    for (const executor of ["oxlint", "@oxlint/binding", "biome", "@biomejs/biome", "@oxlint/core", "@biomejs/js-api"]) {
      expect(issues).toContain(`concrete tool executors such as ${executor}`);
    }
    expect(issues).toContain("Repository observation modules cannot depend directly on lint executors such as eslint");
    expect(issues).toContain("Repository observation modules cannot depend directly on lint executors such as oxlint");
    expect(issues).toContain("Repository observation modules cannot depend directly on lint executors such as @biomejs/biome");
  });

  it("resolves analyzer test aliases and prevents packages from exporting test files", () => {
    const issues = repository({
      "packages/analyzer/src/features/architecture/domain/model.js": 'import "#tests/unit.test.js"; import "#src/../tests/escaped.test.js"; import "../../../../tests/relative.test.js"; import "#testing/unit.test.js"; import "#testing/$unit.test.js"; import "#typed/unit.test.js"; import "#specific-test";',
      "packages/analyzer/tests/unit.test.js": "export const testOnly = true;",
      "packages/analyzer/tests/escaped.test.js": "export const escapedTestOnly = true;",
      "packages/analyzer/tests/relative.test.js": "export const relativeTestOnly = true;",
      "packages/analyzer/tests/alias.unit.test.js": "export const aliasTestOnly = true;",
      "packages/analyzer/tests/$unit.test.js": "export const dollarAliasTestOnly = true;",
      "packages/analyzer/src/features/architecture/domain/unit.test.js": "export const typedAliasTestOnly = true;",
      "packages/analyzer/tests/specific.test.js": "export const specificTestOnly = true;",
    }, [], { "./tests/*": "./tests/*" }, {
      "#testing/*": "./tests/*",
      "#typed/*": { types: "./tests/*", default: "./src/features/architecture/domain/*" },
      "#specific-test": "./tests/specific.test.js",
    }).join("\n");
    expect(issues).toContain("Production code imports test code through #tests/unit.test.js");
    expect(issues).toContain("Production code imports test code through #src/../tests/escaped.test.js");
    expect(issues).toContain("Production code imports test code through ../../../../tests/relative.test.js");
    expect(issues).toContain("Production code imports test code through #testing/unit.test.js");
    expect(issues).toContain("Production code imports test code through #testing/$unit.test.js");
    expect(issues).toContain("Production code imports test code through #typed/unit.test.js");
    expect(issues).toContain("Production code imports test code through #specific-test");
    expect(issues).toContain("Export ./tests/* exposes package test files");
  });

  it("checks external and every local package-import target with exact alias precedence", () => {
    const issues = repository({
      "packages/analyzer/src/features/architecture/domain/model.js": 'import "#engine"; import "#conditions/server"; import "#selected/specific";',
      "packages/analyzer/src/features/architecture/domain/server-contract.js": "export const contract = {};",
      "packages/analyzer/src/features/architecture/domain/specific.js": "export const specific = {};",
      "packages/analyzer/src/features/repository/infrastructure/adapters/out/server-adapter.js": "export const adapter = {};",
    }, [], {}, {
      "#engine": "eslint",
      "#conditions/*": { node: "./src/features/architecture/domain/server-contract.js", default: "./src/features/repository/infrastructure/adapters/out/server-adapter.js" },
      "#selected/*": "./src/features/repository/infrastructure/adapters/out/*",
      "#selected/specific": "./src/features/architecture/domain/specific.js",
    }).join("\n");
    expect(issues).toContain("concrete tool executors such as eslint");
    expect(issues).toContain("Analyzer domain may import only domain");
    expect(repository({
      "packages/analyzer/src/features/architecture/domain/model.js": 'import "#selected/specific";',
      "packages/analyzer/src/features/architecture/domain/specific.js": "export const specific = {};",
      "packages/analyzer/src/features/repository/infrastructure/adapters/out/specific.js": "export const fallback = {};",
    }, [], {}, {
      "#selected/*": "./src/features/repository/infrastructure/adapters/out/*",
      "#selected/specific": "./src/features/architecture/domain/specific.js",
    })).toEqual([]);
  });

  it("validates declared package exports and package boundaries through external aliases", () => {
    const issues = repository({
      "packages/cli/src/run-cli.js": 'import "#private-api"; import "#public-api";',
      "packages/analyzer/src/features/architecture/domain/model.js": 'import "#self-api";',
    }, [], {}, { "#self-api": "@monoatlas/analyzer/architecture" }, {
      "#private-api": "@monoatlas/analyzer/private",
      "#public-api": "@monoatlas/analyzer/architecture",
    }).join("\n");
    expect(issues).toContain("Import @monoatlas/analyzer/private is not a declared public package export");
    expect(issues).toContain("Analyzer modules cannot depend on application packages or import their own package facade");
    expect(issues).not.toContain("Import @monoatlas/analyzer/architecture is not a declared public package export");
  });

  it("follows browser-specific package-import conditions from browser exports", () => {
    const safe = repository({
      "packages/analyzer/src/features/architecture/domain/index.js": 'import "#renderer"; export const architecture = {};',
      "packages/analyzer/src/features/architecture/domain/browser-entry.js": "export const browserEntry = true;",
    }, [], {}, { "#renderer": { node: { require: "node-runtime" }, browser: "./src/features/architecture/domain/browser-entry.js", default: "some-runtime" } });
    expect(safe).toEqual([]);

    const unsafe = repository({
      "packages/analyzer/src/features/architecture/domain/index.js": 'import "#renderer"; export const architecture = {};',
      "packages/analyzer/src/features/architecture/domain/browser-entry.js": 'import "node:fs"; export const browserEntry = true;',
    }, [], {}, { "#renderer": { browser: "./src/features/architecture/domain/browser-entry.js", default: "some-runtime" } }).join("\n");
    expect(unsafe).toContain("reachable from a browser export and cannot import Node runtime modules");

    const manifestOrder = repository({
      "packages/analyzer/src/features/architecture/domain/index.js": 'import "#renderer"; export const architecture = {};',
      "packages/analyzer/src/features/architecture/domain/browser-entry.js": "export const browserEntry = true;",
    }, [], {}, { "#renderer": { default: "node-runtime", browser: "./src/features/architecture/domain/browser-entry.js" } }).join("\n");
    expect(manifestOrder).toContain("Browser data exports must remain independent of runtime packages such as node-runtime");
  });

  it("rejects application imports from composition", () => {
    const issues = repository({
      "packages/analyzer/src/features/analysis/application/use-case.js": 'import "#src/features/analysis/composition/wire.js";',
      "packages/analyzer/src/features/analysis/composition/wire.js": "export const service = {};",
    }).join("\n");
    expect(issues).toContain("Analyzer application may import only domain and application");
  });

  it("requires declared feature and layer placement for empty and import-free analyzer source areas", () => {
    const issues = repository({
      "packages/analyzer/src/features/unknown/domain/file.js": "export const value = 1;",
      "packages/analyzer/src/orphan.json": "{}",
    }, ["packages/analyzer/src/features/architecture/unknown-layer"] ).join("\n");
    expect(issues).toContain("has no declared feature owner");
    expect(issues).toContain("has no declared feature and layer");
    expect(issues).toContain("orphan.json");
  });

  it("checks empty public directories while allowing unused declared feature scaffolding", () => {
    const issues = repository({}, [
      "packages/analyzer/src/features/architecture/domain",
      "packages/analyzer/src/features/testing/application/ports",
      "packages/analyzer/src/public/private",
    ]).join("\n");
    expect(issues).toContain("Public directory private is not declared by a package export");
    expect(issues).not.toContain("features/architecture/domain");
    expect(issues).not.toContain("features/testing/application/ports");
  });

  it("checks ownership of non-code files while accepting catalog data under its owner", () => {
    const issues = repository({
      "packages/analyzer/src/orphan.json": "{}",
      "packages/analyzer/src/features/unknown/domain/catalog.json": "{}",
      "packages/analyzer/src/features/architecture/domain/catalog.json": "{}",
    }).join("\n");
    expect(issues).toContain("orphan.json has no declared feature owner");
    expect(issues).toContain("features/unknown/domain/catalog.json");
    expect(issues).not.toContain("packages/analyzer/src/features/architecture/domain/catalog.json");
  });

  it("rejects source files and directories outside the layered architecture", () => {
    const issues = repository({
      "packages/analyzer/src/features/architecture/domain/model.js": 'import "#src/repository/legacy.js";',
      "packages/analyzer/src/repository/legacy.js": 'import "#src/features/architecture/domain/model.js";',
    }).join("\n");
    expect(issues).toContain("has no declared feature owner");
    expect(issues).not.toContain("packages/analyzer/src/features/architecture/domain/model.js:");
  });

  it("keeps repository, knip and workspace adapters independent of ESLint ownership", () => {
    const issues = repository({
      "packages/analyzer/src/features/repository/infrastructure/adapters/out/checks/lint.js": 'import "#src/features/analysis/infrastructure/adapters/out/eslint/runner.js";',
      "packages/analyzer/src/features/analysis/infrastructure/adapters/out/knip/knip.js": 'import "#src/features/analysis/infrastructure/adapters/out/eslint/base-scaffold.js";',
      "packages/analyzer/src/features/changes/infrastructure/adapters/out/workspace/change-planning.js": 'import "#src/features/analysis/infrastructure/adapters/out/eslint/library-integration-settings.js";',
      "packages/analyzer/src/features/analysis/infrastructure/adapters/out/eslint/runner.js": "export const run = () => {};",
      "packages/analyzer/src/features/analysis/infrastructure/adapters/out/eslint/base-scaffold.js": "export const scaffold = () => {};",
      "packages/analyzer/src/features/analysis/infrastructure/adapters/out/eslint/library-integration-settings.js": "export const integrations = {};",
    }).join("\n");
    expect(issues).toContain("Analyzer infrastructure owner repository cannot depend on infrastructure owner analysis/eslint");
    expect(issues).toContain("Analyzer infrastructure owner analysis/knip cannot depend on infrastructure owner analysis/eslint");
    expect(issues).toContain("Analyzer infrastructure owner changes/workspace cannot depend on infrastructure owner analysis/eslint");
  });

  it("keeps moved repository checks and operation observers free of direct lint executors", () => {
    const issues = repository({
      "packages/analyzer/src/features/analysis/infrastructure/adapters/out/checks/lint.js": 'import "eslint";',
      "packages/analyzer/src/features/analysis/infrastructure/adapters/out/operation-contracts/lint.js": 'import "@typescript-eslint/parser";',
    }).join("\n");
    expect(issues).toContain("Repository observation modules cannot depend directly on lint executors such as eslint");
    expect(issues).toContain("Repository observation modules cannot depend directly on lint executors such as @typescript-eslint/parser");
  });

  it("prevents layer internals from importing their own public facade", () => {
    const issues = repository({
      "packages/analyzer/src/features/architecture/domain/model.js": 'import "#src/public/layered/index.js";',
      "packages/analyzer/src/public/layered/index.js": 'export { model } from "#src/features/architecture/domain/model.js";',
    }).join("\n");
    expect(issues).toContain("Analyzer internals cannot import public facades");
    expect(issues).not.toContain("Analyzer domain may import only");
  });

  it("prevents public facades from depending on another public facade", () => {
    const issues = repository({
      "packages/analyzer/src/public/architecture.js": 'export { service } from "#src/public/layered/index.js";',
      "packages/analyzer/src/public/layered/index.js": 'export { model } from "#src/features/architecture/domain/model.js";',
      "packages/analyzer/src/features/architecture/domain/model.js": "export const model = {};",
    }).join("\n");
    expect(issues).toContain("Public facades cannot depend on other public facades");
    expect(issues).not.toContain("Analyzer public may import only");
  });

  it("enforces same-layer owner dependencies while allowing declared infrastructure adapters", () => {
    const issues = repository({
      "packages/analyzer/src/features/seed/infrastructure/adapters/out/generation/render.js": 'import "#src/features/changes/infrastructure/adapters/out/workspace/scaffold.js";',
      "packages/analyzer/src/features/changes/infrastructure/adapters/out/workspace/scaffold.js": "export const scaffold = {};",
    }).join("\n");
    expect(issues).toContain("Analyzer infrastructure owner seed/generation cannot depend on infrastructure owner changes/workspace");
    expect(repository({
      "packages/analyzer/src/features/analysis/infrastructure/adapters/out/knip/knip.js": 'import { packageContext } from "#src/features/repository/index.js";',
      "packages/analyzer/src/features/repository/index.ts": 'export { packageContext } from "#src/features/repository/composition/operations/package-context.js";',
      "packages/analyzer/src/features/repository/composition/operations/package-context.js": "export const packageContext = {};",
    })).toEqual([]);
  });

  it("resolves declaration-only imports to layered domain model types", () => {
    expect(repository({
      "packages/analyzer/src/public/architecture.d.ts": 'export type { ArchitectureReferenceNode } from "#src/features/architecture/index.js";',
      "packages/analyzer/src/features/architecture/index.ts": 'export { architecture } from "#src/features/architecture/domain/index.js"; export type { ArchitectureReferenceNode } from "#src/features/architecture/domain/model.js";',
      "packages/analyzer/src/features/architecture/domain/model.d.ts": "export interface ArchitectureReferenceNode { readonly path: string }",
    })).toEqual([]);
  });

  it("rejects type-query imports of Node and private layer dependencies", () => {
    const nodeIssues = repository({
      "packages/analyzer/src/features/architecture/domain/model.d.ts": 'export type NodeStats = import("node:fs").Stats;',
    }).join("\n");
    expect(nodeIssues).toContain("Domain modules cannot depend on Node runtime modules or concrete tool executors such as node:fs");

    const privateIssues = repository({
      "packages/analyzer/src/features/architecture/domain/model.d.ts": 'export type Private = import("#src/features/repository/infrastructure/adapters/out/model.js").Private;',
      "packages/analyzer/src/features/repository/infrastructure/adapters/out/model.d.ts": "export interface Private { readonly value: string }",
    }).join("\n");
    expect(privateIssues).toContain("Analyzer domain may import only domain");
  });

  it("allows type-query facade declarations and skips erased imports in the browser closure", () => {
    expect(repository({
      "packages/analyzer/src/public/architecture.d.ts": 'export type Architecture = import("#src/features/architecture/index.js").Architecture;',
      "packages/analyzer/src/features/architecture/domain/model.d.ts": 'export type Architecture = import("#src/features/architecture/domain/contracts.js").Architecture;',
      "packages/analyzer/src/features/architecture/domain/contracts.d.ts": 'export type Architecture = import("#src/features/architecture/domain/model.js").Architecture;',
      "packages/analyzer/src/features/architecture/index.ts": 'export type { Architecture } from "#src/features/architecture/domain/model.js";',
      "packages/analyzer/src/public/architecture.js": 'export { value } from "#src/features/analysis/comparison.js";',
      "packages/analyzer/src/features/analysis/comparison.ts": 'export { value } from "#src/features/analysis/composition/architecture.js";',
      "packages/analyzer/src/features/analysis/composition/architecture.js": 'export { value } from "#src/features/analysis/composition/types.ts";',
      "packages/analyzer/src/features/analysis/composition/types.ts": 'export type NodeStats = import("node:fs").Stats; export const value = 1;',
    })).toEqual([]);
  });
});

describe("feature contracts", () => {
  const features = "packages/analyzer/src/features/";
  const root = features + "diagnostics/index.ts";
  const importer = features + "analysis/application/report.ts";
  const own = features + "diagnostics/domain/own.ts";
  const restricted = features + "changes/composition/private.ts";
  const entry = "#src/features/diagnostics/index.js";

  it("accepts all declared roots, nested indexes, a JS root during migration and named lazy access", () => {
    expect(repository({
      [root]: null,
      [features + "diagnostics/index.js"]: 'export { value as result } from "#src/features/diagnostics/domain/fixture.js";',
      [importer]: 'const { result: report } = await import("#src/features/diagnostics/index.js");',
    })).toEqual([]);
  });

  it.each([
    [root, null, "Missing feature root"],
    [importer, 'import type { value } from "#src/features/diagnostics/domain/fixture.js";', "Use a declared entry of diagnostics"],
    [own, 'export type Result = import("#src/features/diagnostics/index.js").value;', "instead of your own entry"],
    [restricted, 'import { value } from "#src/features/diagnostics/index.js";', "outside the declared audience"],
  ])("attributes an independent contract violation to %s", (file, source, message) => {
    const issues = repository({ [file]: source });
    expect(issues).toEqual([expect.stringContaining(file + ": ")]);
    expect(issues[0]).toContain(message);
  });

  it("rejects orphan declarations, duplicate, empty and undeclared entries", () => {
    const issues = repository({
      [root]: "export {};",
      [features + "diagnostics/index.js"]: "export {};",
      [features + "diagnostics/private.ts"]: "export {};",
      [features + "configuration/paths.ts"]: null,
    }).join("\n");
    expect(issues).toContain("Duplicate feature entry");
    expect(issues).toContain("Undeclared feature entry");
    expect(issues).toContain("Orphan entry declaration");
    expect(issues).toContain("Feature entry needs resolvable named exports");
  });

  it("tracks literal loads and aliases, and reports unverifiable computed imports", () => {
    for (const source of [
      'const { value } = require("#hidden");',
      'export { value } from "#hidden";',
      'await import("#hidden");',
      'import { value } from "../../diagnostics/domain/fixture.js";',
    ]) {
      expect(repository({ [importer]: source }, [], {}, { "#hidden": "./src/features/diagnostics/domain/fixture.js" }).join("\n"))
        .toContain("Use a declared entry of diagnostics");
    }
    expect(repository({
      [features + "analysis/application/jsdoc.js"]: '/** @type {import("#src/features/diagnostics/domain/fixture.js").value} */ const item = 1;',
    }).join("\n")).toContain("Use a declared entry of diagnostics");
    expect(repository({ [importer]: "await import(choice);" }).join("\n")).toContain("Computed module load needs ownership review");
  });

  it.each([
    'import { createRequire } from "node:module"; const load = createRequire(import.meta.url);',
    'import { createRequire as make } from "module"; const load = make(import.meta.url);',
    'import * as Module from "node:module"; const make = Module.createRequire; const load = make(import.meta.url);',
    'import Module from "node:module"; const reader = Module.createRequire(import.meta.url); const load = reader;',
    'import Module from "node:module"; const { createRequire: make } = Module; const load = make(import.meta.url);',
    'import { default as Module } from "module"; const { createRequire } = Module; const load = createRequire(import.meta.url);',
    'import * as Module from "module"; const load = Module["createRequire"](import.meta.url);',
    'const { createRequire: make } = await import("node:module"); const load = make(import.meta.url);',
    'const { createRequire: make } = require("module"); const load = make(import.meta.url);',
  ])("recognizes the loader binding in %s", (setup) => {
    const file = features + "analysis/composition/load.js";
    const inspect = (call) => repository({ [file]: setup + "\n" + call });
    expect(inspect('load("#src/features/diagnostics/domain/fixture.js");'))
      .toEqual([expect.stringContaining(file + ": Use a declared entry of diagnostics")]);
    expect(inspect('const { value } = load("#src/features/diagnostics/index.js");')).toEqual([]);
    expect(inspect("load(choice);")).toEqual([expect.stringContaining("Computed module load needs ownership review")]);
    expect(inspect('function unrelated(load) { load("#src/features/diagnostics/domain/fixture.js"); }')).toEqual([]);
  });

  it("recognizes an inline aliased createRequire call and ignores unrelated factories", () => {
    const file = features + "analysis/composition/load.ts";
    const call = 'make(import.meta.url)("#src/features/diagnostics/domain/fixture.js");';
    expect(repository({ [file]: 'import { createRequire as make } from "node:module"; ' + call }))
      .toEqual([expect.stringContaining(file + ": Use a declared entry of diagnostics")]);
    expect(repository({ [file]: 'import { createRequire as make } from "unrelated"; ' + call })).toEqual([]);
  });

  it("resolves renamed, mixed and erased exports to the defining layer", () => {
    const issues = repository({
      [features + "architecture/index.ts"]: 'export { architecture } from "#src/features/architecture/domain/index.js"; export type { Mixed as Meta } from "#src/features/architecture/domain/alias.js";',
      [features + "architecture/domain/alias.ts"]: 'import type { Model as Original } from "#src/features/architecture/composition/model.js"; export type { Original as Mixed };',
      [features + "architecture/composition/model.ts"]: "export interface Model {}",
      [importer]: 'import { architecture as data, type Meta } from "#src/features/architecture/index.js";',
    });
    expect(issues).toContainEqual(expect.stringContaining(importer + ": Analyzer application may import only domain and application"));
  });

  it("checks all runtime definitions while keeping erased imports separate", () => {
    const files = {
      [features + "architecture/index.ts"]: 'export { architecture } from "#src/features/architecture/domain/index.js"; export { service } from "#src/features/architecture/composition/service.js";',
      [features + "architecture/composition/service.js"]: "export const service = 1;",
    };
    expect(repository({ ...files, [importer]: 'import type { architecture } from "#src/features/architecture/index.js";' })).toEqual([]);
    expect(repository({ ...files, [importer]: 'import { architecture } from "#src/features/architecture/index.js";' }))
      .toContainEqual(expect.stringContaining(importer + ": Analyzer application may import only domain and application"));
  });

  it("rejects opaque names, stars, circular symbol paths and facade chains", () => {
    for (const source of ['import value from "', 'import * as value from "', 'import { absent } from "']) {
      expect(repository({ [importer]: source + entry + '";' }).join("\n")).toContain("Cannot verify ownership");
    }
    expect(repository({ [root]: 'export * from "#src/features/diagnostics/domain/fixture.js";' }).join("\n"))
      .toContain("thin re-export facades");
    expect(repository({ [features + "diagnostics/domain/fixture.js"]: 'export { value } from "#src/features/diagnostics/domain/fixture.js";' }).join("\n"))
      .toContain("circular re-exports");
    expect(repository({ [root]: 'export { value } from "#src/features/configuration/index.js";' }).join("\n"))
      .toContain("Feature entries cannot depend on other feature entries");
  });

  it("restricts browser entries transitively even for unused names and passes run-events through web", () => {
    const web = { "apps/web/src/app/events.ts": 'import { value } from "@monoatlas/analyzer/run-events";' };
    expect(repository(web)).toEqual([]);
    const issues = repository({
      ...web,
      [features + "analysis/run-events.ts"]: 'export { value } from "#src/features/analysis/domain/fixture.js"; export { other } from "#src/features/analysis/composition/runtime.js";',
      [features + "analysis/composition/runtime.js"]: 'import { value } from "#src/features/repository/index.js"; export const other = value;',
      [features + "repository/composition/fixture.js"]: 'import "node:fs"; export const value = 2;',
    }).join("\n");
    expect(issues).toContain("Browser code reaches the Node entry repository/index");
    expect(issues).toContain("reachable from a browser export");
  });

  it("follows empty imports emitted by verbatimModuleSyntax for inline type names", () => {
    const file = features + "analysis/domain/fixture.ts";
    for (const statement of ['import { type Stats } from "node:fs";', 'export { type Stats } from "node:fs";']) {
      const issues = repository({ [file]: statement, [features + "analysis/domain/fixture.js"]: null });
      expect(issues.join("\n")).toContain("reachable from a browser export");
    }
    const erased = repository({ [file]: 'import type { Stats } from "node:fs";', [features + "analysis/domain/fixture.js"]: null });
    expect(erased.join("\n")).not.toContain("reachable from a browser export");
  });

  it("rejects worker launchers, computed and missing loads in the browser closure", () => {
    const issues = repository({
      [features + "analysis/domain/fixture.js"]: 'export const value = () => new globalThis.Worker("worker.js"); import(implementation); import("#src/features/analysis/domain/missing.js");',
    }).join("\n");
    expect(issues).toContain("Browser data exports must not launch workers");
    expect(issues).toContain("computed load prevents reviewing the browser closure");
    expect(issues).toContain("Browser dependency does not resolve");
  });

  it("limits XState to analysis machines and composition and keeps graph helpers in tests", () => {
    const issues = repository({
      [features + "analysis/application/state/workflows/work-machine.ts"]: 'import { setup } from "xstate";',
      [features + "analysis/composition/actors.ts"]: 'import { createActor } from "xstate";',
      [features + "analysis/domain/report.ts"]: 'import type { Actor } from "xstate";',
      [features + "analysis/application/state/workflows/run-machine.ts"]: 'import "xstate/graph";',
      [features + "changes/application/worker.ts"]: 'import "xstate";',
      "packages/analyzer/tests/machine.ts": 'import "xstate/graph";',
    });
    expect(issues).toHaveLength(3);
    for (const name of ["report.ts", "run-machine.ts", "worker.ts"]) {
      expect(issues).toContainEqual(expect.stringContaining(name + ": Use XState only"));
    }
  });
});
