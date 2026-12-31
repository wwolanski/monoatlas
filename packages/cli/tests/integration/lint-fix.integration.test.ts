/*
 * @scenario-id monoatlas-cli-lint-fix
 * @targets package:cli
 * @scenario keeps ordinary lint read-only and reports fresh analysis after fixing every owner kind
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: keeps ordinary lint read-only and reports fresh analysis after fixing every owner kind
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { defineMessage } from "@monoatlas/analyzer/extension";
import { afterEach, describe, expect, it } from "vitest";

import { isRecord } from "#cli/presentation/json-view.js";
import { runMonoAtlas } from "#cli/run-cli.js";

import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";

interface FixtureConfig {
  applications: Record<"client" | "admin", { rules: Record<string, unknown> }>;
  workspaces: Record<string, { manifest: string }>;
  tooling: {
    typescript: { projects?: unknown; lintProject?: unknown };
    tools: { typecheck: { projects?: unknown } };
    ignores: unknown[];
  };
}

function checkFixture(value: unknown): asserts value is FixtureConfig {
  if (!isRecord(value) || !isRecord(value.workspaces) ||
      !Object.values(value.workspaces).every(workspace => isRecord(workspace) && typeof workspace.manifest === "string")) {
    throw new Error("Missing workspace manifests");
  }
  const { applications, tooling } = value;
  if (!isRecord(applications) || !isRecord(applications.client) || !isRecord(applications.client.rules) ||
      !isRecord(applications.admin) || !isRecord(applications.admin.rules)) throw new Error("Missing application rules");
  if (!isRecord(tooling) || !isRecord(tooling.typescript) || !isRecord(tooling.tools) ||
      !isRecord(tooling.tools.typecheck) || !Array.isArray(tooling.ignores)) throw new Error("Missing lint tooling");
}

const roots: string[] = [];
const source = "export function enabled(value) { if (!!value) return true; return false; }\n";
const fixed = source.replace("!!value", "value");
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function put(root: string, file: string, content: string) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  return target;
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-cli-fix-"));
  roots.push(root);
  const config: unknown = repositoryModelConfig({
    apps: ["client", "admin"].map((id) => ({ id, workspaceId: id, root: `apps/${id}`, units: ["orders"] })),
    servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }],
    packages: [{ id: "shared", workspaceId: "shared", root: "packages/shared", name: "@example/shared", capabilities: ["node"] }],
    unmanaged: [],
  });
  checkFixture(config);
  config.tooling.typescript.projects = [];
  config.tooling.typescript.lintProject = null;
  config.tooling.tools.typecheck.projects = [];
  const files = ["apps/client/src/features/orders/domain/enabled.js", "apps/admin/src/features/orders/domain/enabled.js",
    "services/api/src/modules/orders/domain/enabled.js", "packages/shared/src/enabled.js", "enabled.js"];
  put(root, "package.json", JSON.stringify({ name: "lint-fix-fixture", private: true, type: "module", workspaces: ["apps/*", "services/*", "packages/*"] }));
  for (const [id, workspace] of Object.entries(config.workspaces)) {
    put(root, workspace.manifest, JSON.stringify({ name: `@example/${id}`, type: "module", private: true }));
  }
  for (const file of files) put(root, file, source);
  const configPath = put(root, ".monoatlas/config.yaml", JSON.stringify(config));
  return { root, config, configPath, files };
}

const lint = (root: string, ...args: string[]) => runMonoAtlas({ root, argv: ["lint", ...args], write() {} });

async function lintReport(root: string, ...args: string[]) {
  const result = await lint(root, ...args);
  if (!("freshness" in result) || !isRecord(result.freshness) || !result.diagnostics) {
    throw new Error("Expected a complete lint report");
  }
  return {
    ...result,
    freshness: result.freshness,
    diagnostics: result.diagnostics,
    scope: "scope" in result && isRecord(result.scope) ? result.scope : undefined,
    evidenceFingerprint: "evidenceFingerprint" in result ? result.evidenceFingerprint : undefined,
  };
}

function installFixer(root: string) {
  const definition = defineMessage({ kind: "rule", tags: [], templateDataSchema: undefined, parametersSchema: undefined,
    code: "CUSTOM-001", family: "QUALITY", subject: "source-code",
    summary: "Use block-scoped variable declarations.", reason: "This fixture requires block scope.", fix: "Replace var with let.",
    configuration: { architecture: { status: "unmapped", effects: [], reason: "Fixture syntax requirement." },
      inputs: [{ path: "variable declarations", role: "checker-facts", description: "Inspect variable declaration kinds." }] },
    executors: [{ provider: "monoatlas-custom", integration: "custom-eslint-rule", rule: "monoatlas-custom/block-scope" }] });
  put(root, ".monoatlas/index.js", `export default {
    registry: { custom: { blockScope: ${JSON.stringify(definition)} } },
    rules: { "block-scope": { ruleId: "CUSTOM-001", rule: {
      meta: { type: "suggestion", fixable: "code", schema: [], messages: { blockScope: "Use let." } },
      create(context) { return { VariableDeclaration(node) {
        if (node.kind === "var") context.report({ node, messageId: "blockScope",
          fix: (fixer) => fixer.replaceTextRange([node.range[0], node.range[0] + 3], "let") });
      } }; }
    } } }
  };`);
}

describe("native ESLint autofix through CLI", () => {
  it("keeps ordinary lint read-only and reports fresh analysis after fixing every owner kind", async () => {
    const { root, configPath, files } = fixture();
    const configBefore = fs.readFileSync(configPath, "utf8");
    await lint(root, "--eslint-only");
    for (const file of files) expect(fs.readFileSync(path.join(root, file), "utf8")).toBe(source);

    const result = await lintReport(root, "--fix");
    expect(result.errors).toEqual([]);
    expect(result.freshness.status).toBe("current");
    for (const file of files) expect(fs.readFileSync(path.join(root, file), "utf8"), file).toBe(fixed);
    expect(fs.readFileSync(configPath, "utf8")).toBe(configBefore);
    const after = await lintReport(root);
    expect(result.diagnostics).toEqual(after.diagnostics);
    expect(result.evidenceFingerprint).toBe(after.evidenceFingerprint);
  });

  it("preflights the whole file selection and fixes only requested paths within one owner", async () => {
    const { root, files } = fixture();
    const sibling = put(root, "apps/client/src/features/orders/domain/sibling.js", source);
    const args = ["--fix", "--eslint-only", "--owner", "application:client", "--file", files[0]];
    const invalid = await lintReport(root, ...args, "--file", files[1]);
    expect(invalid.ok).toBe(false);
    expect(fs.readFileSync(path.join(root, files[0]), "utf8")).toBe(source);

    const result = await lintReport(root, ...args);
    expect(result.errors).toEqual([]);
    expect(result.freshness.status).toBe("current");
    expect(fs.readFileSync(path.join(root, files[0]), "utf8")).toBe(fixed);
    expect(fs.readFileSync(sibling, "utf8")).toBe(source);
    for (const file of files.slice(1)) expect(fs.readFileSync(path.join(root, file), "utf8")).toBe(source);
  });

  it("uses the resolved owner scope and global repository coverage through isolated providers", async () => {
    const { root, files } = fixture();
    const result = await lintReport(root, "--fix", "--eslint-only", "--owner", "client", "--workers", "1");
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.freshness.status).toBe("current");
    expect(result.scope?.selectedWorkspaceIds).toEqual(["$root", "client"]);
    for (const file of files) {
      expect(fs.readFileSync(path.join(root, file), "utf8"), file).toBe(file.startsWith("apps/client/") || file === "enabled.js" ? fixed : source);
    }
  });

  it("preserves disabled rules, exceptions and ignored files, and reports remaining errors", async () => {
    const { root, config, configPath, files } = fixture();
    installFixer(root);
    const varSource = "export var value = 1;\n";
    const active = put(root, "apps/client/src/features/orders/domain/active.js", varSource);
    const exceptedPath = "apps/client/src/features/orders/domain/excepted.js";
    const excepted = put(root, exceptedPath, varSource);
    const disabled = put(root, "apps/admin/src/features/orders/domain/disabled.js", varSource);
    config.applications.client.rules["CUSTOM-001"] = { enabled: true, severity: "error", exceptions: [exceptedPath], options: {} };
    config.applications.admin.rules["CUSTOM-001"] = false;
    config.tooling.ignores.push("**/ignored.js");
    const ignored = put(root, "apps/client/src/features/orders/domain/ignored.js", source);
    const broken = put(root, "apps/client/src/features/orders/domain/broken.js", "export const value = missing;\n");
    fs.writeFileSync(configPath, JSON.stringify(config));
    const result = await lintReport(root, "--fix", "--eslint-only");
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.some(item => isRecord(item) && isRecord(item.location) &&
      typeof item.location.file === "string" && item.location.file.endsWith("broken.js"))).toBe(true);
    expect(fs.readFileSync(broken, "utf8")).toBe("export const value = missing;\n");
    expect(fs.readFileSync(ignored, "utf8")).toBe(source);
    expect(fs.readFileSync(active, "utf8")).toBe(varSource.replace("var", "let"));
    expect(fs.readFileSync(excepted, "utf8")).toBe(varSource);
    expect(fs.readFileSync(disabled, "utf8")).toBe(varSource);
    expect(fs.readFileSync(path.join(root, files[0]), "utf8")).toBe(fixed);
  });

  it("rejects incompatible flags, unknown scopes and unsupported options before writes", async () => {
    const { root, files } = fixture();
    for (const args of [["--fix", "--checks-only"], ["--fix", "--cache"], ["--fix", "--owner", "unknown"]]) {
      const result = await lint(root, ...args);
      expect(result.ok).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    }
    await expect(runMonoAtlas({ root, argv: ["check", "--fix"], write() {} })).rejects.toThrow(/Unknown matlas check option/);
    for (const file of files) expect(fs.readFileSync(path.join(root, file), "utf8")).toBe(source);
  });
});
