/*
 * @scenario-id monoatlas-analyzer-analysis-analyze-repository
 * @targets package:analyzer
 * @scenario returns a structured failure when repository configuration is missing
 * @flow Read a configured repository → run analyzer stages → inspect diagnostics and execution evidence.
 * @expect The analyzer reports the verified result: returns a structured failure when repository configuration is missing
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

import { analyzeRepository, type AnalysisReport, type AnalysisOptions } from "@monoatlas/analyzer";
import { explainAnalysisRun, parseRunTrace, filterRunEvents, type AnalysisRunRecord, type RunEvent, type RunFinal } from "@monoatlas/analyzer/run-events";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { linkConsumerTypeScript } from "../../../../../scripts/acceptance/fixtures/typescript.mjs";
import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";

interface ExecutionRecord {
  ruleId: string;
  status: string;
  executor: {rule: string};
  owner?: {kind: string};
}

function executionRecords(report: AnalysisReport) {
  return report.execution.records as ExecutionRecord[];
}

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-analysis-"));
  roots.push(root);
  fs.writeFileSync(path.join(root, ".gitignore"), "!**/application/ports/out/\n!**/infrastructure/adapters/out/\n");
  return root;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function writeConfig(root: string, contents: string) {
  const directory = path.join(root, ".monoatlas");
  fs.mkdirSync(directory, { recursive: true });
  const parsed: unknown = parse(contents);
  if (!isRecord(parsed)) throw new TypeError("Expected a repository configuration mapping.");
  const input = parsed;
  fs.writeFileSync(path.join(directory, "config.yaml"), JSON.stringify(explicitFixtureConfig({
    ...input, root: input.applicationRoot === undefined,
  })));
  const manifestPath = path.join(root, "package.json");
  const parsedManifest: unknown = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : {
    name: "analysis-fixture", private: true, type: "module",
  };
  if (!isRecord(parsedManifest)) throw new TypeError("Expected a package manifest object.");
  const manifest = parsedManifest;
  const workspaces = Array.isArray(manifest.workspaces)
    ? manifest.workspaces.filter((workspace): workspace is string => typeof workspace === "string")
    : [];
  manifest.workspaces = [...new Set([...workspaces, "."] )];
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

function createArchitectureFolders(root: string) {
  for (const directory of ["src/app", "src/features/orders", "src/shared/ui/styles", "src/shared/ui/components"]) {
    fs.mkdirSync(path.join(root, directory), { recursive: true });
  }
  fs.writeFileSync(path.join(root, "src/app/main.ts"), 'import "../features/orders/index.js";\nimport "../shared/ui/styles/globals.css";\n');
  fs.writeFileSync(path.join(root, "src/features/orders/index.ts"), "export {};\n");
  fs.writeFileSync(path.join(root, "src/shared/ui/styles/globals.css"), "/* Global styles. */\n");
  fs.writeFileSync(path.join(root, "src/shared/ui/components/.keep"), "");
}

function snapshot(root: string) {
  const entries: ([string, "directory"] | [string, "file", string])[] = [];
  const visit = (directory: string) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const absolute = path.join(directory, entry.name);
      const relative = path.relative(root, absolute).split(path.sep).join("/");
      if (entry.isDirectory()) {
        entries.push([relative, "directory"]);
        visit(absolute);
      } else if (entry.isFile()) {
        entries.push([relative, "file", fs.readFileSync(absolute, "utf8")]);
      }
    }
  };
  visit(root);
  return entries;
}

