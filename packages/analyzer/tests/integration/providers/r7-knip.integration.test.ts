/*
 * @scenario-id monoatlas-analyzer-providers-r7-knip
 * @targets package:analyzer
 * @scenario separates comprehensive, production and strict runs while retaining root/workspace findings
 * @flow Create bounded repository fixtures → run the provider adapter → inspect facts, results, and evidence.
 * @expect The analyzer reports the verified result: separates comprehensive, production and strict runs while retaining root/workspace findings
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { normalizeKnipReport, runKnip } from "#src/features/analysis/composition/operations/knip.js";
import { KNIP_UNMAPPED_ISSUE_TYPES } from "#src/features/analysis/domain/provider-rules.js";
import { KNIP_NO_TSCONFIG, resolveKnipRuntime } from "#src/features/analysis/infrastructure/knip/knip.js";
import { runWorkspaceKnip } from "#src/features/analysis/infrastructure/knip/workspace-knip.js";
import { collectFastifyKnipEntries } from "#src/features/repository/composition/operations/observations.js";

const roots: string[] = [];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readConfig(file: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!isRecord(parsed)) throw new Error(`Invalid fixture config: ${file}`);
  return parsed;
}

function readIssues(stdout: string): unknown[] {
  const parsed: unknown = JSON.parse(stdout);
  if (!isRecord(parsed) || !Array.isArray(parsed.issues)) throw new Error("Knip returned an invalid fixture report.");
  return parsed.issues;
}

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-r7-knip-"));
  roots.push(root);
  return root;
}

function write(root: string, file: string, contents: string) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return target;
}

function writeJson(root: string, file: string, value: unknown) {
  return write(root, file, `${JSON.stringify(value, null, 2)}\n`);
}

function fixture(root: string, { knipConfig = ".monoatlas/knip.json" } = {}) {
  writeJson(root, "package.json", {
    name: "r7-fixture",
    version: "1.0.0",
    private: true,
    type: "module",
    workspaces: ["apps/*", "packages/*"],
    scripts: { check: "node tools/check.mjs" },
    dependencies: { "unused-root-runtime": "1.0.0" },
  });
  writeJson(root, "apps/client/package.json", {
    name: "@r7/client",
    version: "1.0.0",
    private: true,
    type: "module",
    dependencies: { "@r7/shared": "1.0.0", "unused-client-runtime": "1.0.0" },
    devDependencies: { "test-helper": "1.0.0" },
  });
  writeJson(root, "packages/shared/package.json", {
    name: "@r7/shared",
    version: "1.0.0",
    type: "module",
    main: "./dist/index.js",
    exports: { ".": "./dist/index.js" },
  });
  writeJson(root, "packages/shared/tsconfig.json", {
    compilerOptions: { rootDir: "src", outDir: "dist" },
    include: ["src/**/*.js"],
  });
  writeJson(root, "node_modules/test-helper/package.json", {
    name: "test-helper",
    version: "1.0.0",
    type: "module",
    exports: "./index.js",
  });
  write(root, "node_modules/test-helper/index.js", "export const test = true;\n");
  write(root, "tools/check.mjs", "export const check = true;\n");
  write(root, "tools/unused.mjs", "export const unused = true;\n");
  write(root, "apps/client/src/index.js", 'import { shared } from "@r7/shared";\nexport const start = shared;\n');
  write(root, "apps/client/src/unused.js", "export const unused = true;\n");
  write(root, "apps/client/src/plugins/autoloaded.js", "export const plugin = true;\n");
  write(root, "apps/client/tests/run.js", 'import "test-helper";\nimport "./used.js";\n');
  write(root, "apps/client/tests/used.js", "export const used = true;\n");
  write(root, "apps/client/tests/unused.js", "export const unused = true;\n");
  write(root, "packages/shared/src/index.js", "export const shared = true;\n");
  write(root, "packages/shared/src/unused.js", "export const unused = true;\n");
  write(root, "packages/shared/dist/index.js", "export const shared = true;\n");
  write(root, "packages/shared/dist/generated.js", "export const generated = true;\n");
  writeJson(root, knipConfig, {
    workspaces: {
      ".": { project: ["tools/**/*.mjs"] },
      "apps/*": {
        entry: ["src/index.js!", "src/plugins/*.js", "tests/run.js"],
        project: ["src/**/*.js!", "tests/**/*.js"],
      },
      "packages/*": {
        entry: ["dist/index.js!"],
        project: ["src/**/*.js!"],
      },
    },
  });
}

