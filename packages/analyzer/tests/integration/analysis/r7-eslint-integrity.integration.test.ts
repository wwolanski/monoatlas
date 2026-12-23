/*
 * @scenario-id monoatlas-analyzer-analysis-r7-eslint-integrity
 * @targets package:analyzer
 * @scenario rejects forwarded configuration/suppression override %s
 * @flow Read a configured repository → run analyzer stages → inspect diagnostics and execution evidence.
 * @expect The analyzer reports the verified result: rejects forwarded configuration/suppression override %s
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runWorkspaceTools } from "#src/features/analysis/composition/workspace-tools.js";
import { runLint } from "#src/features/analysis/infrastructure/eslint/lint-runner.js";
import { lintOwnerFiles } from "#src/features/analysis/infrastructure/eslint/oxlint-runner.js";
import { excludeSuppressedEslintEvidence } from "#src/features/analysis/infrastructure/eslint/result-integrity.js";
import { runWorkspaceClientLint } from "#src/features/analysis/infrastructure/eslint/workspace-client-lint.js";
import { runWorkspaceEslint } from "#src/features/analysis/infrastructure/eslint/workspace-lint.js";
import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";
import { resolveRepositoryConfig } from "@monoatlas/analyzer/config";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";

const roots: string[] = [];
type OwnerLintConfig = NonNullable<Parameters<typeof lintOwnerFiles>[0]["config"]>;
type WorkspaceEslintInput = Parameters<typeof runWorkspaceEslint>[0];
type WorkspaceToolsInput = Parameters<typeof runWorkspaceTools>[0];
type FixtureWorkspaceNode = WorkspaceToolsInput["inventory"]["nodes"][number] & { workspaceId: string };
type VariableUsageSourceCode = { markVariableAsUsed(name: string, node: object): boolean };
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function variableUsageSourceCode(value: unknown): VariableUsageSourceCode {
  if (value === null || typeof value !== "object" || !("markVariableAsUsed" in value) ||
      typeof value.markVariableAsUsed !== "function") {
    throw new TypeError("Expected the fixture SourceCode variable-use hook.");
  }
  return value as VariableUsageSourceCode;
}

type FallbackExecution = { scope: { paths?: readonly string[] }; fallback: { code: string; rules: readonly string[] } };

function fallbackExecution(value: unknown): FallbackExecution | undefined {
  if (value === null || typeof value !== "object" || !("fallback" in value) || !("scope" in value)) return undefined;
  const fallback = value.fallback;
  const scope = value.scope;
  if (fallback === null || typeof fallback !== "object" || scope === null || typeof scope !== "object" ||
      !("paths" in scope) || !Array.isArray(scope.paths) || !scope.paths.every((file: unknown): file is string => typeof file === "string") ||
      !("code" in fallback) || typeof fallback.code !== "string" || !("rules" in fallback) ||
      !Array.isArray(fallback.rules) || !fallback.rules.every((rule): rule is string => typeof rule === "string")) return undefined;
  return { scope: { paths: scope.paths }, fallback: { code: fallback.code, rules: fallback.rules } };
}

function fixture(file: string, source: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-r7-integrity-"));
  roots.push(root);
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), source);
  const config = explicitFixtureConfig({
    applicationRoot: ".",
    paths: { tsconfig: null }, typescript: { manifest: [], projects: [], lintProject: null },
    tools: { typecheck: { enabled: false }, knip: { enabled: false } },
  });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "r7-integrity-fixture", type: "module" }));
  fs.mkdirSync(path.join(root, ".monoatlas"));
  fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
  return { root, config: resolveRepositoryConfig(config, root) };
}

describe("canonical ESLint suppression evidence", () => {
  it("fixes tracked and reincluded files without writing ignored files in fallback discovery", () => {
    const source = "export function enabled(value) { if (!!value) return true; return false; }\n";
    const base = "services/api/src";
    const { root } = fixture(`${base}/tracked.generated.js`, source);
    fs.writeFileSync(path.join(root, `${base}/ignored.generated.js`), source);
    fs.writeFileSync(path.join(root, `${base}/keep.generated.js`), source);
    fs.writeFileSync(path.join(root, ".gitignore"), "*.generated.js\n!keep.generated.js\n");
    expect(spawnSync("git", ["init", "-q"], { cwd: root }).status).toBe(0);
    expect(spawnSync("git", ["add", "-f", `${base}/tracked.generated.js`], { cwd: root }).status).toBe(0);
    const owner = { kind: "application", applicationId: "api", workspaceId: "api" };
    const inventory: WorkspaceEslintInput["inventory"] = { nodes: [{ id: "api", root: "services/api", workspaceId: "api", owner,
      managed: true, profile: { id: "node-server" } }] };
    const tooling: WorkspaceEslintInput["tooling"] = { ignores: [], respectGitignore: true, typescript: { manifest: [] }, rules: {},
      tools: { eslint: { enabled: true }, output: { format: "text" } } };
    const result = runWorkspaceEslint({ root, inventory, tooling, fix: true, timeoutMs: 30_000 });
    expect(result.errors).toEqual([]);
    expect(fs.readFileSync(path.join(root, `${base}/ignored.generated.js`), "utf8")).toBe(source);
    for (const file of ["tracked.generated.js", "keep.generated.js"]) {
      expect(fs.readFileSync(path.join(root, base, file), "utf8")).not.toContain("!!value");
    }
  });
  it.each(["--rule", "--rule=no-debugger:off", "--suppress-all", "--suppress-rule=no-debugger", "--suppressions-location=other.json", "--parser=other-parser", "--ignore-pattern=src/main.js", "--ext=.other", "--global=window", "--inline-config", "--no-no-inline-config", "src/clean-only.js"])("rejects forwarded configuration/suppression override %s", (argument) => {
    expect(() => runLint({ root: process.cwd(), eslintArgs: [argument], execute() { throw new Error("The executor must not start."); } }))
      .toThrow("MonoAtlas owns the ESLint configuration");
  });

  it.each(["/* eslint-disable no-unused-vars */", "/* eslint no-unused-vars: off */"])("preserves findings despite inline directive %s in the CLI runner", (directive) => {
    const { root } = fixture("src/main.js", `${directive}\nconst unused = 1;\nexport {};\n`);
    const result = runLint({ root, eslintArgs: ["--eslint-only"], write() {}, writeOutput() {} });
    expect(result.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ ruleId: "no-unused-vars", severity: "error" }));
    expect(result.execution).toContainEqual(expect.objectContaining({
      executor: { provider: "eslint", integration: "command", rule: "eslint" }, status: "completed",
    }));
  });

  it("preserves the registered hook finding despite a client inline disable", () => {
    const file = "src/Widget.jsx";
    const { root, config } = fixture(file, [
      "/* eslint-disable monoatlas-react-hooks/rules-of-hooks */",
      "function useState() { return []; }",
      "export function Widget({ enabled }) {",
      "  if (enabled) useState();",
      "  return null;",
      "}",
    ].join("\n"));
    const result = runWorkspaceClientLint({ root, config, files: [path.join(root, file)], timeoutMs: 30_000 });
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ ruleId: "REACT-017", severity: "error",
      evidence: expect.objectContaining({ engine: "oxlint", providerMessageId: "conditionalOrder" }) }));
  });

  it("uses both lint engines without allowing repository files to suppress findings", () => {
    const migrated = "src/migrated.mjs";
    const fallback = "src/inline-oxlint.mjs";
    const clean = "src/{literal}.mjs";
    const { root, config } = fixture(migrated, [
      "/* eslint-disable no-debugger, no-control-regex */",
      "debugger;",
      "const unused = 1;",
      "export const pattern = /[\\x00]/;",
      "export function enabled(value) { if (!!value) return true; return false; }",
    ].join("\n"));
    fs.writeFileSync(path.join(root, fallback), "/* oxlint-disable eslint/no-debugger */\ndebugger;\nexport {};\n");
    fs.writeFileSync(path.join(root, clean), 'export const visible = "oxlint-disable";\n');

    const result = runWorkspaceClientLint({ root, config, files: [migrated, fallback, clean], timeoutMs: 30_000 });
    expect(result.errors).toEqual([]);
    expect(result.diagnostics.map(({ ruleId }) => ruleId).sort())
      .toEqual(["QUALITY-002", "no-debugger", "no-debugger", "no-extra-boolean-cast", "no-unused-vars"]);
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "no-debugger", provider: { id: "oxlint", rule: "eslint/no-debugger" },
        location: expect.objectContaining({ file: migrated, line: 2 }) }),
      expect.objectContaining({ ruleId: "no-debugger", provider: { id: "eslint", rule: "no-debugger" },
        location: expect.objectContaining({ file: fallback, line: 2 }) }),
      expect.objectContaining({ ruleId: "QUALITY-002",
        evidence: expect.objectContaining({ engine: "oxlint", messageId: "unexpected" }) }),
      expect.objectContaining({ ruleId: "no-extra-boolean-cast", fix: expect.objectContaining({ automatic: true }),
        evidence: expect.objectContaining({ engine: "oxlint", fix: expect.objectContaining({ text: "value" }) }) }),
    ]));
    expect(result.execution).toContainEqual(expect.objectContaining({
      executor: { provider: "oxlint", integration: "command", rule: "oxlint" }, status: "completed",
      scope: expect.objectContaining({ paths: [migrated, clean], coverage: "observed" }),
    }));
    expect(result.execution.flatMap((record) => {
      const metadata = fallbackExecution(record);
      return metadata?.fallback.code === "inline-configuration" ? [metadata] : [];
    })).toEqual([
      expect.objectContaining({ scope: expect.objectContaining({ paths: [fallback] }),
        fallback: expect.objectContaining({ rules: expect.arrayContaining(["no-debugger"]) }) }),
    ]);
    expect(fs.readFileSync(path.join(root, migrated), "utf8")).toContain("!!value");
  });

  it("reports an Oxlint plugin failure without running ESLint for those rules", async () => {
    const file = "src/main.mjs";
    const { root } = fixture(file, "export const ready = true;\n");
    const plugin = path.join(root, ".monoatlas", "broken-rule.mjs");
    fs.writeFileSync(plugin, 'export default { create() { throw new Error("Broken fixture plugin"); } };\n');
    let eslintCalls = 0;
    const config: OwnerLintConfig = [{
      plugins: { "monoatlas-custom": { rules: { broken: { create() { eslintCalls += 1; return {}; } } } } },
      rules: { "monoatlas-custom/broken": "error" },
    }];
    const result = await lintOwnerFiles({ root, files: [file], config, registry: {}, extensionModules: { broken: plugin } });
    expect(eslintCalls).toBe(0);
    expect(result.errors.join("\n")).toContain("Broken fixture plugin");
    expect(result.execution).toEqual([
      expect.objectContaining({ executor: { provider: "oxlint", integration: "command", rule: "oxlint" },
        status: "failed", scope: expect.objectContaining({ paths: [file], coverage: "unknown" }) }),
    ]);
  });

  it("keeps variable-usage checks with a rule that requires the ESLint scope", async () => {
    const file = "src/main.mjs";
    const { root } = fixture(file, "const retained = true;\ndebugger;\n");
    type OwnerLintPlugin = NonNullable<OwnerLintConfig[number]["plugins"]>[string];
    type OwnerLintRule = NonNullable<NonNullable<OwnerLintPlugin["rules"]>[string]>;
    const rule: OwnerLintRule = { create(context) {
      const ruleContext: unknown = context;
      if (ruleContext === null || typeof ruleContext !== "object" || !("sourceCode" in ruleContext)) {
        throw new TypeError("Expected the ESLint SourceCode context.");
      }
      const sourceCode = variableUsageSourceCode(ruleContext.sourceCode);
      return { Program(node) {
        const programNode: unknown = node;
        if (programNode === null || typeof programNode !== "object") throw new TypeError("Expected an ESLint Program node.");
        sourceCode.markVariableAsUsed("retained", programNode);
      } };
    } };
    const config: OwnerLintConfig = [{
      plugins: { "monoatlas-custom": { rules: { retain: rule } } },
      rules: { "monoatlas-custom/retain": "error", "no-unused-vars": "error", "no-debugger": "error" },
    }];
    const result = await lintOwnerFiles({ root, files: [file], config, registry: {} });
    expect(result.errors).toEqual([]);
    expect(result.results[0].messages).toEqual([expect.objectContaining({ ruleId: "no-debugger", engine: "oxlint" })]);
    expect(result.execution.flatMap((record) => {
      const fallback = fallbackExecution(record)?.fallback;
      return fallback ? [fallback] : [];
    })).toEqual([
      expect.objectContaining({ code: "extension-rule-module-required", rules: ["monoatlas-custom/retain"] }),
      expect.objectContaining({ code: "shared-variable-usage", rules: ["no-unused-vars"] }),
    ]);
  });

  it("checks syntax under the declared module grammar", () => {
    const file = "services/api/src/main.js";
    const { root } = fixture(file, "return;\n");
    const owner = { kind: "application", applicationId: "api", workspaceId: "api" };
    const inventory: WorkspaceEslintInput["inventory"] = {
      nodes: [{ id: "api", root: "services/api", workspaceId: "api", owner, managed: true, profile: { id: "node-server" } }],
      files: [{ path: file, workspaceId: "api", owner, host: "node" }],
    };
    const tooling: WorkspaceEslintInput["tooling"] = {
      ignores: [], typescript: { manifest: [] }, rules: {},
      tools: { eslint: { enabled: true }, output: { format: "text" } },
    };
    const result = runWorkspaceEslint({ root, inventory, tooling, timeoutMs: 30_000 });
    expect(result.errors).toEqual([expect.objectContaining({ message: expect.stringContaining("'return' outside of function") })]);
    expect(result.records).toContainEqual(expect.objectContaining({ status: "failed" }));
  });

  it("checks nested assertions and owner-specific aliases in directional Node ports", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-r13-p8-"));
    roots.push(root);
    const appRows: { id: string; root: string; source: string; modules: string; alias: string;
      relativePolicy: "allow-within-module" | "forbid-all" }[] = [
      { id: "api", root: "apps/api", source: "src", modules: "src/modules", alias: "@api/src", relativePolicy: "allow-within-module" },
      { id: "desktop", root: "apps/desktop", source: "main", modules: "main/modules", alias: "@desktop/main", relativePolicy: "forbid-all" },
    ];
    const fileRows: WorkspaceToolsInput["inventory"]["files"][number][] = [];
    const nodes: FixtureWorkspaceNode[] = [];
    const projectFiles: { file: string; workspaceId: string }[] = [];
    for (const app of appRows) {
      const owner = { kind: "application" as const, applicationId: app.id, workspaceId: app.id };
      const sourceFile = app.id === "api"
        ? `${app.root}/src/modules/auth/application/ports/out/account-store-port.ts`
        : `${app.root}/main/modules/auth/application/ports/out/account-email-store-port.ts`;
      const siblingFile = app.id === "api"
        ? `${app.root}/src/modules/auth/application/ports/out/account-store-port.types.ts`
        : `${app.root}/main/modules/auth/application/ports/out/account-email-store-port.types.ts`;
      const billingFile = app.id === "api"
        ? `${app.root}/src/modules/billing/infrastructure/adapters/out/billing-store.ts`
        : `${app.root}/main/modules/billing/infrastructure/adapters/out/billing-store.ts`;
      const importPath = app.id === "api"
        ? "../../../../billing/infrastructure/adapters/out/billing-store.js"
        : "./account-email-store-port.types.js";
      const localImport = app.id === "api" ? "./account-store-port.types.js" : null;
      const aliasImport = app.id === "api"
        ? "@api/src/modules/billing/infrastructure/adapters/out/billing-store.js"
        : "@desktop/main/modules/billing/infrastructure/adapters/out/billing-store.js";
      const source = [
        ...(localImport ? [`import type { LocalPort } from "${localImport}";`] : []),
        `import { store } from "${importPath}";`,
        `import { store as aliasedStore } from "${aliasImport}";`,
        'const value: unknown = "value";',
        "export const result = value as unknown as string;",
        "export const narrowed = value as unknown;",
      ].join("\n") + "\n";
      fs.mkdirSync(path.dirname(path.join(root, sourceFile)), { recursive: true });
      fs.writeFileSync(path.join(root, sourceFile), source);
      fs.mkdirSync(path.dirname(path.join(root, siblingFile)), { recursive: true });
      fs.writeFileSync(path.join(root, siblingFile), "export type LocalPort = { id: string };\n");
      fs.mkdirSync(path.dirname(path.join(root, billingFile)), { recursive: true });
      fs.writeFileSync(path.join(root, billingFile), "export const store = {};\n");
      const configFile = `${app.root}/tsconfig.json`;
      fs.mkdirSync(path.dirname(path.join(root, configFile)), { recursive: true });
      fs.writeFileSync(path.join(root, configFile), JSON.stringify({
        compilerOptions: { baseUrl: ".", paths: { [`${app.alias}/*`]: [`${app.source}/*`] } },
        include: [`${app.source}/**/*.ts`],
      }));
      nodes.push({ id: app.id, root: app.root, workspaceId: app.id, managed: true, owner });
      fileRows.push({ path: sourceFile, workspaceId: app.id, owner, host: "node" });
      projectFiles.push({ file: sourceFile, workspaceId: app.id });
    }
    const inventory: WorkspaceToolsInput["inventory"] = { nodes, files: fileRows, issues: [], excluded: [] };
    const configSource = repositoryModelConfig({
      apps: [],
      servers: appRows.map(({ id, root: appRoot }) => ({ id, workspaceId: id, root: appRoot, units: ["auth", "billing"] })),
      packages: [],
      unmanaged: [],
    });
    configSource.tooling.alias = "@client/src";
    configSource.tooling.paths.source = "apps/client/src";
    configSource.tooling.typescript.manifest = ["apps/api/src/**/*.ts", "apps/desktop/main/**/*.ts"];
    configSource.tooling.typescript.projects = ["apps/api/tsconfig.json", "apps/desktop/tsconfig.json"];
    configSource.tooling.typescript.lintProject = null;
    configSource.tooling.rules = {
      "IMPORT-002": { enabled: true, severity: null, options: { canonicalAlias: "@client/src",
        relativePolicy: "allow-within-module", files: ["apps/client/src/**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}"] }, exceptions: [] },
      "TYPESCRIPT-003": { enabled: true, severity: null, options: {}, exceptions: [] },
    };
    const resolvedModel = resolveRepositoryModel(configSource);
    const model = {
      ...resolvedModel,
      applications: resolvedModel.applications.map((application) => {
        const app = appRows.find(({ id }) => id === application.id);
        if (!app || !application.architecture || !("directories" in application.architecture)) {
          throw new Error(`Missing server architecture fixture for ${application.id}`);
        }
        return {
          ...application,
          paths: { ...application.paths, source: app.source },
          architecture: {
            ...application.architecture,
            directories: { ...application.architecture.directories, source: app.source, modules: app.modules },
          },
          rules: app.id === "desktop" ? { "IMPORT-002": { enabled: true, severity: null,
            options: { canonicalAlias: app.alias, relativePolicy: app.relativePolicy }, exceptions: [] } } : {},
        };
      }),
    };
    const config: WorkspaceToolsInput["config"] = { ...configSource, model };
    const projects: WorkspaceToolsInput["projects"] = projectFiles.map(({ file, workspaceId }) => ({
      path: `apps/${workspaceId}/tsconfig.json`, workspaceId, fileNames: [path.resolve(root, file)],
    }));
    const result = await runWorkspaceTools({ root, inventory, config, toolPart: "lint", command: "lint", projects, timeoutMs: 30_000 });

    expect(result.errors).toEqual([]);
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "TYPESCRIPT-003")).toHaveLength(2);
    const imports = result.diagnostics.filter(({ ruleId }) => ruleId === "IMPORT-002");
    expect(imports).toHaveLength(2);
    expect(imports.map(({ location }) => location?.file ?? "").sort()).toEqual([
      "apps/api/src/modules/auth/application/ports/out/account-store-port.ts",
      "apps/desktop/main/modules/auth/application/ports/out/account-email-store-port.ts",
    ]);
    expect(imports.find(({ location }) => location?.file?.includes("apps/api/"))?.message).toContain("@api/src");
    expect(result.execution).toContainEqual(expect.objectContaining({ ruleId: "IMPORT-002", status: "completed",
      owner: expect.objectContaining({ applicationId: "api" }),
      scope: expect.objectContaining({ coverage: "observed", description: expect.stringContaining("Inferred from the owner's TypeScript path configuration") }) }));
  });

  it("shares JSX variable usage with Oxlint's JavaScript unused-variable rule", () => {
    const file = "src/Widget.jsx";
    const { root, config } = fixture(file, [
      "function Button() { return null; }",
      "const unused = 1;",
      "export function Widget() { return <Button />; }",
    ].join("\n"));

    const result = runWorkspaceClientLint({ root, config, files: [file], timeoutMs: 30_000 });
    expect(result.errors).toEqual([]);
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "no-unused-vars")).toEqual([
      expect.objectContaining({ message: expect.stringContaining("'unused'"),
        evidence: expect.objectContaining({ engine: "oxlint", messageId: "unusedVar" }) }),
    ]);
  });

  it("keeps sibling file evidence while invalidating observations for the suppressed file", () => {
    const execution = ["src/suppressed.js", "src/clean.js"].map((file) => ({
      executor: { provider: "monoatlas", integration: "eslint-plugin", rule: "local/test" },
      ruleId: "BOUNDARY-002", status: "completed" as const,
      scope: { kind: "paths" as const, paths: [file], coverage: "observed" as const,
        description: "The fixture execution observed this exact path." },
    }));
    const before = structuredClone(execution);
    const result = excludeSuppressedEslintEvidence([
      { filePath: "/repo/src/suppressed.js", suppressedMessages: [{ ruleId: "local/domain-infrastructure", message: "Suppressed test finding." }] },
      { filePath: "/repo/src/clean.js" },
    ], execution, "/repo");
    expect(result[0]).toMatchObject({ status: "unknown", scope: { coverage: "unknown" } });
    expect(result[1]).toEqual(execution[1]);
    expect(execution).toEqual(before);
  });

  it.each(["/* eslint-disable no-debugger */", "/* eslint no-debugger: off */"])("does not hide generic server findings with %s", (directive) => {
    const file = "services/api/src/main.js";
    const { root } = fixture(file, `${directive}\ndebugger;\nexport const api = true;\n`);
    const owner = { kind: "application", applicationId: "api", workspaceId: "api" };
    const inventory: WorkspaceEslintInput["inventory"] = {
      nodes: [{ id: "api", root: "services/api", workspaceId: "api", owner, managed: true, profile: { id: "node-server" } }],
      files: [{ path: file, workspaceId: "api", owner, host: "node" }],
    };
    const tooling: WorkspaceEslintInput["tooling"] = {
      ignores: [], typescript: { manifest: [] }, rules: {},
      tools: { eslint: { enabled: true }, output: { format: "text" } },
    };
    const result = runWorkspaceEslint({ root, inventory, tooling, timeoutMs: 30_000 });
    expect(result.errors).toEqual([]);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      ruleId: "no-debugger", provider: { id: "oxlint", rule: "eslint/no-debugger" },
      location: expect.objectContaining({ file, line: 2, column: 1 }),
    }));
    expect(result.records).toContainEqual(expect.objectContaining({ status: "completed", scope: expect.objectContaining({ coverage: "observed" }) }));
  });
});

