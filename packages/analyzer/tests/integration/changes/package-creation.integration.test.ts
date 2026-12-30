/*
 * @scenario-id monoatlas-analyzer-changes-package-creation
 * @targets package:analyzer
 * @scenario rejects invalid package name %s before rendering source
 * @flow Open a temporary repository → plan or apply the declared change → inspect files and recovery evidence.
 * @expect The analyzer reports the verified result: rejects invalid package name %s before rendering source
 */

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterEach, describe, expect, it } from "vitest";
import { isNode, isSeq, parse, parseDocument, stringify } from "yaml";

import { splitArchitectureDefaults } from "#src/features/architecture/domain/architecture-defaults-edit.js";
import { resolvePackageRoles } from "#src/features/architecture/domain/package-contract.js";
import { renderConfigurationLayout } from "#src/features/configuration/domain/configuration-layout.js";
import { loadConfigurationFiles } from "#src/features/configuration/node.js";
import { readFixtureYaml, readManifest, readProject } from "#tests/support/changes-documents.js";
import { applyRepositoryChangePlan } from "@monoatlas/analyzer";
import { type AuthoredRepositoryConfig, authorRepositoryConfiguration, renderPackageBlueprint, resolveConfigurationChoices } from "@monoatlas/analyzer/architecture";
import { planRepositoryChange, recoverRepositoryChangePlan, validateRepositoryChangePlan } from "@monoatlas/analyzer/workspace";

import { type FixtureConfig, repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { makeSteps } from "../../../src/features/changes/infrastructure/workspace/change-execution.js";

const roots: string[] = [];
const blueprintMatrix = (["pure", "contracts", "browser", "node", "tooling"] as const)
  .flatMap((blueprint) => (["source", "publishable"] as const).flatMap((distribution) => [false, true]
    .map((examples) => ({ label: `${blueprint}/${distribution}/examples=${examples}`, blueprint, distribution, examples }))));
const defaultRequest = {
  kind: "add-package",
  packageId: "money",
  workspaceId: "money",
  name: "@shop/money",
  root: "packages/money",
  blueprint: "pure",
  distribution: "publishable",
  examples: true,
  consumers: ["storefront"],
};

function write(root: string, relative: string, contents: string) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return target;
}

function fixture({ packages = [], workspaces = ["apps/*"], testingSystem = false, canonical = false, defaults = false }: { packages?: NonNullable<Parameters<typeof repositoryModelConfig>[0]>["packages"]; workspaces?: string[]; testingSystem?: boolean; canonical?: boolean; defaults?: boolean } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-creation-"));
  roots.push(root);
  const config = repositoryModelConfig({
    apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: [] }],
    servers: [],
    packages,
    unmanaged: [],
  });
  if (testingSystem) {
    config.testingSystem = {
      apiVersion: "monoatlas.testing-system/v1",
      convention: "owner-mirror/v1",
      owners: [{ owner: "application:storefront", sourceRoots: ["src"], testRoot: "tests",
        management: "unmanaged", reason: "Fixture owner has no primary suite." }],
      suites: [{ id: "storefront-unit", owner: "application:storefront", kind: "unit", runner: "node-test",
        runnerVersion: "24.22.1", bridgeVersion: null, cwd: ".", config: null, command: null,
        retryPolicy: { retries: 0 }, requiredCapabilities: ["discovery", "results"],
        files: { include: ["apps/storefront/tests/**/*.unit.test.mjs"], exclude: [] }, timeoutMs: 1000,
        environment: "node", participants: [], variants: [{ id: "node", required: true, project: null,
          platform: "any", shards: ["1/1"] }], prerequisites: [],
        coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] } }],
      gates: [{ id: "required-tests", scopeOwners: ["application:storefront"],
        requiredSuites: [{ suite: "storefront-unit", variants: ["node"] }],
        requiredCapabilities: [], policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }],
      requirements: [],
      quarantine: [],
      deviations: [],
    };
  }
  if (defaults) {
    const declaration = splitArchitectureDefaults(authorRepositoryConfiguration(config));
    for (const [file, contents] of Object.entries(renderConfigurationLayout(declaration))) write(root, file, contents);
  } else write(root, ".monoatlas/config.yaml", stringify(canonical ? authorRepositoryConfiguration(config) : config));
  write(root, "package.json", `${JSON.stringify({ name: "fixture", private: true, workspaces }, null, 2)}\n`);
  write(root, "apps/storefront/package.json", `${JSON.stringify({ name: "@shop/storefront", private: true }, null, 2)}\n`);
  write(root, "tsconfig.json", `${JSON.stringify({ files: [], references: [{ path: "./apps/storefront" }] }, null, 2)}\n`);
  write(root, "apps/storefront/tsconfig.json", `${JSON.stringify({ compilerOptions: { composite: true }, references: [] }, null, 2)}\n`);
  return root;
}

function plan(root: string, overrides = {}) {
  const result = planRepositoryChange({ root, change: { ...defaultRequest, ...overrides } });
  return result as typeof result & { targetContract: FixtureConfig<"storefront", never> };
}

type Snapshot = [string, string | Snapshot][];
function snapshot(root: string): Snapshot {
  return fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    .map((entry) => [entry.name, entry.isDirectory() ? snapshot(path.join(root, entry.name)) : fs.readFileSync(path.join(root, entry.name), "utf8")]);
}

