import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import { stringify } from "yaml";

import { editChangePlanConfig, readChangePlanConfig, writeVersion3ChangeFixture } from "#tests/support/change-plan-config.js";
import { readManifest } from "#tests/support/changes-documents.js";
import { authorRepositoryConfiguration, type AuthoredRepositoryConfig } from "@monoatlas/analyzer/architecture";
import {
  planRepositoryChange,
  saveRepositoryChangePlan,
  seedWorkspace,
  validateRepositoryChangePlan,
} from "@monoatlas/analyzer/workspace";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

interface Fixture {
  applications: { client: { architecture: { features: Record<string, {
    presets: Record<string, { preset: string }>; decisions: Record<string, string>;
  }> }; rules: Record<string, unknown> } };
  packages: { domain: { architecture: {
    extensions: Record<string, boolean>;
    decisions: { layout: string; layers: Record<string, string> };
    features?: Record<string, { extensions: { "ports-and-adapters": boolean }; decisions: {
      "ports-and-adapters-layout": null | "directional"; portable: null; "public-entries"?: string[];
    } }>;
  } } };
  tooling: { alias: string };
}

const roots: string[] = [];
const appScope = { kind: "application", applicationId: "client" };
const simple = { presets: { "backend-integration": { preset: "simple", version: 1 } } };

function rootWithOrders(starters = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-change-plan-"));
  roots.push(root);
  seedWorkspace(root, {
    featureName: "orders",
    featureNames: ["orders", "billing"],
    applications: { client: { kind: "react-client", root: "client" } },
    selection: { starters },
    architecture: {
      version: 2,
      extensions: { "backend-integration": true },
      features: { orders: structuredClone(simple), billing: structuredClone(simple) },
    },
  });
  writeVersion3ChangeFixture(root);
  const billing = path.join(root, "client/src/features/billing");
  fs.mkdirSync(path.join(billing, "infrastructure/api"), { recursive: true });
  fs.writeFileSync(path.join(billing, "index.ts"), "// sibling boundary\n");
  fs.writeFileSync(path.join(billing, "infrastructure/api/billing.ts"), "export const billing = true;\n");
  return root;
}

function rootWithPackage() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-architecture-plan-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, ".monoatlas"), { recursive: true });
  const config = repositoryModelConfig({ apps: [], servers: [], unmanaged: [], packages: [
    { id: "domain", workspaceId: "domain", root: "packages/domain", name: "@example/domain", capabilities: ["node"] },
  ] });
  config.packages.domain.policy.layout = "layered";
  const authored = authorRepositoryConfiguration(config);
  fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), stringify(authored));
  write(root, "package.json", JSON.stringify({ name: "fixture", private: true, workspaces: ["packages/*"] }, null, 2));
  write(root, "packages/domain/package.json", JSON.stringify({ name: "@example/domain", version: "1.0.0", type: "module" }, null, 2));
  write(root, "packages/domain/src/index.ts", "export const value = true;\n");
  return root;
}

function write(root: string, relative: string, contents: string) {
  const absolute = path.join(root, relative);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, contents);
  return absolute;
}

function editConfig(root: string, edit: (config: Fixture) => void) {
  editChangePlanConfig<Fixture>(root, edit);
}

afterEach(() => {
  vi.restoreAllMocks();
  roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true }));
});

