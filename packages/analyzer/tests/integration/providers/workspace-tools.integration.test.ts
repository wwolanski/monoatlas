/*
 * @scenario-id monoatlas-analyzer-providers-workspace-tools
 * @targets package:analyzer
 * @scenario discovers configured TypeScript projects and follows references without building
 * @flow Create bounded repository fixtures → run the provider adapter → inspect facts, results, and evidence.
 * @expect The analyzer reports the verified result: discovers configured TypeScript projects and follows references without building
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, it } from "vitest";

import { discoverWorkspaceProjects } from "#src/features/analysis/composition/operations/projects.js";
import { runWorkspaceTools } from "#src/features/analysis/composition/workspace-tools.js";
import { createWalkWorkspaceSourceFiles } from "#src/features/repository/infrastructure/observation/workspace-tool-support.js";
import { observeRepositorySelection } from "#src/features/repository/selection.js";
import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

import { linkConsumerTypeScript } from "../../../../../scripts/acceptance/fixtures/typescript.mjs";

type ToolInput = Parameters<typeof runWorkspaceTools>[0];
type FixtureOwner = { kind: string; applicationId?: string; workspaceId?: string; businessUnitId?: string; packageId?: string };
interface FixtureInventory {
  nodes: { id: string; root: string; workspaceId: string; owner: FixtureOwner; managed: boolean; profile?: { id: string } }[];
  files?: { path: string; workspaceId: string; owner: FixtureOwner; host: string }[];
}
interface FixtureInput {
  root: string;
  inventory: FixtureInventory;
  command: ToolInput["command"];
  timeoutMs?: number;
  projects?: ToolInput["projects"];
  config: {
    model?: { applications: readonly { owner: object; rules?: object }[] };
    tooling: {
      ignores?: string[];
      rules?: object;
      tools: { eslint?: { enabled: boolean }; knip?: { enabled: boolean; config?: string | null; directory?: string | null; project?: string }; typecheck?: { enabled: boolean; projects: string[] } };
      typescript?: { projects: string[]; lintProject?: string; manifest?: string[] };
    };
  };
}

async function runFixtureWorkspaceTools(input: FixtureInput) {
  // Omitted inventory.files exercises fallback source discovery for these isolated providers.
  const result = await runWorkspaceTools({ ...input, config: input.config as ToolInput["config"], inventory: { ...input.inventory, issues: [], excluded: [] } as ToolInput["inventory"] });
  const execution = result.execution.map((record) => {
    const owner = record.owner;
    assert.ok(owner && typeof owner === "object");
    const fixtureOwner: FixtureOwner = {
      ...owner,
      ...("businessUnitId" in owner && typeof owner.businessUnitId === "string" ? { businessUnitId: owner.businessUnitId } : {}),
    };
    return { ...record, owner: fixtureOwner };
  });
  return { ...result, execution };
}

function projectEdges(projects: object | null | undefined) {
  assert.ok(projects && "edges" in projects && Array.isArray(projects.edges));
  return projects.edges.map((edge: unknown) => {
    assert.ok(edge && typeof edge === "object" && "from" in edge && "to" in edge);
    return { from: edge.from, to: edge.to };
  });
}

function messageIdOf(evidence: unknown) {
  return evidence && typeof evidence === "object" && "messageId" in evidence ? evidence.messageId : undefined;
}

const registry: typeof lintMessageRegistry & { workspaceLintFixture?: Record<string, ReturnType<typeof defineMessage>> } = lintMessageRegistry;
const roots: string[] = [];

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-workspace-tools-"));
  roots.push(root);
  return root;
}

function write(root: string, file: string, content: string) {
  const absolute = path.join(root, file);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, content);
  return absolute;
}

function inventory(): FixtureInventory {
  return {
    nodes: [
      { id: "$root", root: ".", workspaceId: "$root", owner: { kind: "repository" }, managed: true },
      { id: "client", root: "apps/client", workspaceId: "client", owner: { kind: "application", applicationId: "client", workspaceId: "client" }, profile: { id: "react-client" }, managed: true },
      { id: "server", root: "apps/server", workspaceId: "server", owner: { kind: "application", applicationId: "server", workspaceId: "server" }, managed: true },
    ],
  };
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("workspace fallback source discovery", () => {
  it("keeps tracked ignored files and respects opt-out", () => {
    const root = makeRoot();
    execFileSync("git", ["init", "-q", root]);
    write(root, ".gitignore", "generated/\n");
    write(root, "generated/tracked.ts", "export {};\n");
    write(root, "generated/local.ts", "export {};\n");
    execFileSync("git", ["-C", root, "add", "-f", "generated/tracked.ts"]);
    const walk = createWalkWorkspaceSourceFiles(fs);
    const list = (respectGitignore: boolean) => walk(root, new Set([".ts"]), new Set([".git"]), [],
      { root, policy: observeRepositorySelection(root, { respectGitignore }) }).map((file) => path.relative(root, file).replaceAll(path.sep, "/")).sort();
    assert.deepEqual(list(true), ["generated/tracked.ts"]);
    assert.deepEqual(list(false), ["generated/local.ts", "generated/tracked.ts"]);
  });
});

describe("workspace tools", () => {
  it("discovers configured TypeScript projects and follows references without building", async () => {
    const root = makeRoot();
    linkConsumerTypeScript(root);
    write(root, "apps/client/base/tsconfig.json", JSON.stringify({
      compilerOptions: { composite: true, declaration: true, declarationDir: "./types", rootDir: "./src", target: "ES2022" },
      include: ["src/**/*.ts"],
    }));
    write(root, "apps/client/base/src/index.ts", "export const base = 1;\n");
    write(root, "apps/client/tsconfig.json", JSON.stringify({
      compilerOptions: { composite: true, target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext" },
      files: ["src/index.ts"], references: [{ path: "./base" }],
    }));
    write(root, "apps/client/src/index.ts", "import { base } from './base'; export const value = base;\n");
    const config = { tooling: { typescript: { projects: ["apps/client/tsconfig.json"] }, tools: { typecheck: { enabled: true, projects: ["apps/client/tsconfig.json"] } } } };
    const found = discoverWorkspaceProjects({ root, config, inventory: inventory() });
    assert.deepEqual(found.errors, []);
    assert.deepEqual(found.projects.map(({ path: projectPath }) => projectPath), ["apps/client/tsconfig.json", "apps/client/base/tsconfig.json"]);
    assert.equal(found.projects[0].owner.applicationId, "client");
    assert.ok(path.isAbsolute(found.projects[0].fileNames[0]));

    const result = await runFixtureWorkspaceTools({ root, config, inventory: inventory(), projects: found.projects, command: "typecheck" });
    assert.equal(projectEdges(result.projects).length, 1);
    assert.ok(result.errors.some(({ message }) => message.includes("declarations are missing")));
    assert.ok(result.execution.some(({ status }) => status === "prerequisite-missing"));
    assert.equal(fs.existsSync(path.join(root, "apps/client/base/types/index.d.ts")), false, "checking must not emit referenced declarations");
  });

  it("rejects TypeScript project paths outside the repository and projects under unmanaged owners", () => {
    const root = makeRoot();
    write(root, "apps/unmanaged/tsconfig.json", JSON.stringify({ include: ["src/**/*.ts"] }));
    write(root, "apps/unmanaged/src/main.ts", "export const value = 1;\n");
    const inv = inventory();
    inv.nodes.push({ id: "unmanaged", root: "apps/unmanaged", workspaceId: "unmanaged", owner: { kind: "package", packageId: "unmanaged" }, managed: false });
    const escaped = discoverWorkspaceProjects({ root, inventory: inv, config: { tooling: { tools: { typecheck: { projects: ["../outside/tsconfig.json"] } } } } });
    assert.equal(escaped.projects.length, 0);
    assert.ok(escaped.errors[0].message.includes("must be repository-relative"));
    const unmanaged = discoverWorkspaceProjects({ root, inventory: inv, config: { tooling: { tools: { typecheck: { projects: ["apps/unmanaged/tsconfig.json"] } } } } });
    assert.equal(unmanaged.projects.length, 0);
    assert.ok(unmanaged.errors[0].message.includes("unmanaged owner"));
  });

  it("rejects a TypeScript project that includes another owner’s source files", () => {
    const root = makeRoot();
    write(root, "apps/server/tsconfig.json", JSON.stringify({ include: ["../client/src/**/*.ts"] }));
    write(root, "apps/client/src/main.ts", "export const value = 1;\n");
    const result = discoverWorkspaceProjects({ root, inventory: inventory(), config: { tooling: { tools: { typecheck: { projects: ["apps/server/tsconfig.json"] } } } } });
    assert.equal(result.projects.length, 0);
    assert.ok(result.errors[0].message.includes("another or unmanaged workspace"));
  });

  it("preserves a legal cross-owner project reference and reports missing declarations without building", async () => {
    const root = makeRoot();
    linkConsumerTypeScript(root);
    const inv = inventory();
    inv.nodes.push({ id: "contracts", root: "packages/contracts", workspaceId: "contracts", owner: { kind: "package", packageId: "contracts", workspaceId: "contracts" }, managed: true });
    write(root, "packages/contracts/tsconfig.json", JSON.stringify({ compilerOptions: { composite: true, declaration: true, target: "ES2022" }, include: ["src/**/*.ts"] }));
    write(root, "packages/contracts/src/index.ts", "export interface Contract { id: string }\n");
    write(root, "apps/server/tsconfig.json", JSON.stringify({ compilerOptions: { composite: true, target: "ES2022" }, files: ["src/main.ts"], references: [{ path: "../../packages/contracts" }] }));
    write(root, "apps/server/src/main.ts", "export const server = true;\n");
    const config = { tooling: { tools: { typecheck: { enabled: true, projects: ["apps/server/tsconfig.json"] } }, typescript: { projects: [] } } };
    const found = discoverWorkspaceProjects({ root, config, inventory: inv });
    assert.deepEqual(found.errors, []);
    assert.deepEqual(found.projects.map(({ path: projectPath }) => projectPath), ["apps/server/tsconfig.json", "packages/contracts/tsconfig.json"]);
    assert.equal(found.projects[0].owner.applicationId, "server");
    assert.equal(found.projects[1].owner.packageId, "contracts");
    const result = await runFixtureWorkspaceTools({ root, config, inventory: inv, command: "typecheck" });
    assert.ok(projectEdges(result.projects).some(({ from, to }) => from === "apps/server/tsconfig.json" && to === "packages/contracts/tsconfig.json"));
    assert.ok(result.execution.some(({ executor, status }) => executor.project === "apps/server/tsconfig.json" && status === "prerequisite-missing"));
    assert.equal(fs.existsSync(path.join(root, "packages/contracts/src/index.d.ts")), false);
  });

  it("does not use a JavaScript parser for TypeScript outside configured projects", async () => {
    const root = makeRoot();
    write(root, "apps/server/src/main.ts", "export const value: number = 1;\n");
    const result = await runFixtureWorkspaceTools({ root, inventory: inventory(), command: "lint", config: { tooling: { ignores: [], tools: { eslint: { enabled: true } }, typescript: { projects: [] } } } });
    assert.ok(result.errors.some(({ stage, message }) => stage === "eslint" && message.includes("outside all configured TypeScript projects")));
    assert.ok(result.execution.some(({ owner, status }) => owner.applicationId === "server" && status === "unknown"));
  });

  it("keeps ESLint parser failures as execution errors with unknown coverage", async () => {
    const root = makeRoot();
    const file = "apps/server/src/invalid.js";
    write(root, file, "const value = ;\n");
    const result = await runFixtureWorkspaceTools({ root, inventory: inventory(), command: "lint", config: { tooling: { ignores: [], tools: { eslint: { enabled: true } }, typescript: { projects: [] } } } });
    assert.equal(result.diagnostics.length, 0);
    assert.ok(result.errors.some(({ stage, message }) => stage === "eslint" && message.includes("Parsing error")));
    assert.ok(result.execution.some(({ owner, status, scope }) => owner.applicationId === "server" && status === "failed" && scope.coverage === "unknown"));
  });

  it("runs Oxlint with explicit per-owner file evidence and node globals for a server", async () => {
    const root = makeRoot();
    const file = "apps/server/src/main.js";
    write(root, file, "debugger;\nmodule.exports = [process.version, window.location];\n");
    const result = await runFixtureWorkspaceTools({ root, inventory: inventory(), command: "lint", config: { tooling: { ignores: [], tools: { eslint: { enabled: true } }, typescript: { projects: [] } } } });
    for (const ruleId of ["no-debugger", "no-undef"]) {
      assert.ok(result.diagnostics.some(({ ruleId: actual, provider, location }) => actual === ruleId &&
        provider.id === "oxlint" && provider.rule === `eslint/${ruleId}` && location?.file === file), JSON.stringify(result.diagnostics));
    }
    assert.deepEqual(result.errors, []);
    const record = result.execution.find(({ owner, executor }) => owner.applicationId === "server" && executor.provider === "oxlint");
    assert.ok(record);
    assert.deepEqual(record.scope.paths, [file]);
    assert.equal(record.scope.coverage, "observed");
    assert.equal(record.status, "completed");
    assert.ok(result.limitations.some((entry) => entry.includes("consumer .monoatlas extensions")));
  });

  it("preserves every upstream ESLint finding as a located diagnostic", async () => {
    const root = makeRoot();
    const broken = "apps/server/src/sanitizer.js";
    const repeated = "apps/server/src/callback.js";
    write(root, broken, String.raw`export const pattern = /\x00/;
export const escape = /\:/;
export function callback({}) {}
`);
    write(root, repeated, "export function other({}) {}\n");
    write(root, "healthy.js", "export const healthy = true;\n");
    const config = { tooling: { ignores: [], tools: { eslint: { enabled: true } }, typescript: { projects: [] } } };
    const result = await runFixtureWorkspaceTools({ root, inventory: inventory(), command: "lint", config });
    assert.deepEqual(result.errors, []);
    for (const [file, line, column, rule, message] of [
      [broken, 2, 24, "no-useless-escape/unnecessaryEscape", "Unnecessary escape character"],
      [broken, 3, 26, "no-empty-pattern/unexpected", "Unexpected empty object pattern"],
      [repeated, 1, 23, "no-empty-pattern/unexpected", "Unexpected empty object pattern"],
    ] as const) {
      const [ruleId, messageId] = rule.split("/");
      const finding = result.diagnostics.find(({ ruleId: actualRule, evidence, location }) =>
        actualRule === ruleId && messageIdOf(evidence) === messageId && location?.file === file &&
        location.line === line && location.column === column);
      assert.ok(finding, JSON.stringify(result.diagnostics));
      assert.ok(finding.message.includes(message), finding.message);
      assert.equal(finding.provider.id, "eslint");
      assert.equal(finding.provider.rule, ruleId);
    }
    assert.ok(result.diagnostics.some(({ ruleId, location }) => ruleId === "QUALITY-002" && location?.file === broken && location.line === 1),
      "registered findings remain available beside upstream extras");
    const failed = result.execution.find(({ owner }) => owner.applicationId === "server");
    assert.ok(failed);
    assert.equal(failed.status, "completed");
    assert.equal(failed.scope.coverage, "observed");
    assert.equal(failed.error, undefined);
    assert.ok(result.execution.some(({ owner, status, scope }) => owner.kind === "repository" && status === "completed" && scope.paths.includes("healthy.js")));

    write(root, broken, "export const fixed = true;\n");
    write(root, repeated, "export function other() {}\n");
    const repaired = await runFixtureWorkspaceTools({ root, inventory: inventory(), command: "lint", config });
    assert.deepEqual(repaired.errors, []);
    assert.ok(repaired.execution.some(({ owner, status, scope }) => owner.applicationId === "server" && status === "completed" && scope.coverage === "observed"));
  });

  it("retains mapped and upstream findings for the same owner", async () => {
    const root = makeRoot();
    const file = "apps/server/src/main.js";
    write(root, file, "debugger;\nexport function callback({}) {}\n");
    registry.workspaceLintFixture = { debugger: defineMessage({
      code: "QUALITY-901", summary: "Remove debugger statements.",
      executors: [{ provider: "eslint", integration: "core-rule", rule: "no-debugger" }],
    }) };
    try {
      const result = await runFixtureWorkspaceTools({ root, inventory: inventory(), command: "lint",
        config: { tooling: { ignores: [], tools: { eslint: { enabled: true } }, typescript: { projects: [] } } } });
      assert.ok(result.diagnostics.some(({ ruleId, location }) => ruleId === "QUALITY-901" && location?.file === file && location.line === 1));
      assert.ok(result.diagnostics.some(({ ruleId, evidence, location }) => ruleId === "no-empty-pattern" &&
        messageIdOf(evidence) === "unexpected" && location?.file === file && location.line === 2 && location.column === 26));
      assert.deepEqual(result.errors, []);
      assert.ok(result.execution.some(({ owner, status, scope }) => owner.applicationId === "server" && status === "completed" && scope.coverage === "observed"));
    } finally {
      delete registry.workspaceLintFixture;
    }
  });

  it("keeps registered ESLint message-ID mismatches as execution failures", async () => {
    const root = makeRoot();
    const file = "apps/server/src/empty-pattern.js";
    write(root, file, "export function callback({}) {}\n");
    registry.workspaceLintFixture = { emptyPattern: defineMessage({
      code: "QUALITY-902", summary: "Reject empty parameter patterns.",
      executors: [{ provider: "eslint", integration: "core-rule", rule: "no-empty-pattern", messageIds: ["expected"] }],
    }) };
    try {
      const result = await runFixtureWorkspaceTools({ root, inventory: inventory(), command: "lint",
        config: { tooling: { ignores: [], tools: { eslint: { enabled: true } }, typescript: { projects: [] } } } });
      assert.equal(result.diagnostics.some(({ ruleId }) => ruleId === "no-empty-pattern"), false);
      assert.ok(result.errors.some(({ stage, message }) => stage === "eslint" && message.includes("no-empty-pattern")));
      assert.ok(result.execution.some(({ owner, status, scope }) => owner.applicationId === "server" && status === "failed" && scope.coverage === "unknown"));
    } finally {
      delete registry.workspaceLintFixture;
    }
  });

  it("does not run generic ESLint for React-client nodes in the actual inventory shape", async () => {
    const root = makeRoot();
    const file = "apps/client/src/main.js";
    write(root, file, "export const client = true;\n");
    const inv = inventory();
    inv.files = [{ path: file, workspaceId: "client", owner: inv.nodes[1].owner, host: "browser" }];
    const result = await runFixtureWorkspaceTools({ root, inventory: inv, command: "lint", config: { tooling: { ignores: [], tools: { eslint: { enabled: true } }, typescript: { projects: [], manifest: [] } } } });
    assert.equal(result.execution.some(({ executor, owner }) => executor.provider === "eslint" && owner.applicationId === "client"), false);
  });

  it("uses inventory file ownership for business-unit files inside an application workspace", async () => {
    const root = makeRoot();
    const file = "apps/server/src/business.js";
    write(root, file, "export const value = 1;\n");
    const inv = inventory();
    inv.files = [{ path: file, workspaceId: "server", owner: { kind: "business-unit", applicationId: "server", businessUnitId: "billing", workspaceId: "server" }, host: "node" }];
    const result = await runFixtureWorkspaceTools({ root, inventory: inv, command: "lint", config: { tooling: { ignores: [], tools: { eslint: { enabled: true } }, typescript: { projects: [], manifest: [] } } } });
    const record = result.execution.find(({ owner }) => owner.businessUnitId === "billing");
    assert.ok(record, JSON.stringify(result.execution));
    assert.ok(record);
    assert.deepEqual(record.scope.paths, [file]);
    assert.equal(record.scope.coverage, "observed");
  });

  it("limits typed ESLint evidence to both the project and typescript.manifest", async () => {
    const root = makeRoot();
    write(root, "apps/server/tsconfig.json", JSON.stringify({ include: ["src/**/*.ts"], compilerOptions: { target: "ES2022" } }));
    write(root, "apps/server/src/included.ts", [
      "interface Entry { id: number }",
      "function read(entry: Entry): string;",
      "function read(entry: Entry): string { return String(entry.id); }",
      "export const included: string = read({ id: 1 });",
    ].join("\n"));
    write(root, "apps/server/src/omitted.ts", "export const omitted: number = 1;\n");
    const result = await runFixtureWorkspaceTools({ root, inventory: inventory(), command: "lint", config: { tooling: { ignores: [], tools: { eslint: { enabled: true } }, typescript: { projects: [], lintProject: "apps/server/tsconfig.json", manifest: ["apps/server/src/included.ts"] } } } });
    assert.ok(result.execution.some(({ scope }) => scope.paths.includes("apps/server/src/included.ts")));
    assert.ok(result.execution.some(({ status, scope }) => status === "unknown" && scope.paths.includes("apps/server/src/omitted.ts")));
    assert.ok(result.errors.some(({ message }) => message.includes("outside typescript.manifest")));
    assert.ok(!result.errors.some(({ message }) => message.includes("included.ts")), JSON.stringify(result.errors));
  });

  it("does not claim an explicit file whose ESLint result is ignored", async () => {
    const root = makeRoot();
    const file = "apps/server/src/node_modules/generated.js";
    write(root, file, "export const generated = true;\n");
    const inv = inventory();
    inv.files = [{ path: file, workspaceId: "server", owner: inv.nodes[2].owner, host: "node" }];
    const result = await runFixtureWorkspaceTools({ root, inventory: inv, command: "lint", config: { tooling: { ignores: [], tools: { eslint: { enabled: true } }, typescript: { projects: [], manifest: [] } } } });
    const record = result.execution.find(({ executor, owner }) => executor.provider === "eslint" && owner.applicationId === "server");
    assert.ok(record);
    assert.equal(record.status, "failed");
    assert.equal(record.scope.coverage, "unknown");
    assert.ok(record.error && typeof record.error === "object");
    assert.ok(record.error.message.includes("did not return results for every eligible input"));
  });

  it("honors TYPECHECK-001 disable, severity, and file exceptions", async () => {
    const root = makeRoot();
    linkConsumerTypeScript(root);
    write(root, "apps/server/tsconfig.json", JSON.stringify({ include: ["src/**/*.ts"], compilerOptions: { target: "ES2022", strict: true } }));
    write(root, "apps/server/src/main.ts", "const value: string = 1;\n");
    write(root, "apps/server/src/ignored.ts", "const ignored: string = 2;\n");
    const base = { tooling: { tools: { typecheck: { enabled: true, projects: ["apps/server/tsconfig.json"] } }, typescript: { projects: [] } } };
    const checked = await runFixtureWorkspaceTools({ root, inventory: inventory(), command: "typecheck", config: { ...base, tooling: { ...base.tooling, rules: { "TYPECHECK-001": { severity: "warning", exceptions: ["apps/server/src/ignored.ts"] } } } } });
    assert.ok(checked.diagnostics.some(({ ruleId, severity, location }) => ruleId === "TYPECHECK-001" && severity === "warning" && location?.file === "apps/server/src/main.ts"));
    assert.ok(!checked.diagnostics.some(({ location }) => location?.file === "apps/server/src/ignored.ts"));
    const disabled = await runFixtureWorkspaceTools({ root, inventory: inventory(), command: "typecheck", config: { ...base, tooling: { ...base.tooling, rules: { "TYPECHECK-001": false } } } });
    assert.equal(disabled.diagnostics.length, 0);
    assert.ok(disabled.execution.some(({ executor, status }) => executor.provider === "typescript" && status === "disabled"));
  });

  it("uses each application's local typecheck control without enabling another owner", async () => {
    const root = makeRoot();
    linkConsumerTypeScript(root);
    for (const name of ["client", "server"]) {
      write(root, `apps/${name}/tsconfig.json`, JSON.stringify({ compilerOptions: { types: [], target: "ES2022", strict: true }, include: ["src/*.ts"] }));
      write(root, `apps/${name}/src/main.ts`, "export const value: string = 1;\n");
    }
    const config = { model: { applications: [{ owner: { workspaceId: "client" }, rules: { "TYPECHECK-001": { enabled: true, severity: "warning", options: {}, exceptions: [] } } }] },
      tooling: { tools: { typecheck: { enabled: true, projects: ["apps/client/tsconfig.json", "apps/server/tsconfig.json"] } }, rules: { "TYPECHECK-001": false } } };
    const result = await runFixtureWorkspaceTools({ root, inventory: inventory(), command: "typecheck", config });
    assert.equal(result.errors.length, 0);
    assert.equal(result.diagnostics.length, 1);
    assert.equal(result.diagnostics[0].severity, "warning");
    assert.equal(result.diagnostics[0].location?.file, "apps/client/src/main.ts");
    assert.ok(result.execution.some((record) => record.owner.applicationId === "server" && record.status === "disabled"));
  });

  it("records a timed-out ESLint invocation without claiming coverage", async () => {
    const root = makeRoot();
    write(root, "apps/server/src/main.js", "debugger;\n");
    const result = await runFixtureWorkspaceTools({ root, inventory: inventory(), command: "lint", timeoutMs: 1,
      config: { tooling: { ignores: [], tools: { eslint: { enabled: true } }, typescript: { projects: [] } } } });
    const record = result.execution.find(({ owner }) => owner.applicationId === "server");
    assert.ok(record);
    assert.equal(record.status, "timed-out");
    assert.equal(record.scope.coverage, "unknown");
    assert.ok(record.error && typeof record.error === "object");
    assert.equal(record.error.kind, "timeout");
  });

  it("keeps Knip at repository scope and reports a missing config as an execution failure", async () => {
    const root = makeRoot();
    const result = await runFixtureWorkspaceTools({ root, inventory: inventory(), command: "dead-code", config: { tooling: { tools: { knip: { enabled: true, config: ".monoatlas/missing.json", directory: null, project: "auto" } } } } });
    const record = result.execution.find(({ executor }) => executor.provider === "knip");
    assert.ok(record);
    assert.deepEqual(record.owner, { kind: "repository" });
    assert.ok(record);
    assert.equal(record.status, "failed");
    assert.equal(record.scope.coverage, "unknown");
  });

  it("distinguishes command selection from an explicitly disabled tool", async () => {
    const root = makeRoot();
    const result = await runFixtureWorkspaceTools({ root, inventory: inventory(), command: "typecheck", config: { tooling: { tools: {
      typecheck: { enabled: false, projects: [] }, eslint: { enabled: true }, knip: { enabled: false, config: null, directory: null, project: "auto" },
    } } } });
    assert.equal(result.execution.find(({ executor }) => executor.provider === "typescript")?.status, "disabled");
    assert.equal(result.execution.find(({ executor }) => executor.provider === "eslint")?.status, "not-selected");
    assert.equal(result.execution.find(({ executor }) => executor.provider === "knip")?.status, "not-selected");
  });
});