function addToolingComments(root: string) {
  const relative = ".monoatlas/config.yaml";
  const filename = path.join(root, relative);
  const document = parseDocument(fs.readFileSync(filename, "utf8"));
  const commentedPaths: [string[], string][] = [
    [["tooling", "typescript", "projects"], "retain-ts-projects"],
    [["tooling", "typescript", "manifest"], "retain-ts-manifest"],
    [["tooling", "tools", "typecheck", "projects"], "retain-typecheck-projects"],
  ];
  for (const [field, marker] of commentedPaths) {
    const sequence = document.getIn(field, true);
    if (!isSeq(sequence)) throw new Error("Expected YAML sequence");
    sequence.commentBefore = ` ${marker}-header`;
    if (sequence.items.length && isNode(sequence.items[0])) sequence.items[0].comment = ` ${marker}-item`;
  }
  const contents = document.toString();
  write(root, relative, contents);
  return contents;
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("package blueprint matrix", () => {
  it.each(["flat", "directional"] as const)("renders a layered ports-and-adapters package with the %s layout", (portsAndAdaptersLayout) => {
    const policy = { enabled: true, layout: "layered" as const, portsAndAdapters: true, portsAndAdaptersLayout };
    const rendered = renderPackageBlueprint({ name: "@shop/money", blueprint: "node", distribution: "publishable", examples: true, policy });
    const files = new Map(rendered.files.map(({ path, contents }) => [path, contents]));
    const direction = portsAndAdaptersLayout === "directional" ? "out/" : "";
    expect(rendered.policy).toMatchObject({ enabled: true, layout: "layered" as const, portsAndAdapters: true, portsAndAdaptersLayout });
    expect(files.get(`src/application/ports/${direction}greeting-port.types.ts`)).toContain("interface GreetingPort");
    expect(files.get(`src/infrastructure/adapters/${direction}greeting-adapter.ts`)).toContain(": GreetingPort");
    expect(files.get("src/index.ts")).toContain("composition/greeting-service.js");
    expect(files.get(`src/application/use-cases/greeting-service.ts`)).toContain("GreetingPort");
    expect(files.get("src/composition/greeting-service.ts")).toContain("createGreetingAdapter");
    expect(files.get("src/index.ts")).not.toContain("infrastructure/adapters");

    const packageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-ports-"));
    roots.push(packageRoot);
    for (const file of rendered.files) write(packageRoot, file.path, file.contents);
    fs.symlinkSync(path.resolve("node_modules"), path.join(packageRoot, "node_modules"), "dir");
    const compile = spawnSync(path.resolve("node_modules/.bin/tsc"), ["-p", "tsconfig.json"], { cwd: packageRoot, encoding: "utf8" });
    expect(compile.status, compile.stderr || compile.stdout).toBe(0);
  });

  it("creates a package with its declared ports-and-adapters policy", () => {
    const root = fixture();
    const policy = { enabled: true, layout: "layered" as const, portsAndAdapters: true, portsAndAdaptersLayout: "directional" };
    const planned = plan(root, { policy });
    expect(planned.targetContract.packages.money.policy).toMatchObject(policy);
    expect(planned.packageCreation!.generatedFiles.map(({ path }) => path)).toContain("packages/money/src/application/ports/out/greeting-port.types.ts");
    expect(planned.packageCreation!.generatedFiles.map(({ path }) => path)).toContain("packages/money/src/infrastructure/adapters/out/greeting-adapter.ts");
  });

  it.each(["pure", "contracts"] as const)("keeps existing %s example exports alongside ports-and-adapters", (blueprint) => {
    const policy = { enabled: true, layout: "layered" as const, portsAndAdapters: true, portsAndAdaptersLayout: "flat" as const };
    const rendered = renderPackageBlueprint({ name: "@shop/money", blueprint, distribution: "publishable", examples: true, policy });
    const files = new Map(rendered.files.map(({ path, contents }) => [path, contents]));
    expect(files.get("src/index.ts")).toContain(blueprint === "pure" ? "formatMoney" : "moneyContractVersion");
    expect(files.get("src/index.ts")).toContain("createGreetingService");
    expect(files.has("src/application/use-cases/greeting-service.ts")).toBe(true);
    expect(files.has("src/application/money/format-money.ts")).toBe(blueprint === "pure");
    expect(files.has("src/contracts/money.ts")).toBe(blueprint === "contracts");
    const packageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-ports-legacy-"));
    roots.push(packageRoot);
    for (const file of rendered.files) write(packageRoot, file.path, file.contents);
    fs.symlinkSync(path.resolve("node_modules"), path.join(packageRoot, "node_modules"), "dir");
    const compile = spawnSync(path.resolve("node_modules/.bin/tsc"), ["-p", "tsconfig.json"], { cwd: packageRoot, encoding: "utf8" });
    expect(compile.status, compile.stderr || compile.stdout).toBe(0);
  });

  it.each(["node", "pure"])("applies and compiles a %s package with ports-and-adapters enabled", async (blueprint) => {
    const root = fixture();
    const policy = { enabled: true, layout: "layered" as const, portsAndAdapters: true, portsAndAdaptersLayout: "directional" };
    const planned = plan(root, { blueprint, policy, consumers: [] });
    expect(planned.status).not.toBe("blocked");
    expect(await applyRepositoryChangePlan({ root, plan: planned })).toMatchObject({ ok: true });
    const packageRoot = path.join(root, "packages/money");
    fs.symlinkSync(path.resolve("node_modules"), path.join(packageRoot, "node_modules"), "dir");
    const compile = spawnSync(path.resolve("node_modules/.bin/tsc"), ["-p", "tsconfig.json"], { cwd: packageRoot, encoding: "utf8" });
    expect(compile.status, compile.stderr || compile.stdout).toBe(0);
    expect(readFixtureYaml<FixtureConfig<"storefront", never>>(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).packages.money.policy)
      .toMatchObject(policy);
  });

  it("keeps ports-and-adapters example files optional", () => {
    const rendered = renderPackageBlueprint({ name: "@shop/money", blueprint: "node", distribution: "publishable", examples: false,
      policy: { enabled: true, layout: "layered" as const, portsAndAdapters: true, portsAndAdaptersLayout: "flat" as const } });
    expect(rendered.files.map(({ path }) => path).some((path) => path.includes("/ports/") || path.includes("/adapters/"))).toBe(false);
    expect(rendered.files.find(({ path }) => path === "src/index.ts")!.contents).toBe("export {};\n");
  });

  it("preserves supported policy controls and rejects unsafe layer roots", () => {
    const policy = { enabled: true, layout: "layered" as const, portsAndAdapters: true, portsAndAdaptersLayout: "flat" as const,
      allowedDependencies: ["@shop/contracts"], enforcePublicImports: false };
    const rendered = renderPackageBlueprint({ name: "@shop/money", blueprint: "node", distribution: "publishable", examples: true, policy });
    expect(rendered.policy).toMatchObject(policy);
    expect(() => renderPackageBlueprint({ name: "@shop/money", blueprint: "node", distribution: "publishable", examples: true,
      policy: { ...policy, layers: { ...rendered.policy.layers, application: "src/../outside" } } })).toThrow(/visible roots beneath src/);
  });

  it.each([
    { enabled: false, layout: "layered" as const, portsAndAdapters: true, portsAndAdaptersLayout: "flat" as const },
    { enabled: true, layout: "flat" as const, portsAndAdapters: true, portsAndAdaptersLayout: "flat" as const },
    { enabled: true, layout: "layered" as const, portsAndAdapters: false, portsAndAdaptersLayout: "flat" as const },
  ])("rejects an invalid package ports-and-adapters policy", (policy) => {
    expect(() => renderPackageBlueprint({ name: "@shop/money", blueprint: "node", distribution: "publishable", examples: false, policy }))
      .toThrow(TypeError);
  });

  it.each(["bad name", "@shop", "Uppercase", "money\nexport const injected = true;"])(
    "rejects invalid package name %s before rendering source", (name) => {
      expect(() => renderPackageBlueprint({ name, blueprint: "pure", distribution: "source", examples: true }))
        .toThrow("Package name must be a valid npm package name.");
    });

  it.each(blueprintMatrix)("builds and tests $label exports", ({ blueprint, distribution, examples }) => {
    const packageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-blueprint-"));
    roots.push(packageRoot);
    const rendered = renderPackageBlueprint({ name: "@shop/money", blueprint, distribution, examples });
    for (const file of rendered.files) write(packageRoot, file.path, file.contents);
    fs.symlinkSync(path.resolve("node_modules"), path.join(packageRoot, "node_modules"), "dir");

    const testFile = path.join(packageRoot, "tests/src/public-entry.unit.test.mjs");
    if (distribution === "source") {
      const indexPath = path.join(packageRoot, "src/index.ts");
      const originalSource = fs.readFileSync(indexPath, "utf8");
      write(packageRoot, "src/value.ts", "export const add = (left: number, right: number): number => left + right;\n");
      fs.writeFileSync(indexPath, `import { add } from "./value.js";\nif (add(20, 22) !== 42) throw new Error("Relative source import returned an unexpected value.");\n${originalSource}`);
    }
    const syntax = spawnSync(process.execPath, ["--check", testFile], { encoding: "utf8" });
    expect(syntax.status, syntax.stderr || syntax.stdout).toBe(0);

    const build = distribution === "source"
      ? spawnSync(process.execPath, [path.resolve("node_modules/typescript/bin/tsc"), "--pretty", "false", "-p", "tsconfig.json"], {
        cwd: packageRoot, encoding: "utf8",
      })
      : null;
    expect(build?.status ?? null, build?.stderr || build?.stdout).toBe(distribution === "source" ? 0 : null);

    const result = spawnSync("npm", ["test"], {
      cwd: packageRoot, encoding: "utf8",
    });
    expect(result.status, result.stderr || result.stdout).toBe(0);
  });
});

describe("add-package change planning", () => {
  it("preserves feature-layered public entries when applying a package plan", async () => {
    const root = fixture({ canonical: true });
    const creation = plan(root, { consumers: [], examples: false, policy: {
      enabled: true, layout: "feature-layered",
      features: {
        orders: { portsAndAdapters: true, portsAndAdaptersLayout: "directional", publicEntries: ["events.ts"] },
        billing: { portsAndAdapters: false, portsAndAdaptersLayout: null },
      },
    } });
    expect(creation.blockers).toEqual([]);
    expect(await applyRepositoryChangePlan({ root, plan: creation })).toMatchObject({ ok: true });
    const features = path.join(root, "packages/money/src/features");
    expect(fs.readdirSync(path.join(features, "orders")).sort()).toEqual(["events.ts", "index.ts"]);
    expect(fs.readdirSync(path.join(features, "billing"))).toEqual(["index.ts"]);
    const config = readFixtureYaml<AuthoredRepositoryConfig>(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8"));
    expect(config.packages.money.architecture).toMatchObject({
      decisions: { layout: "feature-layered" },
      features: { orders: { decisions: { "public-entries": ["events.ts"] } } },
    });
  });

  it("generates feature paths, compiles the consumer and edits only the chosen package feature", async () => {
    const root = fixture({ canonical: true });
    const policy = { enabled: true, layout: "layered" as const, features: {
      orders: { portsAndAdapters: true, portsAndAdaptersLayout: "directional" },
      payments: { portsAndAdapters: true, portsAndAdaptersLayout: "flat" as const },
      pricing: { portsAndAdapters: false, portsAndAdaptersLayout: null },
    } };
    const creation = plan(root, { consumers: [], examples: true, policy });
    expect(creation.blockers).toEqual([]);
    expect(await applyRepositoryChangePlan({ root, plan: creation })).toMatchObject({ ok: true });
    const pkg = path.join(root, "packages/money");
    expect(fs.existsSync(path.join(pkg, "src/features/orders/application/ports/out/greeting-port.types.ts"))).toBe(true);
    expect(fs.existsSync(path.join(pkg, "src/features/payments/application/ports/greeting-port.types.ts"))).toBe(true);
    expect(fs.existsSync(path.join(pkg, "src/features/{feature}"))).toBe(false);
    const build = spawnSync(process.execPath, [path.resolve("node_modules/typescript/bin/tsc"), "--pretty", "false", "-p", "tsconfig.json"],
      { cwd: pkg, encoding: "utf8" });
    expect(build.status, build.stdout || build.stderr).toBe(0);
    const scope = { kind: "package", packageId: "money", feature: "orders" };
    const change = { kind: "configure-ports-and-adapters", scope, extensions: { "ports-and-adapters": true },
      decisions: { "ports-and-adapters-layout": "flat" } };
    const planned = planRepositoryChange({ root, change });
    expect(planned.scope).toMatchObject({ ...scope, path: "packages/money/src/features/orders" });
    expect(await applyRepositoryChangePlan({ root, plan: planned })).toMatchObject({ ok: true });
    const config = readFixtureYaml<AuthoredRepositoryConfig>(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8"));
    const features = config.packages.money.architecture.features!;
    expect(features.orders.decisions["ports-and-adapters-layout"]).toBe("flat");
    expect(features.payments).toEqual((creation.targetContract as AuthoredRepositoryConfig).packages.money.architecture.features!.payments);
    expect(features.pricing).toEqual((creation.targetContract as AuthoredRepositoryConfig).packages.money.architecture.features!.pricing);
    const missing = planRepositoryChange({ root, change: { ...change, scope: { ...scope, feature: "missing" } } });
    expect(missing.blockers.map(({ code }) => code)).toContain("package-feature-not-found");
  });

  it("applies package port layout changes and disables checks without rewriting source", async () => {
    const root = fixture({ canonical: true });
    const creation = plan(root, { examples: false, consumers: [], policy: { enabled: true, layout: "layered" } });
    expect(await applyRepositoryChangePlan({ root, plan: creation })).toMatchObject({ ok: true });
    const entry = path.join(root, "packages/money/src/index.ts");
    const original = fs.readFileSync(entry, "utf8");
    for (const layout of ["flat", "directional", null]) {
      const change = { kind: "configure-ports-and-adapters", scope: { kind: "package", packageId: "money" },
        extensions: { "ports-and-adapters": layout !== null }, decisions: { "ports-and-adapters-layout": layout } };
      const planned = planRepositoryChange({ root, change });
      expect(planned.impact.publicEntrypoints).toEqual(["packages/money/src/index.ts"]);
      expect(await applyRepositoryChangePlan({ root, plan: planned })).toMatchObject({ ok: true });
      const target = readFixtureYaml<AuthoredRepositoryConfig>(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8"));
      expect(target.packages.money.architecture).toMatchObject({ extensions: change.extensions, decisions: change.decisions });
      expect(fs.readFileSync(entry, "utf8")).toBe(original);
    }
  });

  it("returns and applies an owner-shaped target for canonical repository configuration", () => {
    const root = fixture({ canonical: true });
    const planned = plan(root, { examples: false, consumers: [] });

    expect((planned.targetContract as AuthoredRepositoryConfig).architectureVersion).toBe(3);
    expect((planned.targetContract as AuthoredRepositoryConfig).packages.money.architecture).toMatchObject({
      extensions: { "package-policy": true, "public-imports": true, "source-lint": true },
      decisions: { layout: expect.any(String), contract: expect.objectContaining({ kind: "pure" }) },
    });
    expect(planned.targetContract.packages.money).not.toHaveProperty("policy");
    expect(validateRepositoryChangePlan({ root, plan: planned }).valid).toBe(true);
    const configStep = makeSteps(root, planned).find(({ path: target }) => target === ".monoatlas/config.yaml");
    const after = readFixtureYaml<AuthoredRepositoryConfig>(configStep!.after!);
    expect(after.architectureVersion).toBe(3);
    expect(after.packages.money.architecture.extensions["package-policy"]).toBe(true);
    expect(after.packages.money.architecture.decisions.contract!.kind).toBe("pure");
  });

  it.each(["pure", "contracts", "browser", "node", "tooling"])("renders the %s contract and public files", (blueprint) => {
    const root = fixture();
    const planned = plan(root, { blueprint });
    expect(planned).toMatchObject({
      apiVersion: "monoatlas.change-plan/v3",
      status: "requires-work",
      scope: { kind: "package", packageId: "money", path: "packages/money" },
      targetContract: { packages: { money: { contract: { kind: blueprint, distribution: "publishable" }, scaffolding: { examples: true } } } },
    });
    const exampleFiles = blueprint === "pure"
      ? ["packages/money/src/money/format-money.ts", "packages/money/src/money/line-total.ts", "packages/money/src/inventory/reserve-stock.ts"]
      : blueprint === "contracts"
        ? ["packages/money/src/contracts/checkout.ts", "packages/money/src/contracts/money.ts", "packages/money/src/contracts/product.ts", "packages/money/src/contracts/inventory.ts"]
        : [];
    expect(planned.packageCreation!.generatedFiles.map((entry) => entry.path).sort((a: string, b: string) => a.localeCompare(b))).toEqual([
      "packages/money/package.json",
      "packages/money/README.md",
      "packages/money/src/index.ts",
      "packages/money/tests/src/public-entry.unit.test.mjs",
      "packages/money/tsconfig.json",
      ...exampleFiles,
    ].sort((a, b) => a.localeCompare(b)));
    const packageManifest = readManifest(planned.operations.find((entry) => entry.path === "packages/money/package.json")!.contents!);
    expect(packageManifest.exports["."]).toEqual({ types: "./dist/index.d.ts", import: "./dist/index.js", default: "./dist/index.js" });
    expect(packageManifest.scripts).toEqual({ build: "tsc -p tsconfig.json", test: "npm run build && node --test" });
    expect(planned.packageCreation!.generatedFiles.some((entry) => entry.path.endsWith("/node_modules"))).toBe(false);
    expect(planned.tasks.map(({ code }) => code)).toContain("wire-package-consumer");
  });

  it.each(["source", "publishable"])("selects %s package exports and files from an explicit distribution", (distribution) => {
    const root = fixture();
    const planned = plan(root, { distribution, examples: false, consumers: [] });
    const manifest = readManifest(planned.operations.find((entry) => entry.path === "packages/money/package.json")!.contents!);
    const source = distribution === "source";
    expect(manifest.exports["."]).toEqual(source
      ? { types: "./src/index.ts", import: "./src/index.ts", default: "./src/index.ts" }
      : { types: "./dist/index.d.ts", import: "./dist/index.js", default: "./dist/index.js" });
    expect(manifest.scripts.test).toBe(source ? "vitest run" : "npm run build && node --test");
    expect(manifest.devDependencies.vitest).toBe(source ? "5.1.2" : undefined);
    expect(manifest.files).toEqual([source ? "src" : "dist"]);
    expect(manifest.private).toBe(source ? true : undefined);
    const entry = planned.operations.find((operation) => operation.path === "packages/money/src/index.ts");
    expect(entry!.contents).toBe("export {};\n");
    expect(planned.tasks).toContainEqual(expect.objectContaining({ code: "install-dependencies", automatic: false }));
    expect(planned.status).toBe("requires-work");
  });

  it("rejects unknown request fields and blocks duplicate IDs, roots, and names", () => {
    const root = fixture({ packages: [{ id: "existing", workspaceId: "existing", root: "packages/existing", name: "@shop/existing", capabilities: ["node"] }] });
    expect(() => planRepositoryChange({ root, change: { ...defaultRequest, extra: true } })).toThrow("Unknown add-package field: extra");
    const duplicateName = plan(root, { name: "@shop/existing" });
    expect(duplicateName.status).toBe("blocked");
    expect(duplicateName.blockers).toContainEqual(expect.objectContaining({ code: "package-name-exists" }));
    const duplicateId = plan(root, { packageId: "existing", workspaceId: "fresh", root: "packages/fresh" });
    expect(duplicateId.blockers).toContainEqual(expect.objectContaining({ code: "package-id-exists" }));
    const duplicateRoot = plan(root, { packageId: "fresh", workspaceId: "fresh", root: "packages/existing" });
    expect(duplicateRoot.blockers).toContainEqual(expect.objectContaining({ code: "workspace-root-conflict" }));
  });

  it("rejects traversal roots, symlink ancestors and targets, and generated-file collisions", () => {
    const traversalRoot = fixture();
    expect(() => plan(traversalRoot, { root: "packages/../outside" })).toThrow("root must be a normalized");

    const ancestorRoot = fixture();
    const ancestorTarget = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-symlink-"));
    roots.push(ancestorTarget);
    fs.symlinkSync(ancestorTarget, path.join(ancestorRoot, "packages"), "dir");
    const ancestorPlan = plan(ancestorRoot);
    expect(ancestorPlan.status).toBe("blocked");
    expect(ancestorPlan.blockers).toContainEqual(expect.objectContaining({ code: "symlink-target" }));

    const targetRoot = fixture();
    const target = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-target-"));
    roots.push(target);
    fs.mkdirSync(path.join(targetRoot, "packages"));
    fs.symlinkSync(target, path.join(targetRoot, "packages/money"), "dir");
    const targetPlan = plan(targetRoot);
    expect(targetPlan.status).toBe("blocked");
    expect(targetPlan.blockers).toContainEqual(expect.objectContaining({ code: "symlink-target" }));

    const collisionRoot = fixture();
    write(collisionRoot, "packages/money/src/index.ts", "export const existing = true;\n");
    const collisionPlan = plan(collisionRoot);
    expect(collisionPlan.status).toBe("blocked");
    expect(collisionPlan.blockers).toContainEqual(expect.objectContaining({
      code: "package-file-collision", path: "packages/money/src/index.ts",
    }));
    expect(collisionPlan.operations.some((entry) => entry.path === "packages/money/src/index.ts" && entry.kind === "create-file")).toBe(false);
  });

  it("updates the root workspace, consumer dependency and existing TypeScript references", () => {
    const root = fixture();
    const planned = plan(root);
    const updates = new Map<string, string>(planned.operations.filter((entry) => entry.kind === "update-file").map((entry) => [entry.path, entry.contents!] as const));
    expect(readManifest(updates.get("package.json")!).workspaces).toEqual(["apps/*", "packages/money"]);
    expect(readManifest(updates.get("package.json")!).scripts["build:money"]).toBe("npm run build --workspace @shop/money");
    expect(readManifest(updates.get("package.json")!).scripts["test:money"]).toBe("npm run test --workspace @shop/money");
    expect(readManifest(updates.get("apps/storefront/package.json")!).dependencies["@shop/money"]).toBe("^0.1.0");
    expect(readProject(updates.get("tsconfig.json")!).references).toEqual([
      { path: "./apps/storefront" }, { path: "./packages/money" },
    ]);
    expect(readProject(updates.get("apps/storefront/tsconfig.json")!).references).toEqual([{ path: "../../packages/money" }]);
    expect(planned.targetContract.tooling.typescript.projects).toContain("packages/money/tsconfig.json");
    expect(planned.targetContract.tooling.typescript.manifest).toContain("packages/money/src/**/*.ts");
    expect(planned.targetContract.tooling.tools.typecheck.projects).toContain("packages/money/tsconfig.json");
    expect(planned.operations.find((entry) => entry.path === "apps/storefront/src/app/packages/money.ts")!.contents!)
      .toBe('export * as packageApi from "@shop/money";\n');
    expect(planned.packageCreation!.externalUpdates.map(({ kind }) => kind).sort()).toEqual([
      "consumer-package-manifest", "root-package-manifest", "typescript-project-config", "typescript-project-config",
    ]);
    expect(planned.packageCreation!.externalCreates).toEqual([expect.objectContaining({
      path: "apps/storefront/src/app/packages/money.ts", workspaceId: "storefront", ownerKind: "application",
    })]);
  });

  it("preserves conflicting root scripts and existing consumer importers as review tasks", () => {
    const root = fixture();
    const rootManifest = readManifest(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    rootManifest.scripts = { "build:money": "custom-build" };
    write(root, "package.json", `${JSON.stringify(rootManifest, null, 2)}\n`);
    write(root, "apps/storefront/src/app/packages/money.ts", "export const existing = true;\n");
    const planned = plan(root);
    expect(planned.status).toBe("requires-work");
    expect(planned.tasks.map(({ code }) => code)).toEqual(expect.arrayContaining([
      "add-package-root-script", "package-public-importer-collision",
    ]));
    const rootUpdate = planned.operations.find((entry) => entry.path === "package.json" && entry.kind === "update-file");
    expect(readManifest(rootUpdate!.contents!).scripts["build:money"]).toBe("custom-build");
    expect(planned.operations.some((entry) => entry.path === "apps/storefront/src/app/packages/money.ts" && entry.kind === "create-file")).toBe(false);
  });

  it("supports npm and pnpm workspace globs with their native glob semantics", () => {
    const root = fixture();
    fs.unlinkSync(path.join(root, "package.json"));
    write(root, "pnpm-workspace.yaml", "packages:\n  - apps/*\n");
    const planned = plan(root);
    expect(planned.operations.find((entry) => entry.path === "pnpm-workspace.yaml")!.contents!).toContain("- packages/money");
    expect(planned.packageCreation!.externalUpdates).toContainEqual(expect.objectContaining({ kind: "root-workspace-config" }));

    const unsupportedRoot = fixture({ workspaces: ["apps/{storefront,admin}"] });
    const bracePattern = plan(unsupportedRoot);
    expect(bracePattern.status).toBe("requires-work");
    expect(bracePattern.blockers).not.toContainEqual(expect.objectContaining({ code: "workspace-config-unsupported" }));
    expect(readManifest(bracePattern.operations.find((entry) => entry.path === "package.json")!.contents!).workspaces)
      .toEqual(["apps/{storefront,admin}", "packages/money"]);
  });

  it.each(["npm", "pnpm"]) ("blocks a requested root excluded by a negative %s workspace glob", (manager) => {
    const workspaces = ["packages/**", "!packages/internal/**"];
    const root = manager === "npm"
      ? fixture({ workspaces })
      : fixture();
    if (manager === "pnpm") {
      fs.unlinkSync(path.join(root, "package.json"));
      write(root, "pnpm-workspace.yaml", "packages:\n  - packages/**\n  - '!packages/internal/**'\n");
    }
    const planned = plan(root, { root: "packages/internal/money", consumers: [] });
    expect(planned.status).toBe("blocked");
    expect(planned.blockers).toContainEqual(expect.objectContaining({
      code: "workspace-target-excluded",
      path: manager === "npm" ? "package.json" : "pnpm-workspace.yaml",
    }));
    const workspaceUpdates = planned.operations.filter((entry) =>
      entry.kind === "update-file" && ["package.json", "pnpm-workspace.yaml"].includes(entry.path));
    expect(workspaceUpdates.map((entry) => entry.path === "package.json"
      ? readManifest(entry.contents!).workspaces
      : entry.path)).toEqual(manager === "npm" ? [workspaces] : []);
  });

  it("invalidates stale generated roots, root manifests and consumer manifests", () => {
    const cases: [string, (root: string) => void][] = [
      ["packages/money", (root: string) => fs.mkdirSync(path.join(root, "packages", "money"), { recursive: true })],
      ["package.json", (root: string) => fs.appendFileSync(path.join(root, "package.json"), "\n")],
      ["apps/storefront/package.json", (root: string) => fs.appendFileSync(path.join(root, "apps/storefront/package.json"), "\n")],
      ["apps/storefront/src/app/packages/money.ts", (root: string) => write(root, "apps/storefront/src/app/packages/money.ts", "export {};\n")],
    ];
    for (const [name, mutate] of cases) {
      const root = fixture();
      const planned = plan(root);
      mutate(root);
      const validation = validateRepositoryChangePlan({ root, plan: planned });
      expect(validation.valid, name).toBe(false);
      expect(validation.issues.some(({ code }) => ["files-changed", "plan-outdated", "precondition-failed"].includes(code)), name).toBe(true);
    }
  });

  it("dry-runs and applies the exact reviewed files without installing or running package scripts", async () => {
    const root = fixture();
    const planned = plan(root);
    const before = snapshot(root);
    expect(await applyRepositoryChangePlan({ root, plan: planned, dryRun: true })).toMatchObject({ ok: true, status: "dry-run" });
    expect(snapshot(root)).toEqual(before);
    const applied = await applyRepositoryChangePlan({ root, plan: planned });
    expect(applied).toMatchObject({ ok: true, status: "requires-work", verification: { status: "not-run" } });
    expect(fs.existsSync(path.join(root, "node_modules"))).toBe(false);
    expect(parse(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8"))).toMatchObject({
      packages: { money: { workspaceId: "money", name: "@shop/money", contract: { kind: "pure", distribution: "publishable" } } },
      workspaces: { money: { root: "packages/money", manifest: "packages/money/package.json" } },
      tooling: { typescript: { projects: expect.arrayContaining(["packages/money/tsconfig.json"]), manifest: expect.arrayContaining(["packages/money/src/**/*.ts"]) },
        tools: { typecheck: { projects: expect.arrayContaining(["packages/money/tsconfig.json"]) } } },
    });
    expect(fs.readFileSync(path.join(root, "packages/money/src/index.ts"), "utf8")).toContain("formatMoney");
    expect(fs.readFileSync(path.join(root, "apps/storefront/src/app/packages/money.ts"), "utf8")).toBe('export * as packageApi from "@shop/money";\n');
    const scripts = readManifest(fs.readFileSync(path.join(root, "package.json"), "utf8")).scripts;
    expect(scripts["build:money"]).toBe("npm run build --workspace @shop/money");
    expect(scripts["test:money"]).toBe("npm run test --workspace @shop/money");
    expect(fs.existsSync(path.join(root, ".monoatlas/changes/active.json"))).toBe(false);
    expect(recoverRepositoryChangePlan({ root, plan: planned })).toMatchObject({ ok: true, status: "requires-work" });
  });

  it("applies package additions across multiple included configuration fragments", async () => {
    const root = fixture();
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = readFixtureYaml(fs.readFileSync(configPath, "utf8"));
    fs.mkdirSync(path.join(root, ".monoatlas/config"));
    for (const section of ["workspaces", "packages", "tooling"]) {
      write(root, `.monoatlas/config/${section}.yaml`, stringify(config[section]));
      delete config[section];
    }
    const rootSource = stringify(config) + ["workspaces", "packages", "tooling"]
      .map((section) => `${section}: !include config/${section}.yaml`).join("\n") + "\n";
    fs.writeFileSync(configPath, rootSource);

    const planned = plan(root);
    expect(planned.operations.find(({ kind }) => kind === "update-config")?.configurationFiles?.map(({ path: file }) => file))
      .toEqual([".monoatlas/config/workspaces.yaml", ".monoatlas/config/packages.yaml", ".monoatlas/config/tooling.yaml"]);
    const before = snapshot(root);
    expect(await applyRepositoryChangePlan({ root, plan: planned, dryRun: true }))
      .toMatchObject({ ok: true, status: "dry-run" });
    expect(snapshot(root)).toEqual(before);

    const applied = await applyRepositoryChangePlan({ root, plan: planned });
    expect(applied).toMatchObject({ ok: true, status: "requires-work" });
    expect(parse(fs.readFileSync(path.join(root, ".monoatlas/config/workspaces.yaml"), "utf8")))
      .toHaveProperty("money.root", "packages/money");
    expect(parse(fs.readFileSync(path.join(root, ".monoatlas/config/packages.yaml"), "utf8")))
      .toHaveProperty("money.name", "@shop/money");
    expect(parse(fs.readFileSync(path.join(root, ".monoatlas/config/tooling.yaml"), "utf8")))
      .toHaveProperty("typescript.projects", expect.arrayContaining(["packages/money/tsconfig.json"]));
    expect(recoverRepositoryChangePlan({ root, plan: planned }))
      .toMatchObject({ ok: true, status: "requires-work" });
  });

  it("preserves YAML sequence comments while appending reviewed config values through apply and recovery", async () => {
    const root = fixture();
    const original = addToolingComments(root);
    const planned = plan(root);
    expect(planned.targetContract.tooling.typescript.projects.slice(0, 1)).toEqual(readFixtureYaml<FixtureConfig<"storefront", never>>(original).tooling.typescript.projects);
    expect(await applyRepositoryChangePlan({ root, plan: planned, dryRun: true })).toMatchObject({ ok: true, status: "dry-run" });
    expect(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).toBe(original);

    expect(await applyRepositoryChangePlan({ root, plan: planned })).toMatchObject({ ok: true, status: "requires-work" });
    const appliedConfig = fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8");
    for (const marker of ["retain-ts-projects-header", "retain-ts-projects-item", "retain-ts-manifest-header",
      "retain-ts-manifest-item", "retain-typecheck-projects-header", "retain-typecheck-projects-item"]) {
      expect(appliedConfig).toContain(marker);
    }
    expect(readFixtureYaml<FixtureConfig<"storefront", never>>(appliedConfig).tooling.typescript.projects.at(-1)).toBe("packages/money/tsconfig.json");
    expect(readFixtureYaml<FixtureConfig<"storefront", never>>(appliedConfig).tooling.typescript.manifest.at(-1)).toBe("packages/money/src/**/*.ts");
    expect(readFixtureYaml<FixtureConfig<"storefront", never>>(appliedConfig).tooling.tools.typecheck.projects.at(-1)).toBe("packages/money/tsconfig.json");
    expect(recoverRepositoryChangePlan({ root, plan: planned })).toMatchObject({ ok: true, status: "requires-work" });
    expect(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).toBe(appliedConfig);
  });

  it("dry-runs only the exact package testing-owner and gate-scope additions", async () => {
    const root = fixture({ testingSystem: true });
    const planned = plan(root, { consumers: [], examples: false });
    expect(planned.packageCreation!.configurationPaths).toEqual([
      "packages.money",
      "workspaces.money",
      "testingSystem.owners",
      "testingSystem.gates.0.scopeOwners",
      "tooling.typescript.projects",
      "tooling.typescript.manifest",
      "tooling.tools.typecheck.projects",
    ]);
    expect(planned.targetContract.testingSystem!.owners.at(-1)).toEqual({
      owner: "package:money",
      sourceRoots: ["src"],
      testRoot: "tests",
      management: "unmanaged",
      reason: "The owner was added by a repository change without an established primary test suite; declare its suite before treating testing as managed.",
    });
    expect(planned.targetContract.testingSystem!.gates[0].scopeOwners).toEqual(["application:storefront", "package:money"]);

    const before = snapshot(root);
    const dryRun = await applyRepositoryChangePlan({ root, plan: planned, dryRun: true });
    expect(dryRun, JSON.stringify(dryRun)).toMatchObject({ ok: true, status: "dry-run" });
    expect(snapshot(root)).toEqual(before);
  });

  type TestingTarget = { testingSystem: { owners: { reason: string }[]; gates: { scopeOwners: string[]; policy: { allowSkip: boolean } }[] } };
  it.each<[string, (target: TestingTarget) => void, RegExp]>([
    ["owner attributes", (target) => { target.testingSystem.owners.at(-1)!.reason = "Unreviewed owner change."; }, /unreviewed value in testingSystem\.owners/],
    ["foreign gate owner", (target) => { target.testingSystem.gates[0].scopeOwners.push("package:foreign"); }, /unreviewed change to testingSystem\.gates\.0/],
    ["existing gate policy", (target) => { target.testingSystem.gates[0].policy.allowSkip = true; }, /unreviewed change to testingSystem\.gates\.0/],
  ])("rejects an unreviewed testing-system %s change", (_name, mutateTarget, expectedError) => {
    const root = fixture({ testingSystem: true });
    const planned = plan(root, { consumers: [], examples: false });
    mutateTarget(planned.targetContract as typeof planned.targetContract & TestingTarget);
    expect(() => makeSteps(root, planned)).toThrow(expectedError);
  });

  it("records source-root-relative package layers that auto layout observes after creation", async () => {
    const root = fixture();
    const planned = plan(root);
    const pkg = planned.targetContract.packages.money;
    expect(pkg.policy.layers).toEqual({
      domain: "src/domain", application: "src/application", infrastructure: "src/infrastructure",
      ui: "src/ui", composition: "src/composition",
    });
    expect(await applyRepositoryChangePlan({ root, plan: planned })).toMatchObject({ ok: true });
    const automaticPackage = { ...pkg, root: "packages/money", policy: { ...pkg.policy, layout: "auto" as const } };
    expect(resolvePackageRoles(automaticPackage, ["packages/money/src"])).toEqual({});
    for (const role of ["domain", "application"] as const) fs.mkdirSync(path.join(root, automaticPackage.root, pkg.policy.layers[role]), { recursive: true });
    const observedDirectories = Object.values(pkg.policy.layers).map((directory) => `${automaticPackage.root}/${directory}`)
      .filter((relative) => fs.existsSync(path.join(root, relative)));
    expect(resolvePackageRoles(automaticPackage, observedDirectories)).toEqual(pkg.policy.layers);
  });

  it("rolls back an interrupted package creation through the existing journal recovery", async () => {
    const root = fixture();
    const originalConfig = addToolingComments(root);
    const planned = plan(root, { consumers: [] });
    const entry = fileURLToPath(new URL("../../../dist/index.js", import.meta.url));
    const script = `import fs from 'node:fs'; const original = fs.linkSync; fs.linkSync = (from, to) => { original(from, to); if (to.endsWith('/packages/money/package.json')) process.exit(71); }; const api = await import(${JSON.stringify(pathToFileURL(entry).href)}); await api.applyRepositoryChangePlan({ root: ${JSON.stringify(root)}, plan: ${JSON.stringify(planned)} });`;
    const child = spawn(globalThis.process.execPath, ["--input-type=module"], { stdio: ["pipe", "pipe", "pipe"] });
    child.stdin.end(script);
    let stderr = "";
    child.stderr.on("data", (data) => { stderr += data; });
    const exit = await new Promise((resolve, reject) => { child.on("error", reject); child.on("exit", resolve); });
    expect(stderr).toBe("");
    expect(exit).toBe(71);
    const recovered = recoverRepositoryChangePlan({ root, plan: planned });
    expect(recovered.issues).toEqual([]);
    expect(recovered).toMatchObject({ ok: true, status: "rolled-back" });
    expect(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).toBe(originalConfig);
    expect(fs.existsSync(path.join(root, "packages/money"))).toBe(false);
    expect(fs.existsSync(path.join(root, ".monoatlas/changes/active.json"))).toBe(false);
  });
});

describe("v4 owner fragments", () => {
  const owner = ".monoatlas/config/packages/money.yaml";
  const index = ".monoatlas/config/packages.yaml";
  it("C03 creates a first package fragment and the next package uses the same index", async () => {
    const root = fixture({ defaults: true });
    const first = plan(root, { consumers: [] });
    expect(first.blockers).toEqual([]);
    const patch = first.operations.find(({ kind }) => kind === "update-config");
    expect(patch?.configurationFiles).toContainEqual({ path: owner, sourceFingerprint: null });
    expect(patch?.configurationDirectories).toEqual([".monoatlas/config/packages"]);
    expect(await applyRepositoryChangePlan({ root, plan: first, dryRun: true })).toMatchObject({ ok: true, status: "dry-run" });
    expect(fs.existsSync(path.join(root, owner))).toBe(false);
    expect(await applyRepositoryChangePlan({ root, plan: first })).toMatchObject({ ok: true });
    expect(loadConfigurationFiles(root).authored).toMatchObject({ architectureVersion: 4, packages: { money: { name: "@shop/money" } } });
    expect(fs.readFileSync(path.join(root, index), "utf8")).toContain("money: !include config/packages/money.yaml");
    const next = plan(root, { consumers: [], packageId: "tax", workspaceId: "tax", name: "@shop/tax", root: "packages/tax" });
    expect(next.operations.find(({ kind }) => kind === "update-config")?.configurationDirectories).toBeUndefined();
    expect(await applyRepositoryChangePlan({ root, plan: next })).toMatchObject({ ok: true });
    expect(loadConfigurationFiles(root).authored).toMatchObject({ architectureVersion: 4, packages: { money: {}, tax: {} } });
  });

  it("D06 creates a package that inherits the declared package policy", async () => {
    const root = fixture({ defaults: true });
    const configFile = ".monoatlas/config.yaml";
    const document = loadConfigurationFiles(root).files.get(configFile)!.document;
    document.setIn(["defaults", "package", "extensions", "source-lint"], false);
    write(root, configFile, document.toString());
    const proposed = plan(root, { consumers: [] });
    expect(proposed.blockers).toEqual([]);
    const query = { owner: { kind: "package" as const, id: "money" } };
    expect(resolveConfigurationChoices(proposed.targetContract, query).choices).toContainEqual(expect.objectContaining({
      kind: "extensions", id: "source-lint", value: false, source: expect.objectContaining({ level: "profile" }),
    }));
    expect(await applyRepositoryChangePlan({ root, plan: proposed })).toMatchObject({ ok: true });
    expect(resolveConfigurationChoices(loadConfigurationFiles(root).authored, query).choices).toContainEqual(expect.objectContaining({
      kind: "extensions", id: "source-lint", value: false, source: expect.objectContaining({ level: "profile" }),
    }));
  });

  function interruptPackageCreation(stop: "owner" | "index") {
    const root = fixture({ defaults: true });
    const initial = fs.readFileSync(path.join(root, index), "utf8");
    const planned = plan(root, { consumers: [] });
    const entry = new URL("../../../dist/index.js", import.meta.url).href;
    const relative = stop === "index" ? index : owner;
    const operation = stop === "index" ? "renameSync" : "linkSync";
    const script = `import fs from 'node:fs'; const call = fs[${JSON.stringify(operation)}]; fs[${JSON.stringify(operation)}] = (from, to) => { call(from, to); if (to.endsWith(${JSON.stringify("/" + relative)})) process.exit(71); }; const api = await import(${JSON.stringify(entry)}); await api.applyRepositoryChangePlan({ root: ${JSON.stringify(root)}, plan: ${JSON.stringify(planned)} });`;
    const child = spawnSync(process.execPath, ["--input-type=module"], { encoding: "utf8", input: script });
    expect(child.status, child.stderr).toBe(71);
    return { root, planned, initial };
  }

  it.each(["owner", "index"] as const)("C05 recovers an interrupted split package write at %s", (stop) => {
    const { root, planned, initial } = interruptPackageCreation(stop);
    expect(recoverRepositoryChangePlan({ root, plan: planned })).toMatchObject({ ok: true, status: "rolled-back" });
    expect(fs.readFileSync(path.join(root, index), "utf8")).toBe(initial);
    expect(fs.existsSync(path.join(root, owner))).toBe(false);
    expect(fs.existsSync(path.join(root, "packages/money"))).toBe(false);
  });

  it("C05 preserves a later edit to an interrupted package write", () => {
    const { root, planned } = interruptPackageCreation("owner");
    fs.appendFileSync(path.join(root, owner), "# later user change\n");
    expect(recoverRepositoryChangePlan({ root, plan: planned })).toMatchObject({ ok: false });
    expect(fs.readFileSync(path.join(root, owner), "utf8")).toContain("# later user change");
  });
});