function inventory() {
  return {
    nodes: [
      { id: "$root", root: ".", owner: { kind: "repository" }, managed: true },
      { id: "client", root: "apps/client", owner: { kind: "application", applicationId: "client" }, managed: true },
      { id: "shared", root: "packages/shared", owner: { kind: "package", packageId: "shared" }, managed: true },
    ],
  };
}

function run(root: string, { analysis, config = ".monoatlas/knip.json", treatConfigHintsAsErrors = false }: { analysis?: unknown; config?: string; treatConfigHintsAsErrors?: boolean } = {}) {
  const tooling = {
    tools: {
      knip: {
        enabled: true,
        config,
        project: "auto",
        treatConfigHintsAsErrors,
        ...(analysis === undefined ? {} : { analysis }),
      },
    },
    rules: {},
    ignores: [],
  };
  return runWorkspaceKnip(root, tooling, inventory(), 30_000);
}

function issuesByRule(result: ReturnType<typeof run>) {
  return Object.groupBy(result.diagnostics, ({ ruleId }) => ruleId);
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("R7 Knip matrix", () => {
  it("filters ignored file findings while preserving tracked files and dependency findings", () => {
    const root = makeRoot();
    fixture(root);
    write(root, ".gitignore", "*.generated.js\n");
    write(root, "tracked.generated.js", "export const tracked = 1;\n");
    write(root, "untracked.generated.js", "export const untracked = 1;\n");
    expect(spawnSync("git", ["init", "-q"], { cwd: root }).status).toBe(0);
    expect(spawnSync("git", ["add", "-f", "tracked.generated.js"], { cwd: root }).status).toBe(0);
    const report = { issues: [
      { file: "tracked.generated.js", files: [{ name: "tracked.generated.js" }] },
      { file: "untracked.generated.js", files: [{ name: "untracked.generated.js" }], dependencies: [{ name: "dependency" }] },
    ] };
    const invoke = (_executable: string, args: string[]) => {
      expect(args).toContain("--no-gitignore");
      return { status: 0, stdout: JSON.stringify(report), stderr: "" };
    };
    const result = runWorkspaceKnip(root, { respectGitignore: true, tools: { knip: { enabled: true } } }, inventory(), 30_000, invoke);
    expect(result.errors).toEqual([]);
    expect(result.diagnostics.map(({ location, provider }) => [location?.file, provider.rule])).toEqual([
      ["tracked.generated.js", "files"], ["untracked.generated.js", "dependencies"],
    ]);
    expect(result.records[0].scope.coverage).toBe("unknown");
    let legacyArgs: string[] = [];
    runWorkspaceKnip(root, { respectGitignore: false, tools: { knip: { enabled: true } } }, inventory(), 30_000, (_exe, args) => {
      legacyArgs = args;
      return { status: 0, stdout: JSON.stringify(report), stderr: "" };
    });
    expect(legacyArgs).not.toContain("--no-gitignore");
  });
  it("separates comprehensive, production and strict runs while retaining root/workspace findings", () => {
    const root = makeRoot();
    fixture(root);

    const comprehensive = run(root);
    expect(comprehensive.errors).toEqual([]);
    expect(comprehensive.records[0]).toMatchObject({ status: "completed", scope: { coverage: "unknown" } });
    expect(comprehensive.records[0].scope.description).toMatch(/Knip \d+\.\d+\.\d+ completed in comprehensive mode/);
    const comprehensiveIssues = issuesByRule(comprehensive);
    expect(comprehensiveIssues["DEAD-001"]?.map(({ location }) => location?.file)).toEqual(expect.arrayContaining([
      "tools/unused.mjs",
      "apps/client/src/unused.js",
      "apps/client/tests/unused.js",
      "packages/shared/src/unused.js",
    ]));
    expect(comprehensiveIssues["DEAD-001"]?.map(({ location }) => location?.file)).not.toContain("apps/client/src/plugins/autoloaded.js");
    expect(comprehensiveIssues["DEPS-001"]).toContainEqual(expect.objectContaining({
      location: expect.objectContaining({ file: "package.json" }),
    }));
    expect(comprehensive.reportedOwners).toEqual(["$root", "client", "shared"]);

    const production = run(root, { analysis: { production: true, strict: false } });
    expect(production.errors).toEqual([]);
    expect(production.records[0].scope.description).toMatch(/production mode/);
    expect(production.diagnostics.map(({ location }) => location?.file)).not.toContain("apps/client/tests/unused.js");
    expect(production.diagnostics.map(({ location }) => location?.file)).not.toContain("tools/unused.mjs");
    expect(production.diagnostics.some(({ ruleId }) => ruleId === "DEPS-001")).toBe(true);

    const strict = run(root, { analysis: { production: true, strict: true } });
    expect(strict.errors).toEqual([]);
    expect(strict.records[0].scope.description).toMatch(/strict mode/);
    expect(strict.diagnostics.map(({ ruleId }) => ruleId)).not.toContain("DEPS-003");
    expect(strict.diagnostics.map(({ location }) => location?.file)).not.toContain("apps/client/tests/unused.js");
  });

  it("maps dist exports to source, ignores generated output, and distinguishes unresolved imports from unused files", () => {
    const root = makeRoot();
    fixture(root);
    write(root, "apps/client/src/index.js", 'import { shared } from "@r7/shared";\nimport "./missing.js";\nexport const start = shared;\n');

    const result = run(root);
    expect(result.errors).toEqual([]);
    const byRule = issuesByRule(result);
    expect(byRule["DEAD-001"]?.map(({ location }) => location?.file)).toContain("packages/shared/src/unused.js");
    expect(result.diagnostics.some(({ location }) => location?.file === "packages/shared/dist/generated.js")).toBe(false);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      ruleId: "DEPS-004",
      location: { file: "apps/client/src/index.js", line: 2, column: 8 },
      evidence: expect.objectContaining({ issueType: "unresolved" }),
    }));
    expect(result.diagnostics).toContainEqual(expect.objectContaining({
      ruleId: "DEAD-001",
      location: { file: "apps/client/src/unused.js" },
      evidence: expect.objectContaining({ issueType: "files" }),
    }));
  });

  it("loads both static JSON and explicit executable Knip configuration", () => {
    const root = makeRoot();
    fixture(root);
    const staticConfig = readConfig(path.join(root, ".monoatlas/knip.json"));
    write(root, ".monoatlas/knip.config.mjs", `export default ${JSON.stringify(staticConfig)};\n`);

    const result = run(root, { config: ".monoatlas/knip.config.mjs" });
    expect(result.errors).toEqual([]);
    expect(result.records[0].status).toBe("completed");
    expect(result.diagnostics.some(({ location }) => location?.file === "apps/client/src/unused.js")).toBe(true);

    const replacedEntries = structuredClone(staticConfig);
    const workspaces = replacedEntries.workspaces;
    if (!isRecord(workspaces) || !isRecord(workspaces["apps/*"])) throw new Error("Fixture Knip workspaces are invalid.");
    workspaces["apps/*"].entry = ["src/index.js!", "tests/run.js"];
    writeJson(root, ".monoatlas/knip-entry-override.json", replacedEntries);
    const override = run(root, { config: ".monoatlas/knip-entry-override.json" });
    expect(override.diagnostics).toContainEqual(expect.objectContaining({
      ruleId: "DEAD-001",
      location: expect.objectContaining({ file: "apps/client/src/plugins/autoloaded.js" }),
    }));
  });
  it("projects a single safe Drizzle config declared by a workspace script without changing authored Knip settings", () => {
    const root = makeRoot();
    fixture(root);
    writeJson(root, "apps/client/package.json", {
      name: "@r7/client",
      private: true,
      scripts: { "db:generate": "drizzle-kit generate --config drizzle.config.mjs" },
    });
    write(root, "apps/client/drizzle.config.mjs", "export default { schema: ['./src/schema.ts'] };\n");
    const original = fs.readFileSync(path.join(root, ".monoatlas/knip.json"), "utf8");
    let projectedPath: string | undefined;
    const result = runWorkspaceKnip(root, { respectGitignore: false, tools: { knip: { enabled: true } } }, inventory(), 30_000, (_exe, args) => {
      projectedPath = args[args.indexOf("--config") + 1];
      expect(projectedPath).not.toBe(path.join(root, ".monoatlas/knip.json"));
      const projected = readConfig(projectedPath);
      expect(isRecord(projected.workspaces) ? projected.workspaces["apps/client"] : undefined).toMatchObject({
        drizzle: { config: "drizzle.config.mjs" }, entry: ["src/index.js!", "src/plugins/*.js", "tests/run.js"],
      });
      expect(isRecord(projected.workspaces) ? projected.workspaces["apps/*"] : undefined).toMatchObject({ entry: ["src/index.js!", "src/plugins/*.js", "tests/run.js"] });
      return { status: 0, stdout: JSON.stringify({ issues: [] }), stderr: "" };
    });
    expect(result.errors).toEqual([]);
    expect(fs.readFileSync(path.join(root, ".monoatlas/knip.json"), "utf8")).toBe(original);
    expect(projectedPath && fs.existsSync(projectedPath)).toBe(false);
    const observed = run(root);
    expect(observed.errors).toEqual([]);
    expect(observed.diagnostics.some(({ location }) => location?.file === "apps/client/src/plugins/autoloaded.js")).toBe(false);
    expect(observed.diagnostics.some(({ location }) => location?.file === "apps/client/src/unused.js")).toBe(true);
  });
  it("skips missing, escaping, and ambiguous Drizzle script configs", () => {
    const root = makeRoot();
    fixture(root);
    writeJson(root, "apps/client/package.json", {
      name: "@r7/client",
      private: true,
      scripts: {
        "db:missing": "drizzle-kit generate --config absent.config.mjs",
        "db:escape": "drizzle-kit migrate --config ../outside.config.mjs",
        "db:first": "drizzle-kit generate --config first.config.mjs",
        "db:second": "drizzle-kit migrate --config second.config.mjs",
      },
    });
    write(root, "apps/client/first.config.mjs", "export default {};\n");
    write(root, "apps/client/second.config.mjs", "export default {};\n");
    let forwardedConfig: string | undefined;
    const result = runWorkspaceKnip(root, { respectGitignore: false, tools: { knip: { enabled: true } } }, inventory(), 30_000, (_exe, args) => {
      forwardedConfig = args[args.indexOf("--config") + 1];
      expect(readConfig(forwardedConfig)).not.toHaveProperty(["workspaces", "apps/client", "drizzle"]);
      return { status: 0, stdout: JSON.stringify({ issues: [] }), stderr: "" };
    });
    expect(result.errors).toEqual([]);
    expect(forwardedConfig).toBe(path.join(root, ".monoatlas/knip.json"));
  });
  it("keeps explicit workspace Drizzle settings", () => {
    const root = makeRoot();
    fixture(root);
    const config = readConfig(path.join(root, ".monoatlas/knip.json"));
    if (!isRecord(config.workspaces)) throw new Error("Fixture Knip workspaces are invalid.");
    config.workspaces["apps/client"] = { drizzle: { config: "authored.config.mjs" } };
    writeJson(root, ".monoatlas/knip.json", config);
    writeJson(root, "apps/client/package.json", {
      name: "@r7/client",
      private: true,
      scripts: { "db:generate": "drizzle-kit generate --config inferred.config.mjs" },
    });
    write(root, "apps/client/inferred.config.mjs", "export default {};\n");
    let forwardedConfig: string | undefined;
    const result = runWorkspaceKnip(root, { respectGitignore: false, tools: { knip: { enabled: true } } }, inventory(), 30_000, (_exe, args) => {
      forwardedConfig = args[args.indexOf("--config") + 1];
      expect(forwardedConfig).toBe(path.join(root, ".monoatlas/knip.json"));
      const authoredConfig = readConfig(forwardedConfig);
      expect(isRecord(authoredConfig.workspaces) ? authoredConfig.workspaces["apps/client"] : undefined).toEqual({ drizzle: { config: "authored.config.mjs" } });
      return { status: 0, stdout: JSON.stringify({ issues: [] }), stderr: "" };
    });
    expect(result.errors).toEqual([]);
  });

  it("fails the repository check when Knip reports stale configuration hints", () => {
    const root = makeRoot();
    fixture(root);
    const config = readConfig(path.join(root, ".monoatlas/knip.json"));
    config.ignoreDependencies = ["unused-no-such-package"];
    writeJson(root, ".monoatlas/knip.json", config);

    const result = run(root, { treatConfigHintsAsErrors: true });

    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ stage: "knip" });
    expect(result.errors[0].message).toContain("Configuration hints");
    expect(result.records[0]).toMatchObject({
      status: "failed",
      error: { kind: "configuration" },
    });
  });

  it("keeps enabled unmapped Knip provider categories distinct from MonoAtlas rules", () => {
    const report = {
      issues: [{ file: "apps/client/package.json",
        optionalPeerDependencies: [{ name: "optional-runtime" }],
        binaries: [{ name: "monoatlas-tool" }],
        nsExports: [{ name: "legacyNamespace" }],
        nsTypes: [{ name: "LegacyTypes" }],
        namespaceMembers: [{ name: "Namespace.member" }],
        catalog: [{ name: "catalog-unused" }],
        catalogReferences: [{ name: "catalog-reference" }],
        unlisted: [{ name: "native-unlisted" }],
        cycles: [[{ name: "native-cycle" }]],
      }],
    };

    const defaultResult = normalizeKnipReport(report);
    expect(defaultResult.diagnostics.map(({ ruleId }) => ruleId)).toEqual(["DEPS-003", "DEPS-005"]);

    const strictResult = normalizeKnipReport(report, { includeUnmappedIssues: true });
    expect(strictResult.diagnostics.filter(({ ruleId }) => ruleId.startsWith("knip/")).map(({ ruleId }) => ruleId))
      .toEqual(KNIP_UNMAPPED_ISSUE_TYPES.map((issueType) => `knip/${issueType}`));
    expect(strictResult.diagnostics.filter(({ ruleId }) => ruleId.startsWith("knip/")).every(({ severity }) => severity === "error"))
      .toBe(true);
    expect(strictResult.diagnostics.map(({ ruleId }) => ruleId)).toContain("DEPS-003");
    expect(strictResult.diagnostics.map(({ ruleId }) => ruleId)).toContain("DEPS-005");
  });

  it("replaces Vitest plugin default entries when an entry override is declared", () => {
    const root = makeRoot();
    writeJson(root, "package.json", {
      name: "r7-vitest-plugin-fixture",
      version: "1.0.0",
      private: true,
      type: "module",
      devDependencies: { vitest: "1.0.0" },
    });
    write(root, "tests/default.test.ts", "export const defaultTest = true;\n");
    write(root, "custom/run-tests.js", "export const customTest = true;\n");

    const analyze = (entry?: string[]) => {
      writeJson(root, ".monoatlas/knip.json", {
        project: ["**/*.js", "**/*.ts"],
        ...(entry === undefined ? {} : { vitest: { entry } }),
      });
      return runKnip({ root, config: ".monoatlas/knip.json", project: "auto" });
    };
    const unusedFiles = (result: ReturnType<typeof runKnip>) => result.diagnostics
      .filter(({ ruleId }) => ruleId === "DEAD-001")
      .map(({ location }) => location?.file);

    const pluginDefaults = unusedFiles(analyze());
    expect(pluginDefaults).not.toContain("tests/default.test.ts");
    expect(pluginDefaults).toContain("custom/run-tests.js");

    const replacedDefaults = unusedFiles(analyze(["custom/**/*.js"]));
    expect(replacedDefaults).toContain("tests/default.test.ts");
    expect(replacedDefaults).not.toContain("custom/run-tests.js");

    const restoredUnion = unusedFiles(analyze(["**/*.{test,test-d,spec,spec-d}.ts", "custom/**/*.js"]));
    expect(restoredUnion).not.toContain("tests/default.test.ts");
    expect(restoredUnion).not.toContain("custom/run-tests.js");
  });

  it("passes JSONC comments and trailing commas through Knip's own config loader", () => {
    const root = makeRoot();
    fixture(root, { knipConfig: ".monoatlas/knip.jsonc" });
    const serialized = fs.readFileSync(path.join(root, ".monoatlas/knip.jsonc"), "utf8").trimEnd();
    write(root, ".monoatlas/knip.jsonc", `// Knip supports JSONC comments.\n${serialized.replace(/\n}$/, ",\n}")}`);

    const result = run(root, { config: ".monoatlas/knip.jsonc" });
    expect(result.errors).toEqual([]);
    expect(result.records[0].status).toBe("completed");
    expect(result.diagnostics.some(({ location }) => location?.file === "apps/client/src/unused.js")).toBe(true);
  });

  it("passes explicit null tsconfig as the no-tsconfig sentinel while omitted internal config stays auto-discovered", () => {
    const root = makeRoot();
    fixture(root);
    const captureArgs = (project?: string | null) => {
      let captured: string[] = [];
      const knipOptions: { enabled: boolean; config: string; project?: string | null } = { enabled: true, config: ".monoatlas/knip.json" };
      if (project !== undefined) knipOptions.project = project;
      const result = runWorkspaceKnip(root, {
        tools: { knip: knipOptions },
        rules: {},
        ignores: [],
      }, inventory(), 30_000, (_executable, args) => {
        captured = args;
        return { status: 0, stdout: '{"issues": []}', stderr: "" };
      });
      expect(result.errors).toEqual([]);
      return captured;
    };

    const disabledTsconfigArgs = captureArgs(null);
    expect(disabledTsconfigArgs).toContain("--tsConfig");
    expect(disabledTsconfigArgs).toContain(KNIP_NO_TSCONFIG);
    expect(disabledTsconfigArgs.indexOf(KNIP_NO_TSCONFIG)).toBe(disabledTsconfigArgs.indexOf("--tsConfig") + 1);

    const omittedConfigArgs = captureArgs(undefined);
    expect(omittedConfigArgs).not.toContain("--tsConfig");
  });

  it("recognizes explicit static entries for autoload and leaves executable entry discovery unknown", () => {
    const root = makeRoot();
    fixture(root);
    writeJson(root, ".monoatlas/knip-fastify-static.json", {
      workspaces: { "apps/client": { entry: ["src/index.js", "src/plugins/*.js"] } },
    });
    const application = {
      root: "apps/client",
      paths: { source: "apps/client/src" },
      architecture: { fastify: { registration: "autoload" } },
    };
    const tooling = { tools: { knip: { enabled: true, config: ".monoatlas/knip-fastify-static.json" } } };
    const staticEntries = collectFastifyKnipEntries({ root, tooling, application });
    expect(staticEntries).toEqual({ entries: ["src/index.js", "src/plugins/*.js"], unknown: [], errors: [] });

    const executableEntries = collectFastifyKnipEntries({
      root,
      tooling: { tools: { knip: { enabled: true, config: ".monoatlas/knip.config.mjs" } } },
      application,
    });
    expect(executableEntries.entries).toBeUndefined();
    expect(executableEntries.unknown[0]).toMatchObject({ path: "apps/client/src", ruleIds: ["TOOLING-010"] });
  });

  it("reports missing, malformed and executable configuration failures as failed runs", () => {
    const root = makeRoot();
    fixture(root);

    const missing = run(root, { config: ".monoatlas/missing-knip.json" });
    expect(missing.diagnostics).toEqual([]);
    expect(missing.errors[0].stage).toBe("knip");
    expect(missing.records[0]).toMatchObject({ status: "failed", error: { kind: "configuration" } });

    write(root, ".monoatlas/broken-knip.json", "{ invalid json\n");
    const malformed = run(root, { config: ".monoatlas/broken-knip.json" });
    expect(malformed.diagnostics).toEqual([]);
    expect(malformed.errors[0].stage).toBe("knip");
    expect(malformed.records[0]).toMatchObject({ status: "failed", error: { kind: "configuration" } });

    write(root, ".monoatlas/throwing-knip.config.mjs", "throw new Error('fixture config failure');\n");
    const executable = run(root, { config: ".monoatlas/throwing-knip.config.mjs" });
    expect(executable.diagnostics).toEqual([]);
    expect(executable.errors[0].stage).toBe("knip");
    expect(executable.records[0].status).toBe("failed");
    expect(executable.errors[0].message).toMatch(/fixture config failure/);
  });

  it("rejects contradictory analysis modes before invoking Knip", () => {
    const root = makeRoot();
    fixture(root);
    const result = run(root, { analysis: { production: false, strict: true } });

    expect(result.diagnostics).toEqual([]);
    expect(result.errors[0].message).toContain("strict requires production to be true");
    expect(result.records[0]).toMatchObject({ status: "failed", error: { kind: "configuration" } });
  });

  it("passes production and strict modes through the legacy provider without forwarding unlisted issues", () => {
    const root = makeRoot();
    writeJson(root, ".monoatlas/knip.json", {});
    const capture = (analysis: { production: boolean; strict: boolean }) => {
      let args: readonly string[] = [];
      runKnip({ root, config: ".monoatlas/knip.json", project: "auto", analysis,
        execute: (_executable, commandArgs) => { args = commandArgs; return { status: 0, stdout: '{"issues": []}', stderr: "" }; } });
      return args;
    };
    const comprehensiveArgs = capture({ production: false, strict: false });
    expect(comprehensiveArgs).not.toContain("--production");
    expect(comprehensiveArgs).not.toContain("--strict");
    const productionArgs = capture({ production: true, strict: false });
    expect(productionArgs).toContain("--production");
    expect(productionArgs).not.toContain("--strict");
    const strictArgs = capture({ production: true, strict: true });
    expect(strictArgs).toContain("--strict");
    expect(strictArgs).not.toContain("--production");
    expect(strictArgs).not.toContain("unlisted");
  });

  it("proves strict workspace isolation in raw Knip while keeping DEPS-003 owned by the native graph", () => {
    const root = makeRoot();
    writeJson(root, "package.json", {
      name: "strict-root",
      private: true,
      type: "module",
      workspaces: ["apps/*"],
      dependencies: { "root-only-tool": "1.0.0" },
    });
    writeJson(root, "apps/client/package.json", { name: "@strict/client", private: true, type: "module" });
    writeJson(root, "node_modules/root-only-tool/package.json", { name: "root-only-tool", version: "1.0.0", type: "module", exports: "./index.js" });
    write(root, "node_modules/root-only-tool/index.js", "export const value = true;\n");
    write(root, "apps/client/src/index.js", 'import "root-only-tool";\nexport const value = true;\n');
    writeJson(root, ".monoatlas/knip.json", {
      workspaces: {
        ".": { entry: ["tools/check.mjs"], project: ["tools/**/*.mjs"] },
        "apps/*": { entry: ["src/index.js!"], project: ["src/**/*.js!"] },
      },
    });
    write(root, "tools/check.mjs", "export const check = true;\n");

    const { bin } = resolveKnipRuntime();
    const runRaw = (strict: boolean) => spawnSync(process.execPath, [bin, "--reporter", "json", "--no-progress", "--include", "unlisted",
      "--config", path.join(root, ".monoatlas/knip.json"), ...(strict ? ["--strict"] : [])], {
      cwd: root, encoding: "utf8", timeout: 30_000,
    });
    const comprehensive = runRaw(false);
    expect(comprehensive.status).toBe(0);
    expect(readIssues(comprehensive.stdout)).toEqual([]);
    const strict = runRaw(true);
    expect(strict.status).toBe(1);
    expect(readIssues(strict.stdout)).toContainEqual(expect.objectContaining({
      file: "apps/client/src/index.js",
      unlisted: [expect.objectContaining({ name: "root-only-tool" })],
    }));

    const publicResult = run(root, { analysis: { production: true, strict: true } });
    expect(publicResult.errors).toEqual([]);
    expect(publicResult.diagnostics.map(({ ruleId }) => ruleId)).not.toContain("DEPS-003");
  });
});