describe("repository change planning public API", () => {
  it("plans package ports-and-adapters as a reviewed config change with explicit manual migration", () => {
    const root = rootWithPackage();
    const sourcePath = path.join(root, "packages/domain/src/index.ts");
    const before = fs.readFileSync(sourcePath, "utf8");
    const plan = planRepositoryChange({ root, change: {
      kind: "configure-ports-and-adapters",
      scope: { kind: "package", packageId: "domain" },
      extensions: { "ports-and-adapters": true },
      decisions: { "ports-and-adapters-layout": "directional" },
    } });
    expect(plan.status).toBe("requires-work");
    expect(plan.scope).toMatchObject({ kind: "package", packageId: "domain", path: "packages/domain" });
    expect((plan.targetContract as AuthoredRepositoryConfig).packages.domain.architecture).toMatchObject({
      extensions: { "ports-and-adapters": true },
      decisions: { "ports-and-adapters-layout": "directional" },
    });
    expect(plan.operations.map(({ kind }) => kind)).toEqual(["update-config"]);
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    expect(plan.tasks).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "classify-package-architecture", automatic: false }),
      expect.objectContaining({ code: "verify-package-architecture", automatic: false }),
    ]));
    expect(fs.readFileSync(sourcePath, "utf8")).toBe(before);
    expect(plan.preconditions.map(({ path }) => path)).toContain(sourcePath.replace(`${root}/`, ""));
  });

  it("scopes directional ports to one feature of a feature-layered package", () => {
    const root = rootWithPackage();
    editConfig(root, ({ packages }) => {
      const architecture = packages.domain.architecture;
      architecture.decisions.layout = "feature-layered";
      for (const role of Object.keys(architecture.decisions.layers)) {
        architecture.decisions.layers[role] = `src/features/{feature}/${role}`;
      }
      architecture.features = {
        orders: { extensions: { "ports-and-adapters": false },
          decisions: { portable: null, "ports-and-adapters-layout": null, "public-entries": ["browser.ts"] } },
        payments: { extensions: { "ports-and-adapters": false }, decisions: { portable: null, "ports-and-adapters-layout": null } },
      };
    });
    const change = {
      kind: "configure-ports-and-adapters", scope: { kind: "package", packageId: "domain" },
      extensions: { "ports-and-adapters": true }, decisions: { "ports-and-adapters-layout": "directional" },
    };
    const unscoped = planRepositoryChange({ root, change });
    expect(unscoped.blockers).toContainEqual(expect.objectContaining({ code: "package-feature-required" }));

    const plan = planRepositoryChange({ root, change: { ...change, scope: { ...change.scope, feature: "orders" } } });
    expect(plan.blockers).toEqual([]);
    expect(plan.scope.path).toBe("packages/domain/src/features/orders");
    const target = plan.targetContract as AuthoredRepositoryConfig;
    expect(target.packages.domain.architecture.features).toEqual({
      orders: { extensions: { "ports-and-adapters": true },
        decisions: { portable: null, "ports-and-adapters-layout": "directional", "public-entries": ["browser.ts"] } },
      payments: { extensions: { "ports-and-adapters": false }, decisions: { portable: null, "ports-and-adapters-layout": null } },
    });
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
  });

  it("blocks package opt-in when package policy or layered layout is inactive", () => {
    const root = rootWithPackage();
    editConfig(root, (config) => {
      config.packages.domain.architecture.extensions["package-policy"] = false;
      config.packages.domain.architecture.decisions.layout = "auto";
    });
    const plan = planRepositoryChange({ root, change: {
      kind: "configure-ports-and-adapters",
      scope: { kind: "package", packageId: "domain" },
      extensions: { "ports-and-adapters": true },
      decisions: { "ports-and-adapters-layout": "flat" },
    } });
    expect(plan.status).toBe("blocked");
    expect(plan.blockers.map(({ code }) => code)).toEqual(expect.arrayContaining([
      "package-policy-disabled", "package-layered-layout-required",
    ]));
  });

  it("plans without writes or extension execution and is independent of request key order", () => {
    const root = rootWithOrders(true);
    write(root, ".monoatlas/index.js", 'throw new Error("Planning must never execute this extension");\n');
    const before = new Map<string, Buffer>();
    function snapshot(dir = root) {
      for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        const absolute = path.join(dir, item.name);
        if (item.isDirectory()) snapshot(absolute);
        else before.set(path.relative(root, absolute), fs.readFileSync(absolute));
      }
    }
    snapshot();
    const first = planRepositoryChange({ root, change: {
      kind: "organize-api", scope: appScope, feature: "orders", extensions: { "backend-integration": true },
      presets: { "backend-integration": { preset: "advanced", version: 1 } },
      decisions: { "api-operations": "read-write" },
    } });
    const second = planRepositoryChange({ root, change: {
      decisions: { "api-operations": "read-write" },
      presets: { "backend-integration": { version: 1, preset: "advanced" } },
      extensions: { "backend-integration": true }, scope: appScope, feature: "orders", kind: "organize-api",
    } });
    expect(second).toEqual(first);
    expect(first.executable).toBe(false);
    expect(first.status).toBe("manual");
    expect(first.operations.some((operation) => operation.kind === "update-config")).toBe(true);
    const after = new Map<string, Buffer>();
    for (const item of fs.readdirSync(root, { withFileTypes: true })) {
      const absolute = path.join(root, item.name);
      if (item.isDirectory()) {
        const walk = (dir: string): void => fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
          const child = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(child);
          else after.set(path.relative(root, child), fs.readFileSync(child));
        });
        walk(absolute);
      } else after.set(item.name, fs.readFileSync(absolute));
    }
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [file, contents] of before) expect(after.get(file)!.equals(contents)).toBe(true);
  });

  it("materializes inherited add-feature choices and isolates sibling scope", () => {
    const root = rootWithOrders();
    const plan = planRepositoryChange({ root, change: { kind: "add-feature", scope: appScope, feature: "returns" } });
    expect(plan.scope).toMatchObject({ feature: "returns", path: "client/src/features/returns" });
    expect(plan.operations.some((entry) => entry.kind === "update-config")).toBe(true);
    expect(plan.operations.some((entry) => entry.path.includes("billing"))).toBe(false);
    expect(plan.choices.explicit).toContainEqual(expect.objectContaining({ field: "architecture.features.returns.decisions" }));
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    write(root, "client/src/features/billing/infrastructure/api/new-file.ts", "export const extra = 1;\n");
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
  });

  it("rejects reserved feature owners before producing a plan", () => {
    const root = rootWithOrders();
    for (const feature of ["__proto__", "constructor", "prototype", "repository", "feature-template"]) {
      expect(() => planRepositoryChange({ root, change: { kind: "add-feature", scope: appScope, feature } }), feature).toThrow(TypeError);
    }
  });

  it("keeps configuration key ordering semantic and detects catalog changes", () => {
    const root = rootWithOrders();
    const configFile = path.join(root, ".monoatlas/config.yaml");
    const config = readChangePlanConfig(root);
    fs.writeFileSync(configFile, stringify(config));
    const change = { kind: "add-feature", scope: appScope, feature: "returns" };
    const plan = planRepositoryChange({ root, change });
    fs.writeFileSync(configFile, stringify(Object.fromEntries(Object.entries(config).reverse())));
    expect(planRepositoryChange({ root, change })).toEqual(plan);
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    saveRepositoryChangePlan({ root, plan, target: "original-review.json" });
    const read = fs.readFileSync;
    vi.spyOn(fs, "readFileSync").mockImplementation((file, ...options) => {
      const source = read(file, ...options);
      if (String(file).endsWith("/features/architecture/domain/decision-catalog.json")) {
        const catalog: unknown = JSON.parse(source.toString());
        if (!catalog || typeof catalog !== "object" || !("version" in catalog) || typeof catalog.version !== "number") {
          throw new TypeError("Expected a versioned decision catalog.");
        }
        catalog.version += 1;
        return JSON.stringify(catalog);
      }
      return source;
    });
    expect(validateRepositoryChangePlan({ root, plan }).issues).toContainEqual(expect.objectContaining({ code: "catalog-changed" }));
    const replacement = planRepositoryChange({ root, change });
    expect(replacement.id).not.toBe(plan.id);
    expect(validateRepositoryChangePlan({ root, plan: replacement }).valid).toBe(true);
    expect(readManifest(read(path.join(root, "original-review.json"), "utf8"))).toEqual(plan);
    expect(fs.existsSync(path.join(root, "client/src/features/returns"))).toBe(false);
  });

  it("reports a file replacing an API boundary as a blocked plan", () => {
    const root = rootWithOrders();
    fs.rmSync(path.join(root, "client/src/features/orders/infrastructure/api"), { recursive: true });
    write(root, "client/src/features/orders/infrastructure/api", "user contents\n");
    const plan = planRepositoryChange({ root, change: { kind: "organize-api", scope: appScope, feature: "orders", decisions: { "api-operations": "read-write" } } });
    expect(plan.status).toBe("blocked");
    expect(plan.blockers).toContainEqual(expect.objectContaining({ code: "path-collision", path: "client/src/features/orders/infrastructure/api", actual: "file" }));
    expect(plan.preconditions).toContainEqual(expect.objectContaining({ path: "client/src/features/orders/infrastructure/api/read", kind: "blocked", code: "NOT_A_DIRECTORY" }));
  });

  it.each([
    ["reason", "The configured threshold is a review trigger", "The threshold requires a responsibility review"],
    ["fix", "Split the file only if separating independent responsibilities improves cohesion or maintainability.", "Review the responsibilities and their owners."],
    ["certainty", 'certainty: "heuristic"', 'certainty: "deterministic"'],
    ["schema", "minimum: 1", "minimum: 2"],
    ["executor", 'rule: "file-lines"', 'rule: "changed-file-lines"'],
  ])("invalidates a saved plan when a rule's %s changes without a configuration edit", (_field, before, after) => {
    const root = rootWithOrders();
    const plan = planRepositoryChange({ root, change: { kind: "add-feature", scope: appScope, feature: "returns" } });
    const read = fs.readFileSync;
    vi.spyOn(fs, "readFileSync").mockImplementation((file, ...options) => {
      const source = read(file, ...options);
      if (!/\/registry\/quality\/file-lines\.[jt]s$/.test(String(file))) return source;
      expect(source).toContain(before);
      return source.toString().replace(before, after);
    });
    const validation = validateRepositoryChangePlan({ root, plan });
    expect(validation.valid).toBe(false);
    expect(validation.issues).toContainEqual(expect.objectContaining({ code: "catalog-changed" }));
    expect(() => saveRepositoryChangePlan({ root, plan, target: "stale-plan.json" })).toThrow(/invalid or stale plan/);
    expect(fs.existsSync(path.join(root, "stale-plan.json"))).toBe(false);
  });

  it("plans the requested nested public entrypoint and all its missing parents", () => {
    const root = rootWithOrders();
    const plan = planRepositoryChange({ root, change: { kind: "add-feature", scope: appScope, feature: "returns", policy: {
      rules: { "BOUNDARY-007": { enabled: true, severity: null, options: { entrypoints: ["public/api.ts"] }, exceptions: [] } },
    } } });
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "create-directory", path: "client/src/features/returns/public" }));
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "create-file", path: "client/src/features/returns/public/api.ts" }));
    expect(plan.operations.some((entry) => entry.path === "client/src/features/returns/index.ts")).toBe(false);
  });

  it("refuses symlinks in selected feature contents without reading linked files", () => {
    const root = rootWithOrders();
    fs.symlinkSync(path.join(root, "client/src/features/billing"), path.join(root, "client/src/features/orders/linked"), "dir");
    expect(() => planRepositoryChange({ root, change: { kind: "organize-api", scope: appScope, feature: "orders", decisions: { "api-operations": "read-write" } } })).toThrow(/symbolic link/);
  });

  it("treats a null local decision as an explicit reset to the inherited preset", () => {
    const root = rootWithOrders();
    editConfig(root, (config) => { config.applications.client.architecture.features.orders.decisions["api-operations"] = "read-write"; });
    const plan = planRepositoryChange({ root, change: {
      kind: "organize-api", scope: appScope, feature: "orders", decisions: { "api-operations": null },
    } });
    expect(plan.choices.explicit).toContainEqual(expect.objectContaining({
      field: "architecture.features.orders.decisions.api-operations",
      before: "read-write",
      after: "flat",
    }));
    expect(plan.choices.effective).toContainEqual(expect.objectContaining({
      id: "api-operations",
      before: expect.objectContaining({ value: "read-write" }),
      after: expect.objectContaining({ value: "flat" }),
    }));
  });

  it("reports target collisions and treats an existing feature as a blocker", () => {
    const root = rootWithOrders();
    const existing = planRepositoryChange({ root, change: { kind: "add-feature", scope: appScope, feature: "orders" } });
    expect(existing.blockers).toContainEqual(expect.objectContaining({ code: "feature-already-configured" }));
    write(root, "client/src/features/returns/index.ts", "user file\n");
    const collided = planRepositoryChange({ root, change: { kind: "add-feature", scope: appScope, feature: "returns" } });
    expect(collided.blockers).toContainEqual(expect.objectContaining({ code: "feature-already-exists", path: "client/src/features/returns" }));
    expect(validateRepositoryChangePlan({ root, plan: collided }).valid).toBe(true);
  });

  it("classifies API files manually and reports incoming relative, alias, and re-export impacts", () => {
    const root = rootWithOrders();
    const api = "client/src/features/orders/infrastructure/api/orders.ts";
    write(root, api, "export const loadOrders = () => [];\n");
    write(root, "client/src/features/orders/application/list-orders.ts", 'import { loadOrders } from "../infrastructure/api/orders.js";\nexport { loadOrders };\n');
    write(root, "client/src/features/billing/infrastructure/api/read-orders.ts", 'import { loadOrders } from "@/features/orders/infrastructure/api/orders.js";\n');
    write(root, "client/src/shared/orders.ts", 'export { loadOrders } from "@/features/orders/infrastructure/api/orders.js";\n');
    const plan = planRepositoryChange({ root, change: { kind: "organize-api", scope: appScope, feature: "orders", decisions: { "api-operations": "read-write" } } });
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "reorganize-file", path: api, automatic: false }));
    expect(plan.tasks).toContainEqual(expect.objectContaining({ code: "classify-api-file", path: api, automatic: false }));
    const impacted = plan.impact.imports.map(({ path: importer }) => importer);
    expect(impacted).toEqual(expect.arrayContaining([
      "client/src/features/orders/application/list-orders.ts",
      "client/src/features/billing/infrastructure/api/read-orders.ts",
      "client/src/shared/orders.ts",
    ]));
    expect(plan.impact.imports.filter((entry) => Object.hasOwn(entry, "automatic")).every((entry) => entry.automatic === false)).toBe(true);
  });

  it("uses configured BOUNDARY-007 entrypoints when reporting public API impact", () => {
    const root = rootWithOrders();
    editConfig(root, (config) => { config.applications.client.rules["BOUNDARY-007"] = { enabled: true, severity: null, options: { entrypoints: ["feature.ts"] }, exceptions: [] }; });
    fs.rmSync(path.join(root, "client/src/features/orders/index.ts"));
    write(root, "client/src/features/orders/feature.ts", "export {};\n");
    write(root, "client/src/features/orders/infrastructure/api/orders.ts", "export const loadOrders = () => [];\n");
    const plan = planRepositoryChange({ root, change: { kind: "organize-api", scope: appScope, feature: "orders", decisions: { "api-operations": "read-write" } } });
    expect(plan.impact.publicEntrypoints).toEqual(["client/src/features/orders/feature.ts"]);
    expect(plan.tasks).toContainEqual(expect.objectContaining({ code: "review-public-entrypoint", path: "client/src/features/orders/feature.ts" }));
  });

  it.each(["ambiguous", "missing"])("keeps %s incoming dependencies visible and invalidates their edits", (kind) => {
    const root = rootWithOrders();
    if (kind === "ambiguous") {
      write(root, "client/src/features/orders/infrastructure/api/orders.ts", "export const orders = 1;\n");
      write(root, "client/src/features/orders/infrastructure/api/orders.js", "export const orders = 2;\n");
    }
    const importer = "client/src/shared/consumer.ts";
    const source = 'import "@/features/orders/infrastructure/api/orders.js";\n';
    write(root, importer, source);
    const plan = planRepositoryChange({ root, change: {
      kind: "organize-api", scope: appScope, feature: "orders", decisions: { "api-operations": "read-write" },
    } });
    expect(plan.impact.imports).toContainEqual(expect.objectContaining({ path: importer, target: null, status: "unresolved" }));
    expect(plan.limitations).toContainEqual(expect.objectContaining({ code: "unresolved-dependency", path: importer }));
    write(root, importer, `${source}// changed consumer\n`);
    expect(validateRepositoryChangePlan({ root, plan }).issues)
      .toContainEqual(expect.objectContaining({ code: "files-changed" }));
  });

  it("observes new incoming references to a not-yet-created feature without including unrelated unresolved imports", () => {
    const root = rootWithOrders();
    const change = { kind: "add-feature", scope: appScope, feature: "returns" };
    const plan = planRepositoryChange({ root, change });
    write(root, "client/src/shared/unrelated.ts", 'import "./missing.js";\n');
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    const importer = "client/src/shared/returns.ts";
    write(root, importer, 'export { returns } from "../features/returns/index.js";\n');
    const updated = planRepositoryChange({ root, change });
    expect(updated.impact.imports).toContainEqual(expect.objectContaining({ path: importer, target: null, status: "unresolved" }));
    expect(validateRepositoryChangePlan({ root, plan }).issues)
      .toContainEqual(expect.objectContaining({ code: expect.stringMatching(/^(files-changed|plan-outdated)$/) }));
  });

  it("keeps retiring API boundaries out of proposed file destinations", () => {
    const root = rootWithOrders();
    editConfig(root, (config) => {
      config.applications.client.architecture.features.orders.presets["backend-integration"].preset = "advanced";
      config.applications.client.architecture.features.orders.decisions["api-operations"] = "read-write";
    });
    write(root, "client/src/features/orders/infrastructure/api/read/orders.ts", "export const loadOrders = () => [];\n");
    const plan = planRepositoryChange({ root, change: {
      kind: "organize-api", scope: appScope, feature: "orders", presets: simple.presets, decisions: { "api-operations": null },
    } });
    expect(plan.tasks).toContainEqual(expect.objectContaining({ code: "retired-boundary", path: "client/src/features/orders/infrastructure/api/read" }));
    expect(plan.operations.find((entry) => entry.kind === "reorganize-file")!.destinations).toEqual(["client/src/features/orders/infrastructure/api"]);
    expect(plan.operations.some((entry) => ["delete-file", "delete-directory"].includes(entry.kind))).toBe(false);
  });

  it("surfaces severity, disabled rules, exception, ignore, and provider changes as separate policy work", () => {
    const root = rootWithOrders();
    const plan = planRepositoryChange({ root, change: {
      kind: "add-feature", scope: appScope, feature: "returns",
      policy: {
        rules: {
          "BOUNDARY-004": { enabled: true, severity: "warning", options: {}, exceptions: [] },
          "BOUNDARY-007": false,
          "API-001": { enabled: true, severity: null, options: {}, exceptions: ["client/src/features/orders/**"] },
        },
      },
    } });
    const controls = plan.policies.controls;
    expect(controls).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "rules.BOUNDARY-004", reasons: expect.arrayContaining(["severity-lowered"]) }),
      expect.objectContaining({ field: "rules.BOUNDARY-007", reasons: expect.arrayContaining(["rule-disabled"]) }),
      expect.objectContaining({ field: "rules.API-001", reasons: expect.arrayContaining(["exceptions-expanded"]) }),
    ]));
    expect(plan.policies.requiresSeparateReview).toBe(true);
    expect(plan.tasks.filter((entry) => entry.code === "policy-change")).toHaveLength(3);
    expect(plan.operations.find((entry) => entry.kind === "update-config")!.automatic).toBe(false);
    expect(() => planRepositoryChange({ root, change: {
      kind: "add-feature", scope: appScope, feature: "returns", policy: { ignores: ["client/src/features/orders/generated/**"] },
    } })).toThrow(/repository-wide ignores and tools/);
  });

  it.each([
    ["configuration", "configuration", (root: string) => editConfig(root, (config) => { config.tooling.alias = "@repo"; })],
    ["API file", "files", (root: string) => write(root, "client/src/features/orders/infrastructure/api/new.ts", "export {};\n")],
    ["incoming importer", "files", (root: string) => write(root, "client/src/features/billing/infrastructure/api/importer.ts", 'import "@/features/orders/infrastructure/api/orders.js";\n')],
    ["new API target", "files", (root: string) => write(root, "client/src/features/orders/infrastructure/api/read/index.ts", "export {};\n")],
  ])("invalidates a saved plan when %s changes", (_label, fingerprint, mutate) => {
    const root = rootWithOrders();
    write(root, "client/src/features/orders/infrastructure/api/orders.ts", "export const loadOrders = () => [];\n");
    const plan = planRepositoryChange({ root, change: { kind: "organize-api", scope: appScope, feature: "orders", decisions: { "api-operations": "read-write" } } });
    mutate(root);
    const validation = validateRepositoryChangePlan({ root, plan });
    expect(validation.valid).toBe(false);
    const expectedIssueCodes = fingerprint === "files" ? ["files-changed", "plan-outdated"] : [`${fingerprint}-changed`];
    expect(validation.issues.some(({ code }) => expectedIssueCodes.includes(code))).toBe(true);
  });

  it("rejects modified content and stale plan versions", () => {
    const root = rootWithOrders();
    const plan = planRepositoryChange({ root, change: { kind: "add-feature", scope: appScope, feature: "returns" } });
    expect(validateRepositoryChangePlan({ root, plan: { ...plan, status: "tampered" } }).issues)
      .toContainEqual(expect.objectContaining({ code: "plan-modified" }));
    expect(validateRepositoryChangePlan({ root, plan: { ...plan, apiVersion: "monoatlas.change-plan/v0" } }).issues)
      .toContainEqual(expect.objectContaining({ code: "unsupported-plan-version" }));
  });

  it("saves only to a new in-repository path and rejects overwrite, outside paths, and symlinks", () => {
    const root = rootWithOrders();
    fs.mkdirSync(path.join(root, ".monoatlas/plans"));
    const external = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-change-plan-external-"));
    roots.push(external);
    fs.symlinkSync(external, path.join(root, "linked"), "dir");
    const plan = planRepositoryChange({ root, change: { kind: "add-feature", scope: appScope, feature: "returns" } });
    expect(saveRepositoryChangePlan({ root, plan, target: ".monoatlas/plans/returns.json" }))
      .toMatchObject({ path: ".monoatlas/plans/returns.json", id: plan.id });
    expect(readManifest(fs.readFileSync(path.join(root, ".monoatlas/plans/returns.json"), "utf8"))).toEqual(plan);
    expect(() => saveRepositoryChangePlan({ root, plan, target: ".monoatlas/plans/returns.json" })).toThrow(/already exists/);
    expect(() => saveRepositoryChangePlan({ root, plan, target: "../outside.json" })).toThrow(TypeError);
    expect(() => saveRepositoryChangePlan({ root, plan, target: "linked/plan.json" })).toThrow(/symbolic link/);
    expect(fs.existsSync(path.join(external, "plan.json"))).toBe(false);
  });
});