describe("server source rules", () => {
  function serverFixture(typedSwitch = false) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-server-source-"));
    roots.push(root);
    const configSource = repositoryModelConfig({
      apps: [], packages: [], unmanaged: [],
      servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }],
    });
    const project = "services/api/tsconfig.json";
    const source = "services/api/src/modules/orders";
    const files = {
      [source + "/index.ts"]: 'export * from "./domain/id.js"; export { id as identifier } from "./domain/forward.js";',
      [source + "/domain/forward.ts"]: 'export { id } from "./id.js";',
      [source + "/application/check.ts"]: [
        'import { id } from "../domain/id";',
        "export const x = id as unknown as string;",
        "Promise.resolve(1);",
        "if (Promise.resolve(true)) console.log(x);",
        "[1].filter(async () => true);",
        "export const y = { ...Promise.resolve(1) };",
        "[1].forEach(async () => {});",
      ].join("\n"),
      [source + "/application/clean.ts"]: [
        'import { id } from "../domain/id.js";',
        "export const x = String(id);",
        "void Promise.resolve(1);",
        "export async function allowed() { if (await Promise.resolve(true)) return [1].filter(Boolean); return []; }",
        "export const y = { ...{ id } };",
        "[1].forEach(() => {});",
      ].join("\n"),
      [source + "/domain/typed.tsx"]: "Promise.resolve(1);",
      [source + "/domain/typed.mts"]: "Promise.resolve(1);",
      [source + "/domain/typed.cts"]: "Promise.resolve(1);",
      [source + "/domain/types/contract.d.ts"]: "export declare const contract: string;",
      [source + "/domain/types/types.ts"]: "export const value = 1;",
      [source + "/domain/types/id.ts"]: "export type Id = string;",
      [source + "/domain/id.ts"]: "export const id = 1;",
      ...(typedSwitch ? {
        [source + "/application/missing-case.ts"]: [
          'type View = "loading" | "ready";',
          "export function render(view: View) {",
          "  switch (view) {",
          '    case "loading": return 0;',
          "  }",
          "}",
        ].join("\n"),
        [source + "/application/test/ignored.test.ts"]: [
          'type View = "loading" | "ready";',
          "export function render(view: View) {",
          "  switch (view) {",
          '    case "loading": return 0;',
          "  }",
          "}",
        ].join("\n"),
      } : {}),
    };
    for (const [file, contents] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), contents);
    }
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module", private: true }));
    fs.writeFileSync(path.join(root, project), JSON.stringify({ compilerOptions: {
      target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, types: [],
    }, include: ["src/**/*"] }));
    configSource.tooling.typescript.manifest = ["services/api/src/**/*.{cts,mts,ts,tsx}"];
    configSource.tooling.typescript.projects = [project];
    configSource.tooling.typescript.lintProject = null;
    if (typedSwitch) Object.assign(configSource.applications.api.architecture, { typedSwitchExhaustiveness: true });
    const model = resolveRepositoryModel(configSource);
    const app = model.applications[0];
    const { owner, workspaceId } = app;
    const inventory: WorkspaceEslintInput["inventory"] = {
      nodes: [{ id: workspaceId, workspaceId, root: app.root, owner, profile: app.profile, managed: true }],
      applications: [app],
      files: Object.keys(files).map((file) => ({ path: file, workspaceId, owner, host: "node" })),
    };
    const input: WorkspaceEslintInput = { root, inventory, tooling: configSource.tooling,
      projects: [{ path: project, workspaceId, files: Object.keys(files) }], timeoutMs: 30_000 };
    return { input, source, project, configSource, model };
  }

  it("routes the declared server typed-switch policy through the actual workspace worker", async () => {
    const { input, source, project, configSource, model } = serverFixture(true);
    const config: WorkspaceToolsInput["config"] = { ...configSource, model };
    const projects: WorkspaceToolsInput["projects"] = [{ path: project, workspaceId: "api",
      fileNames: input.projects![0].files.map((file) => path.resolve(input.root, file)) }];
    const result = await runWorkspaceTools({ root: input.root,
      inventory: { ...input.inventory, files: input.inventory.files ?? [], issues: [], excluded: [] }, config, projects,
      toolPart: "lint", command: "lint", timeoutMs: 30_000 });
    const findings = result.diagnostics.filter(({ ruleId }) => ruleId === "TYPESCRIPT-008");
    expect(result.errors).toEqual([]);
    expect(findings).toEqual([expect.objectContaining({
      location: expect.objectContaining({ file: source + "/application/missing-case.ts" }),
    })]);
    expect(result.execution).toContainEqual(expect.objectContaining({ ruleId: "TYPESCRIPT-008", status: "completed",
      executor: expect.objectContaining({ provider: "typescript-eslint", integration: "eslint-plugin", rule: "@typescript-eslint/switch-exhaustiveness-check" }),
      scope: expect.objectContaining({ coverage: "observed", paths: expect.not.arrayContaining([source + "/application/test/ignored.test.ts"]) }) }));
  });

  it.each([false, true])("attests independent Promise and contract checks (eslintOnly=%s)", (eslintOnly) => {
    const { input, source } = serverFixture();
    const result = runWorkspaceEslint({ ...input, eslintOnly });
    expect(result.errors).toEqual([]);
    const byFile = (file: string) => result.diagnostics.filter(({ location }) => location?.file === source + file).map(({ ruleId }) => ruleId);
    const syntax = ["IMPORT-001", "TYPESCRIPT-001", "TYPESCRIPT-003", "TYPESCRIPT-004", "TYPESCRIPT-005", "TYPESCRIPT-006", "TYPESCRIPT-007"];
    const types = ["TYPE-002", "TYPE-006", "TYPE-007"];
    expect(byFile("/application/check.ts")).toEqual(expect.arrayContaining(syntax));
    for (const suffix of ["tsx", "mts", "cts"]) expect(byFile("/domain/typed." + suffix)).toContain("TYPESCRIPT-001");
    expect(byFile("/domain/types/contract.d.ts").filter((id) => types.includes(id))).toEqual([]);
    expect(result.records.some(({ ruleId, scope }) => ruleId?.startsWith("TYPESCRIPT-") &&
      scope.paths.includes(source + "/domain/types/contract.d.ts"))).toBe(false);
    expect(byFile("/domain/types/types.ts")).toEqual(expect.arrayContaining(types));
    expect(byFile("/application/clean.ts").filter((id) => syntax.includes(id))).toEqual([]);
    expect(byFile("/domain/types/id.ts").filter((id) => types.includes(id))).toEqual([]);
    expect(byFile("/index.ts")).toEqual(expect.arrayContaining(["API-002", "API-003", "API-004"]));
    expect(byFile("/domain/forward.ts")).toContain("API-005");
    for (const id of ["API-002", "API-003", "API-004"]) {
      expect(result.records.filter(({ ruleId, scope }) => ruleId === id && scope.coverage === "observed")
        .flatMap(({ scope }) => scope.paths), id).toEqual([source + "/index.ts"]);
    }
    for (const id of [...syntax, ...types]) {
      const file = source + (types.includes(id) ? "/domain/types/types.ts" : "/application/check.ts");
      expect(result.records.some((entry) => entry.ruleId === id && entry.status === "completed" &&
        entry.scope.coverage === "observed" && entry.scope.paths.includes(file)), id).toBe(true);
    }
  });

  it("loads scoped consumer source rules for a server and preserves path exceptions", () => {
    const { input, source } = serverFixture();
    const { root } = input;
    fs.symlinkSync(path.join(process.cwd(), "node_modules"), path.join(root, "node_modules"), "junction");
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/index.js"), `
      import { defineMessage } from "@monoatlas/analyzer/extension";
      const code = "CUSTOM-981";
      const definition = defineMessage({
        code, summary: "Module source requires a review.", reason: "A local policy requires reviewing each application module.",
        fix: "Request a review from the application owner.",
        configuration: {
          architecture: { status: "unmapped", effects: [], reason: "This custom policy checks reviewed source files." },
          inputs: [{ path: "application files", role: "checker-facts", description: "The checker inspects selected application module files." }],
        },
        executors: [{ provider: "monoatlas-custom", integration: "custom-eslint-rule", rule: "monoatlas-custom/review" }],
      });
      export default {
        registry: { custom: { review: definition } },
        rules: { review: { ruleId: code, files: ["services/api/src/modules/*/application/**/*.ts"], rule: {
          meta: { type: "problem", schema: [], messages: { review: "Review this source." } },
          create(context) { return { Program(node) { context.report({ node, messageId: "review" }); } }; },
        } } },
      };`);
    input.tooling.rules = { "CUSTOM-981": { enabled: true, severity: "warning", options: {}, exceptions: [source + "/application/clean.ts"] } };
    const result = runWorkspaceEslint({ ...input, eslintOnly: true });
    expect(result.errors).toEqual([]);
    expect(result.diagnostics.filter(({ ruleId }) => ruleId === "CUSTOM-981")).toEqual([
      expect.objectContaining({ severity: "warning", location: expect.objectContaining({ file: source + "/application/check.ts" }) }),
    ]);
    expect(result.records.filter(({ ruleId }) => ruleId === "CUSTOM-981").flatMap(({ scope }) => scope.paths))
      .toEqual([source + "/application/check.ts"]);
  });

  it("does not substitute aggregate, sibling or ambiguous TypeScript projects", () => {
    const { input, project } = serverFixture();
    const [owned] = input.projects ?? [];
    const aggregate = { ...owned, path: "tsconfig.json", aggregate: true };
    const sibling = { ...owned, path: "services/worker/tsconfig.json", workspaceId: "worker" };
    for (const projects of [[aggregate, sibling], [owned, { ...owned, path: project + ".other" }]]) {
      const result = runWorkspaceEslint({ ...input, projects });
      expect(result.errors.length).toBeGreaterThan(0);
      expect(result.records.every(({ status }) => status !== "completed")).toBe(true);
    }
  });
});