describe("public analyzeRepository API", () => {
  it("returns a structured failure when repository configuration is missing", async () => {
    const root = createRoot();
    linkConsumerTypeScript(root);
    const before = snapshot(root);

    const result = await analyzeRepository({ root, command: "typecheck" });

    expect(result).toMatchObject({
      ok: false, root, command: "typecheck", diagnostics: [],
      errors: [expect.objectContaining({ stage: "configuration", field: ".monoatlas/config.yaml", message: expect.stringContaining("configuration is missing") })],
    });
    expect(snapshot(root)).toEqual(before);
  });

  it("observes cancellation before loading even when the checkout has no config", async () => {
    const root = createRoot();
    const events: RunEvent[] = [];
    const finals: RunFinal[] = [];
    const controller = new AbortController();
    controller.abort();
    const result = await analyzeRepository({ root, signal: controller.signal,
      onRunEvent: (event) => events.push(event), onRunFinal: (final) => finals.push(final) });
    expect(result.errors[0].code).toBe("PROVIDER_CANCELLED");
    expect(events.map(({ type }) => type)).toEqual(["RUN_OPENED", "CANCEL_REQUESTED", "CANCEL_ACCEPTED", "RUN_TERMINATED"]);
    expect(finals).toMatchObject([{ outcome: "cancelled", seq: 4, status: "error" }]);
  });

  it("allows an observer to cancel a frozen plan without starting its providers", async () => {
    const root = createRoot();
    writeConfig(root, JSON.stringify({ applications: {}, typescript: { projects: [], lintProject: null },
      tools: { eslint: { enabled: false }, typecheck: { enabled: false, projects: [] }, knip: { enabled: false } } }));
    const events: RunEvent["type"][] = [];
    const controller = new AbortController();
    const result = await analyzeRepository({ root, command: "repo", signal: controller.signal, onRunEvent(event) {
      events.push(event.type);
      if (event.type === "PLAN_READY") controller.abort();
    } });
    expect(events).toContain("PLAN_READY");
    expect(events).toContain("CANCEL_ACCEPTED");
    expect(events).not.toContain("ATTEMPT_STARTED");
    expect(events.at(-1)).toBe("RUN_TERMINATED");
    expect(result.errors[0].code).toBe("PROVIDER_CANCELLED");
  });

  it("accepts an explicit command without depending on CLI argv", async () => {
    const root = createRoot();
    const originalArgv = process.argv;
    process.argv = [process.execPath, "matlas", "check"];
    try {
      await expect(analyzeRepository({ root, command: "unknown" as AnalysisOptions["command"] })).rejects.toThrow(
        "Unknown analysis command: unknown",
      );
    } finally {
      process.argv = originalArgv;
    }
  });

  it("retains reviewed dynamic loads as unknown coverage while unreviewed loads fail the check", async () => {
    const root = createRoot();
    linkConsumerTypeScript(root);
    const config = explicitFixtureConfig({
      applications: {},
      typescript: { projects: [], lintProject: null },
      tools: { eslint: { enabled: false }, typecheck: { enabled: false, projects: [] }, knip: { enabled: false } },
    });
    const reviewed = { path: "loader.js", line: 1, column: 36, code: "import(specifier)", reason: "The loader receives a runtime extension URL." };
    config.tooling.reviewedDynamicLoads = [reviewed];
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), JSON.stringify(config));
    const loader = path.join(root, reviewed.path);
    fs.writeFileSync(loader, "export const load = (specifier) => import(specifier);\n");

    const accepted = await analyzeRepository({ root, command: "check" });
    expect(accepted).toMatchObject({ ok: true, status: "partial", errors: [], diagnostics: [],
      unknown: [expect.objectContaining({ path: reviewed.path, status: "unknown", dynamicLoadReview: { reason: reviewed.reason } })] });
    expect(accepted.graph).toHaveProperty("unknown", [expect.objectContaining({
      path: reviewed.path, status: "unknown", dynamicLoadReview: { reason: reviewed.reason },
    })]);

    fs.appendFileSync(loader, "const secondLoad = import(specifier);\n");
    const rejected = await analyzeRepository({ root, command: "check" });
    expect(rejected).toMatchObject({ ok: false, status: "unknown", errors: [], diagnostics: [], unknown: [
      expect.objectContaining({ path: reviewed.path, status: "unknown", dynamicLoadReview: { reason: reviewed.reason } }),
      expect.objectContaining({ code: "import(specifier)", line: 2 }),
    ] });
    expect(rejected.unknown[1]).not.toHaveProperty("dynamicLoadReview");
  });

  it("returns structured configuration errors for invalid configuration", async () => {
    const root = createRoot();
    writeConfig(root, "tools:\n  output:\n    format: yaml\n");

    const result = await analyzeRepository({ root, command: "repo" });

    expect(result).toMatchObject({
      ok: false,
      command: "repo",
      errors: [
        {
          stage: "configuration",
          field: "tooling.tools.output.format",
          message: expect.stringContaining("Choose text or json"),
        },
      ],
      diagnostics: [],
    });
  });

  it("returns structured workspace errors when the declared application manifest is missing", async () => {
    const root = createRoot();
    writeConfig(root, JSON.stringify({ applicationRoot: "missing-source", tools: {
      eslint: { enabled: false }, typecheck: { enabled: false }, knip: { enabled: false },
    } }));

    const result = await analyzeRepository({ root, command: "repo" });

    expect(result).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([expect.objectContaining({
        stage: "workspace-discovery", field: "missing-source/package.json", code: "manifest-error",
      })]),
    });
  });

  it("runs repository providers without creating workspace files", async () => {
    const root = createRoot();
    createArchitectureFolders(root);
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      name: "analysis-fixture",
      dependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
      scripts: { check: "matlas check", test: "vitest run" },
    }, null, 2) + "\n");
    for (const [name, version] of [["react", "19.3.1"], ["react-dom", "19.3.1"]]) {
      const packageDirectory = path.join(root, "node_modules", name);
      fs.mkdirSync(packageDirectory, { recursive: true });
      fs.writeFileSync(path.join(packageDirectory, "package.json"), JSON.stringify({ name, version, main: "index.js" }));
      fs.writeFileSync(path.join(packageDirectory, "index.js"), "module.exports = {};\n");
    }
    fs.writeFileSync(
      path.join(root, "src/shared/ui/components", "large.js"),
      "const first = 1;\nconst second = 2;\nconst third = 3;\n",
    );
    fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true },
      include: ["src/**/*.ts"],
    }));
    writeConfig(root, `
paths:
  source: src
  features: null
  packages: null
  tests: null
  tsconfig: tsconfig.json
tools:
  eslint: { enabled: false }
  typecheck: { enabled: false }
  knip: { enabled: false }
  output: { format: json }
rules:
  QUALITY-001:
    severity: error
    options: { maxLines: 2 }
`);
    const before = snapshot(root);
    const output = [];

    const result = await analyzeRepository({
      root,
      command: "repo",
      write: (message) => output.push(message),
      writeOutput: (message, stream) => output.push({ message, stream }),
    });

    expect(result).toMatchObject({
      command: "repo",
      ok: false,
      format: "json",
      diagnostics: [
        {
          ruleId: "QUALITY-001",
          severity: "error",
          location: { file: "src/shared/ui/components/large.js" },
        },
      ],
    });
    expect(result.errors).toEqual([]);
    expect(result.execution.records).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "QUALITY-001", status: "completed", owner: expect.objectContaining({ kind: "application" }) }),
    ]));
    expect(snapshot(root)).toEqual(before);
    const events: RunEvent[] = [];
    const finals: RunFinal[] = [];
    const records: AnalysisRunRecord[] = [];
    const traced = await analyzeRepository({ root, command: "repo", onRunEvent: (event) => events.push(event),
      onRunFinal: (final) => finals.push(final), onRunRecord: (record) => records.push(record) });
    expect(traced.evidenceFingerprint).toBe(result.evidenceFingerprint);
    expect(traced).not.toHaveProperty("runId");
    expect(records).toHaveLength(1);
    expect(records[0].assessments.length).toBeGreaterThan(0);
    expect(records[0].jobs.every(({ workId }) => records[0].attempts.some((entry) => entry.workId === workId))).toBe(true);
    expect(events.map(({ type }) => type)).toEqual(expect.arrayContaining([
      "RUN_OPENED", "PLAN_READY", "BINDING_SELECTED", "ATTEMPT_STARTED", "CLEANUP_CONFIRMED",
      "WORK_SETTLED", "EVIDENCE_COMMITTED", "ASSESSMENT_RECORDED", "RUN_TERMINATED",
    ]));
    expect(events.filter(({ type }) => type === "RUN_TERMINATED")).toHaveLength(1);
    expect(events.every(({ seq }, index) => seq === index + 1)).toBe(true);
    const trace = (rows: readonly RunEvent[]) => [...rows, ...finals].map(row => JSON.stringify(row) + "\n").join("");
    const parsed = parseRunTrace(trace(events));
    expect(parsed).toMatchObject({ ok: true, value: { gaps: [], truncated: false } });
    if (!parsed.ok) throw new Error("Expected a complete run trace");
    const assessments = filterRunEvents(parsed.value.events, { type: "ASSESSMENT_RECORDED" });
    expect(assessments).toHaveLength(records[0].assessments.length);
    const observed = assessments.find(row => row.evidenceIds?.length && row.verdict);
    if (!observed?.evidenceIds) throw new Error("Expected an assessment with evidence");
    const evidenceIds = observed.evidenceIds;
    const explanation = explainAnalysisRun(records[0], { runId: observed.runId, ruleId: observed.rule });
    const target = explanation.explanations.find(item => item.eventId === observed.eventId);
    expect(target).toMatchObject({ missing: [], assessment: { verdict: observed.verdict } });
    expect(target!.evidence.map(item => item.eventId)).toEqual(events.filter(row =>
      row.type === "EVIDENCE_COMMITTED" && row.evidenceIds?.some(id => evidenceIds.includes(id))).map(row => row.eventId));
    expect(() => explainAnalysisRun(records[0], { runId: "foreign" })).toThrow(RangeError);
    const foreign = events.map(row => row.seq === observed.seq ? { ...row, evidenceIds: ["E999999999"] } : row);
    expect(parseRunTrace(trace(foreign)).ok).toBe(false);
    expect(finals).toMatchObject([{ outcome: "completed", status: "error", seq: events.length,
      evidenceFingerprint: result.evidenceFingerprint }]);
    const failingObservers = { events: 0, records: 0, finals: 0 };
    const faulted = await analyzeRepository({ root, command: "repo", onRunEvent() {
      failingObservers.events++;
      throw new Error("Event observer failure");
    }, onRunRecord() {
      failingObservers.records++;
      throw new Error("Record observer failure");
    }, onRunFinal() {
      failingObservers.finals++;
      throw new Error("Final observer failure");
    } });
    expect(faulted.evidenceFingerprint).toBe(result.evidenceFingerprint);
    expect(failingObservers.events).toBeGreaterThan(0);
    expect(failingObservers.records).toBe(1);
    expect(failingObservers.finals).toBe(1);
    expect(snapshot(root)).toEqual(before);
  });

  it("returns runner failures as structured errors", async () => {
    const root = createRoot();
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    writeConfig(root, `
paths:
  source: src
  features: null
  packages: null
  tests: null
  tsconfig: null
tools:
  typecheck: { enabled: false }
  knip: { enabled: false }
`);

    const result = await analyzeRepository({
      root,
      command: "lint",
      eslintArgs: ["--config", "custom.config.js"],
    });

    expect(result).toMatchObject({
      ok: false,
      errors: [
        {
          stage: "eslint",
          message: expect.stringContaining("does not support forwarded ESLint arguments"),
        },
      ],
    });
  });

  it.each([
    { eslintArgs: [], enabled: true, eslintSelected: true, typeLocalitySelected: true },
    { eslintArgs: ["--checks-only"], enabled: true, eslintSelected: false, typeLocalitySelected: true },
    { eslintArgs: ["--eslint-only"], enabled: true, eslintSelected: true, typeLocalitySelected: false },
    { eslintArgs: [], enabled: false, eslintSelected: true, typeLocalitySelected: true },
  ])("selects ESLint and type-locality independently, enabled=$enabled, ESLint selected=$eslintSelected", async ({ eslintArgs, enabled, eslintSelected, typeLocalitySelected }) => {
    const root = createRoot();
    createArchitectureFolders(root);
    fs.writeFileSync(path.join(root, "src", "unused.types.ts"), "export interface Unused { id: string }\n");
    fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true },
      include: ["src/**/*.ts"],
    }));
    writeConfig(root, JSON.stringify({
      paths: { source: "src", features: null, packages: null, tests: null, tsconfig: "tsconfig.json" },
      typescript: { manifest: ["src/**/*.ts"] },
      tools: { eslint: { enabled }, typecheck: { enabled: false }, knip: { enabled: false } },
    }));

    const result = await analyzeRepository({ root, command: "lint", eslintArgs });

    expect(result.errors).toEqual([]);
    const eslintRecord = executionRecords(result).find(({ executor }) => executor.rule === "eslint");
    expect(eslintRecord?.status).toBe(!eslintSelected ? "not-selected" : enabled ? "completed" : "disabled");
    const typeLocalityRecords = executionRecords(result).filter(({ ruleId }) =>
      ["TYPE-001", "TYPE-003", "TYPE-004"].includes(ruleId));
    expect(typeLocalityRecords.map(({ ruleId, status, owner }) => ({ ruleId, status, owner: owner?.kind })))
      .toEqual(typeLocalitySelected ? ["TYPE-001", "TYPE-003", "TYPE-004"].map((ruleId) => ({
        ruleId, status: "completed", owner: "application",
      })) : []);
  });

  it("binds a TypeScript violation to its project while a dependent owner lacks reference outputs", async () => {
    const root = createRoot();
    linkConsumerTypeScript(root);
    const config = repositoryModelConfig({ apps: [], servers: [], unmanaged: [] });
    const files = {
      "package.json": { name: "fixture", private: true, workspaces: ["packages/*"] },
      "packages/contracts/package.json": { name: "@example/contracts", type: "module" },
      "packages/domain/package.json": { name: "@example/domain", type: "module" },
      "packages/domain/tsconfig.json": { compilerOptions: { skipLibCheck: true }, include: ["src/**/*.ts"],
        references: [{ path: "../contracts" }] },
      "packages/contracts/tsconfig.json": { compilerOptions: { composite: true, skipLibCheck: true, outDir: "dist" },
        include: ["src/**/*.ts"] },
      "packages/domain/src/index.ts": "export const order = 1;",
      "packages/contracts/src/index.ts": "export const shape: { value: string } = { value: 42 };",
      "packages/contracts/src/excepted.ts": "export const ignored: string = false;",
    };
    const projects = ["packages/contracts/tsconfig.json", "packages/domain/tsconfig.json"];
    config.tooling.typescript.projects = projects;
    config.tooling.typescript.lintProject = null;
    config.tooling.tools.typecheck = { enabled: true, projects };
    config.tooling.rules["TYPECHECK-001"] = { enabled: true, severity: "warning", options: {},
      exceptions: ["packages/contracts/src/excepted.ts"] };
    for (const [file, value] of Object.entries({ ...files, ".monoatlas/config.yaml": config })) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), typeof value === "string" ? value : JSON.stringify(value));
    }
    const records: AnalysisRunRecord[] = [];
    const events: RunEvent[] = [];
    const result = await analyzeRepository({ root, command: "typecheck", cacheDirectory: null,
      onRunRecord: (record) => records.push(record), onRunEvent: (event) => events.push(event) });
    expect(result.errors.map(({ message }) => message)).toEqual([expect.stringContaining("Referenced TypeScript declarations")]);
    expect(result.diagnostics).toMatchObject([{ ruleId: "TYPECHECK-001", severity: "warning",
      location: { file: "packages/contracts/src/index.ts" } }]);
    expect(executionRecords(result).filter(({ ruleId }) => ruleId === "TYPECHECK-001").map(({ status }) => status).sort())
      .toEqual(["completed", "prerequisite-missing"]);
    expect(records[0].jobs.filter(({ provider }) => provider === "typecheck-project"))
      .toMatchObject([{ project: projects[0] }]);
    const checks = records[0].assessments.filter(({ ruleId }) => ruleId === "TYPECHECK-001");
    expect(checks.map(({ verdict }) => verdict).sort()).toEqual(["inconclusive", "violated"]);
    expect(checks.find(({ verdict }) => verdict === "inconclusive")?.gaps).toContain("PREREQUISITE_MISSING");
    expect(events).toContainEqual(expect.objectContaining({ type: "ASSESSMENT_RECORDED", rule: "TYPECHECK-001", verdict: "violated" }));
    expect(fs.existsSync(path.join(root, "packages/contracts/dist"))).toBe(false);
  });

  it.each([
    { command: "check", lintResults: [], expectedLintRules: ["file-lines"] },
    { command: "typecheck", lintResults: [], expectedLintRules: [] },
  ] as const)("routes $command through only its selected TypeScript project", async ({ command, lintResults, expectedLintRules }) => {
    const root = createRoot();
    createArchitectureFolders(root);
    fs.symlinkSync(path.resolve("node_modules"), path.join(root, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { noEmit: true }, include: ["src/**/*.ts"] }));
    writeConfig(root, JSON.stringify({
      paths: { source: "src", features: null, packages: null, tests: null, tsconfig: null },
      tools: {
        eslint: { enabled: false },
        typecheck: { enabled: true, projects: ["tsconfig.json"] },
        knip: { enabled: false },
      },
    }));

    const result = await analyzeRepository({ root, command });

    expect(result.execution.records).toContainEqual(expect.objectContaining({
      executor: expect.objectContaining({ provider: "typescript", integration: "cli", rule: "tsc" }),
      status: "completed",
      scope: expect.objectContaining({ kind: "projects", projects: ["tsconfig.json"] }),
    }));
    expect((result.lintResults as {ruleId: string}[]).map(({ ruleId }) => ruleId)).toEqual(lintResults);
    expect(executionRecords(result).map(({ executor }) => executor.rule).filter((rule) => rule === "file-lines"))
      .toEqual(expectedLintRules);
  });
});
