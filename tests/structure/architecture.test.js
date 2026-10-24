import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getArchitectureIssues } from "../../scripts/check-architecture.mjs";

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function repository(files, directories = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-boundaries-"));
  roots.push(root);
  const manifests = {
    "packages/analyzer/package.json": { exports: { ".": "./src/index.js", "./architecture": "./src/architecture/index.js", "./registry": { browser: "./src/domain/rules/registry/index.js", default: "./src/domain/rules/registry/index.js" }, "./layered": "./src/public/layered/index.js" } },
    "packages/cli/package.json": { exports: { ".": "./src/run-cli.js" } },
    "apps/web/package.json": { private: true },
  };
  for (const [name, source] of Object.entries({
    ...Object.fromEntries(Object.entries(manifests).map(([file, manifest]) => [file, JSON.stringify(manifest)])),
    "packages/analyzer/src/architecture/index.js": "export const architecture = {};",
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
      "packages/analyzer/src/architecture/index.js": 'import "#src/architecture/read.js";',
      "packages/analyzer/src/architecture/read.js": 'import fs from "fs"; import path from "node:path";',
    });
    expect(issues.some((issue) => issue.includes("read.js") && issue.includes("reachable from a browser export"))).toBe(true);
  });

  it("rejects runtime cycles and dependencies from providers back to orchestration", () => {
    const issues = repository({
      "packages/analyzer/src/analysis/check.js": 'import "#src/providers/check.js";',
      "packages/analyzer/src/providers/check.js": 'import "#src/analysis/check.js";',
    }).join("\n");
    expect(issues).toContain("Runtime import cycle");
    expect(issues).toContain("providers cannot depend on analysis");
  });

  it("keeps browser data exports independent of third-party runtime adapters", () => {
    const issues = repository({
      "packages/analyzer/src/architecture/index.js": 'import adapter from "runtime-adapter";',
    }).join("\n");
    expect(issues).toContain("independent of runtime packages such as runtime-adapter");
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

  it("requires explicit owners for empty and import-free analyzer source areas", () => {
    const issues = repository({
      "packages/analyzer/src/domain/unlisted/file.js": "export const value = 1;",
      "packages/analyzer/src/unassigned.js": "export const orphan = 1;",
    }, ["packages/analyzer/src/undocumented-empty"] ).join("\n");
    expect(issues).toContain("Analyzer domain owner unlisted is not declared");
    expect(issues).toContain("Analyzer source directory undocumented-empty has no declared owner");
    expect(issues).toContain("Analyzer source file unassigned.js has no declared owner");
  });

  it("checks ownership of non-code files while accepting catalog data under its owner", () => {
    const issues = repository({
      "packages/analyzer/src/unassigned.json": "{}",
      "packages/analyzer/src/domain/unlisted.json": "{}",
      "packages/analyzer/src/domain/architecture/catalog.json": "{}",
    }).join("\n");
    expect(issues).toContain("Analyzer source file unassigned.json has no declared owner");
    expect(issues).toContain("Analyzer domain owner unlisted.json is not declared");
    expect(issues).not.toContain("packages/analyzer/src/domain/architecture/catalog.json");
  });

  it("rejects dependencies in both directions across the legacy migration boundary", () => {
    const issues = repository({
      "packages/analyzer/src/domain/architecture/model.js": 'import "#src/architecture/index.js";',
      "packages/analyzer/src/architecture/index.js": 'import "#src/domain/architecture/model.js";',
    }).join("\n");
    expect(issues.match(/cannot depend on legacy modules, and legacy modules cannot depend on layered code/g)).toHaveLength(2);
  });

  it("limits migration exceptions to their exact importer and target", () => {
    const descriptor = "packages/analyzer/src/infrastructure/eslint/integration-descriptors.js";
    expect(repository({
      [descriptor]: "export const integrations = [];",
      "packages/analyzer/src/analysis/control-coverage.js": 'import "#src/infrastructure/eslint/integration-descriptors.js";',
    })).toEqual([]);
    const issues = repository({
      [descriptor]: "export const integrations = [];",
      "packages/analyzer/src/infrastructure/eslint/other-descriptors.js": "export const integrations = [];",
      "packages/analyzer/src/analysis/control-coverage.js": 'import "#src/infrastructure/eslint/other-descriptors.js";',
      "packages/analyzer/src/analysis/other-coverage.js": 'import "#src/infrastructure/eslint/integration-descriptors.js";',
    }).join("\n");
    expect(issues.match(/Keep the migration boundary explicit/g)).toHaveLength(2);
  });

  it("prevents layer internals from importing their own public facade", () => {
    const issues = repository({
      "packages/analyzer/src/domain/architecture/model.js": 'import "#src/public/layered/index.js";',
      "packages/analyzer/src/public/layered/index.js": 'export { model } from "#src/domain/architecture/model.js";',
    }).join("\n");
    expect(issues).toContain("Analyzer internals cannot import public facades");
  });
});
