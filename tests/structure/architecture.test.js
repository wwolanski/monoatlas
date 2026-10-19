import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getArchitectureIssues } from "../../scripts/check-architecture.mjs";

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function repository(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-boundaries-"));
  roots.push(root);
  const manifests = {
    "packages/analyzer/package.json": { exports: { ".": "./src/index.js", "./architecture": "./src/architecture/index.js", "./registry": { browser: "./src/registry/index.js", default: "./src/registry/index.js" } } },
    "packages/cli/package.json": { exports: { ".": "./src/run-cli.js" } },
    "apps/web/package.json": { private: true },
  };
  for (const [name, source] of Object.entries({
    ...Object.fromEntries(Object.entries(manifests).map(([file, manifest]) => [file, JSON.stringify(manifest)])),
    "packages/analyzer/src/architecture/index.js": "export const architecture = {};",
    "packages/analyzer/src/registry/index.js": "export const registry = {};",
    ...files,
  })) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), source);
  }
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
      "apps/web/src/features/orders/ui/view.ts": 'import "../../../../../../packages/analyzer/src/registry/index.js";',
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
});
