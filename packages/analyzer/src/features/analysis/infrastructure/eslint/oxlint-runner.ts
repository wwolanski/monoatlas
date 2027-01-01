import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { ESLint } from "eslint";

import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import { matchesSourceFinding } from "#src/features/analysis/domain/source-lint.js";
import type { SourceLintInput } from "#src/features/analysis/domain/source-lint.types.js";
import { applyLintFixes } from "#src/features/analysis/infrastructure/eslint/apply-lint-fixes.js";
import type { FileResult } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.types.js";
import { oxlintFilePattern, oxlintInputBatches } from "#src/features/analysis/infrastructure/eslint/oxlint-input-batches.js";
import { readSourceMeasurement } from "#src/features/analysis/infrastructure/eslint/oxlint-measurements.js";
import { planOwnerLint } from "#src/features/analysis/infrastructure/eslint/oxlint-plan.js";
import type { OxlintFallbackPlan, OxlintFileScope, OxlintPlan, OxlintRouteReason } from "#src/features/analysis/infrastructure/eslint/oxlint-plan.types.js";
import { sourceFacts, sourceTypeFacts } from "#src/features/analysis/infrastructure/eslint/oxlint-source-facts.js";
import { oxlintVersion } from "#src/features/analysis/infrastructure/eslint/oxlint-source-rules.js";
import { lintSourceError } from "#src/features/analysis/infrastructure/eslint/oxlint-source.js";
import { sourceRuleEvidence } from "#src/features/analysis/infrastructure/eslint/source-rule-evidence.js";
import type { RuleRegistry } from "#src/features/rules/index.js";

import type { Linter } from "eslint";

const execute = promisify(execFile);
const require = createRequire(import.meta.url);
const adapter = pathToFileURL(require.resolve("#src/features/analysis/infrastructure/eslint/oxlint-plugin.js"));
const executor = { provider: "oxlint", integration: "command", rule: "oxlint" };
const maxBuffer = 32 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 120_000;
type LintMessage = FileResult["messages"][number] & { nodeType?: string };
type LintExecutionRecord = ExecutionRecord & { fallback?: OxlintRouteReason & { rules: string[] } };
type LintPassResult = { results: FileResult[]; execution: LintExecutionRecord[]; errors: string[] };

interface LintOwnerFilesRequest {
  sourceLint?: SourceLintInput;
  typescriptProject?: string | null;
  root: string;
  files: readonly string[];
  config: Linter.Config[];
  registry: RuleRegistry;
  ruleControls?: unknown;
  controlsByFile?: ReadonlyMap<string, unknown>;
  extensionModules?: Record<string, string>;
  runtimeExtension?: boolean;
  fix?: boolean;
  eslintOnly?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}
type LintOwnerFilesResult = LintPassResult;
interface LintOwnerFilesBatchRequest extends Omit<LintOwnerFilesRequest, "timeoutMs"> { timeoutMs: number }
interface LintInput extends Omit<LintOwnerFilesRequest, "config" | "files"> {
  config: Linter.Config[];
  files: string[];
  ruleControls: unknown;
  controlsByFile: Map<string, unknown>;
  extensionModules: Record<string, string>;
  runtimeExtension: boolean;
  eslint: ESLint;
  deadline: number;
}
interface OxlintInvocationResult {
  completed: Map<string, OxlintFileScope>;
  messages: Map<string, LintMessage[]>;
  verifyRules: Map<string, Set<string>>;
  rejected: Map<string, string>;
  invalidFiles: Map<string, FileResult>;
  execution: LintExecutionRecord[];
}
interface OxlintReport extends Record<string, unknown> { file: string; alias: string; ruleId: string; }
interface OxlintMetadata {
  unsafeFiles: string[];
  files: string[];
  reports: OxlintReport[];
  execution: ExecutionRecord[];
}
interface OxlintDiagnostic {
  code?: string;
  filename: string;
  message: string;
  help?: string;
  severity?: string;
  labels?: Array<{ span?: { line?: number; column?: number; offset?: number; length?: number } }>;
}
interface ErrorWithProcessOutput extends Error { code?: string | number; stdout?: string; stderr?: string; killed?: boolean }
interface FallbackReason { ids: string[]; reason: OxlintRouteReason }

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
function isOxlintReport(value: unknown): value is OxlintReport {
  return isRecord(value) && typeof value.file === "string" && typeof value.alias === "string" && typeof value.ruleId === "string";
}
function isExecutionRecord(value: unknown): value is ExecutionRecord {
  if (!isRecord(value) || !isRecord(value.executor) || !isRecord(value.scope)) return false;
  const { executor, scope } = value;
  return typeof executor.provider === "string" && typeof executor.integration === "string" &&
    typeof executor.rule === "string" && ["command-excluded", "completed", "failed", "unknown", "disabled", "not-selected", "not-applicable", "excepted", "prerequisite-missing"].includes(String(value.status)) &&
    ["paths", "file", "repository"].includes(String(scope.kind)) && isStringArray(scope.paths) &&
    ["observed", "unknown"].includes(String(scope.coverage)) && typeof scope.description === "string";
}
function isOxlintMetadata(value: unknown): value is OxlintMetadata {
  return isRecord(value) && isStringArray(value.unsafeFiles) && isStringArray(value.files) &&
    Array.isArray(value.reports) && value.reports.every(isOxlintReport) &&
    Array.isArray(value.execution) && value.execution.every(isExecutionRecord);
}
function errorWithProcessOutput(value: unknown): ErrorWithProcessOutput {
  if (value instanceof Error) return value;
  return new Error(String(value));
}

function portable(file: string): string {
  return file.split(path.sep).join("/");
}

function eslintFor({ root, config, fix = false }: Pick<LintInput, "root" | "config"> & { fix?: boolean }): ESLint {
  return new ESLint({ cwd: root, overrideConfig: config, overrideConfigFile: true, allowInlineConfig: false,
    globInputPaths: false, fix });
}

function groupOverrides<T, U extends Record<string, unknown>>(plan: Iterable<[string, T]>, toPattern: (file: string) => string,
  toConfig: (scope: T) => U): Array<U & { files: string[] }> {
  const groups = new Map<string, U & { files: string[] }>();
  for (const [file, scope] of plan) {
    const config = toConfig(scope);
    const key = JSON.stringify(config);
    let group = groups.get(key);
    if (!group) {
      group = { ...config, files: [] };
      groups.set(key, group);
    }
    group.files.push(toPattern(file));
  }
  return [...groups.values()];
}

function oxlintConfig(plan: Map<string, OxlintFileScope>, plugin: string): { aliases: Record<string, string>; config: Record<string, unknown> } {
  const aliases = new Map<string, string>();
  const typeAware = [...plan.values()].some(({ rules }) => rules.some(({ typeAware: selected }) => selected));
  const plugins = new Set(["eslint", "typescript", "react"]);
  for (const { rules } of plan.values()) for (const { native, target } of rules) {
    if (native) plugins.add(target.split("/")[0]);
  }
  const overrides = groupOverrides(plan, oxlintFilePattern, ({ rules, globals }) => ({
    globals,
    rules: {
      "monoatlas-compat/coverage": "warn",
      ...Object.fromEntries(rules.map(({ id, target, setting }) => {
        if (target !== "javascript") return [target, setting];
        if (!aliases.has(id)) aliases.set(id, `rule-${aliases.size}`);
        // The bridge gets options and settings from the effective owner config.
        const alias = aliases.get(id);
        if (!alias) throw new Error(`Missing Oxlint alias for ${id}`);
        return [`monoatlas-compat/${alias}`, Array.isArray(setting) ? setting[0] : setting];
      })),
    },
  }));
  return {
    aliases: Object.fromEntries([...aliases].map(([id, alias]) => [alias, id])),
    config: {
      plugins: [...plugins],
      categories: { correctness: "off" },
      options: { respectEslintDisableDirectives: false, ...(typeAware ? { typeAware: true } : {}) },
      jsPlugins: [plugin],
      overrides,
    },
  };
}

function reportFile(root: string, filename: unknown, plan: Map<string, OxlintFileScope>): string {
  if (typeof filename !== "string") throw new Error("Oxlint returned a diagnostic without a source file.");
  const file = path.resolve(root, filename);
  if (!plan.has(file)) throw new Error(`Oxlint returned a file outside the requested scope: ${filename}`);
  return file;
}

function readOxlintResult({ root, stdout, metadataFile, plan, aliases }: {
  root: string; stdout: string; metadataFile: string; plan: Map<string, OxlintFileScope>; aliases: Record<string, string>;
}): OxlintInvocationResult {
  const parsedOutput: unknown = JSON.parse(stdout);
  if (!isRecord(parsedOutput) || !Array.isArray(parsedOutput.diagnostics)) throw new Error("Invalid Oxlint diagnostics.");
  const diagnostics = parsedOutput.diagnostics.filter((entry): entry is OxlintDiagnostic => isRecord(entry) &&
    typeof entry.filename === "string" && typeof entry.message === "string");
  if (diagnostics.length !== parsedOutput.diagnostics.length) throw new Error("Invalid Oxlint diagnostic entry.");
  const parsedMetadata: unknown = JSON.parse(fs.readFileSync(metadataFile, "utf8"));
  if (!isOxlintMetadata(parsedMetadata)) {
    throw new Error("Invalid Oxlint execution metadata.");
  }
  const metadata = parsedMetadata;
  const rejected = new Map(metadata.unsafeFiles.map((file) => [file, "The source gained inline lint configuration during execution."]));
  const invalidFiles = new Map<string, FileResult>();
  const seen = new Set(metadata.files.map(file => reportFile(root, file, plan)));
  const messages = new Map<string, LintMessage[]>();
  const verifyRules = new Map<string, Set<string>>();
  const reports = new Set<number>();
  const factsFor = sourceFacts();
  const reported = new Set<string>();
  for (const finding of diagnostics) {
    if (finding.code === "typescript(tsconfig-error)") {
      throw new Error(`${finding.filename}: ${finding.message}${finding.help ? `. ${finding.help}` : ""}`);
    }
    const file = reportFile(root, finding.filename, plan);
    if (!finding.code) {
      const span = finding.labels?.[0]?.span;
      if (span && !finding.message.startsWith("Error running JS plugin.")) {
        invalidFiles.set(file, lintSourceError(file, { message: finding.message, lineNumber: span.line, column: span.column }));
      } else {
        rejected.set(file, finding.message.split("\n").slice(0, 3).join(" "));
      }
      continue;
    }
    const match = typeof finding.code === "string" ? /^(.*?)\(([^()]+)\)$/u.exec(finding.code) : null;
    if (!match) throw new Error(`Oxlint returned an unexpected diagnostic: ${finding.code ?? "<missing code>"}`);
    const plugin = match[1];
    const name = match[2];
    if (!plugin || !name) throw new Error(`Oxlint returned an invalid diagnostic code: ${finding.code}`);
    const target = `${plugin}/${name}`;
    const scope = plan.get(file);
    if (!scope) throw new Error(`Oxlint returned a file outside the requested scope: ${file}`);
    const rules = scope.rules;
    let message;
    if (plugin === "monoatlas-compat") {
      const index = Number(finding.message);
      const report = Number.isInteger(index) ? metadata.reports[index] : undefined;
      if (!report || report.file !== file || report.alias !== name || report.ruleId !== aliases[name] ||
          !rules.some(({ id, target }) => id === report.ruleId && target === "javascript") || reports.has(index)) {
        throw new Error(`Invalid Oxlint plugin report: ${finding.code}`);
      }
      reports.add(index);
      const { alias, file: reportPath, ...details } = report;
      void alias;
      void reportPath;
      message = { ...details, engine: "oxlint" } as LintMessage;
    } else {
      const readNativeFinding = (): LintMessage | null => {
        const selected = rules.find((rule) => rule.target === target);
        const span = finding.labels?.[0]?.span;
        if (!selected || typeof finding.message !== "string" || (finding.severity !== "warning" && finding.severity !== "error")) {
          throw new Error(`Oxlint returned an unexpected diagnostic: ${finding.code}`);
        }
        if (selected.native && (!Number.isInteger(span?.line) || !Number.isInteger(span?.column) ||
            (span?.line ?? 0) <= 0 || (span?.column ?? 0) <= 0)) throw new Error("Missing Oxlint source location for " + target);
        const facts = selected.native && span ? factsFor(file, selected.native.ruleId, span) : undefined;
        if (selected.native && facts) {
          const key = JSON.stringify([selected.native.id, file, span?.offset, span?.length]);
          if (reported.has(key) || !matchesSourceFinding(selected.native.ruleId, { ...facts, ...sourceTypeFacts(finding.message) })) return null;
          reported.add(key);
        }
        const max = selected.native?.parameters.max;
        const measurement = selected.native && typeof max === "number"
          ? readSourceMeasurement(oxlintVersion, selected.native.ruleId, finding.message, max) : undefined;
        const selectedSeverity: unknown = Array.isArray(selected.setting) ? selected.setting[0] : selected.setting;
        const nativeMessage: LintMessage = { ruleId: selected.id, severity: selectedSeverity === 2 || selectedSeverity === "error" ? 2 as const : 1 as const, message: finding.message,
          line: facts?.line ?? span?.line, column: facts?.column ?? span?.column, engine: "oxlint", oxlintRule: target,
          ...(selected.native ? { sourceApplication: selected.native.id, measurement, endLine: facts?.endLine, endColumn: facts?.endColumn } : {}) };
        if (selected.verificationReason) {
          if (!verifyRules.has(file)) verifyRules.set(file, new Set());
          for (const { id, target: configuredTarget } of rules) {
            if (configuredTarget === target) verifyRules.get(file)?.add(id);
          }
        }
        return nativeMessage;
      };
      const nativeMessage = readNativeFinding();
      if (!nativeMessage) continue;
      message = nativeMessage;
    }
    if (!messages.has(file)) messages.set(file, []);
    messages.get(file)?.push(message);
  }
  for (const [index, report] of metadata.reports.entries()) {
    if (!reports.has(index) && !rejected.has(report.file)) rejected.set(report.file, "Oxlint omitted a JavaScript rule report.");
  }
  const completed = new Map([...plan].filter(([file]) => seen.has(file) && !rejected.has(file) && !invalidFiles.has(file)));
  return {
    completed,
    messages,
    verifyRules,
    rejected,
    invalidFiles,
    execution: metadata.execution.filter((record) => record.scope?.paths?.every((file) => completed.has(path.resolve(root, file)))),
  };
}

async function runOxlint({ root, plan, timeoutMs, signal, extensionModules = {} }: {
  root: string; plan: Map<string, OxlintFileScope>; timeoutMs: number; signal?: AbortSignal;
  extensionModules?: Record<string, string>;
}): Promise<OxlintInvocationResult> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-oxlint-"));
  try {
    const plugin = path.join(directory, "plugin.mjs");
    const configFile = path.join(directory, "config.json");
    const metadataFile = path.join(directory, "metadata.json");
    const { config, aliases } = oxlintConfig(plan, plugin);
    const javascriptScopes = [...plan].filter(([, { rules }]) => rules.some(({ target }) => target === "javascript"));
    const scopes = groupOverrides(javascriptScopes, (filename) => filename, ({ rules, settings, languageOptions, ruleControls }) => ({
      rules: Object.fromEntries(rules.filter(({ target }) => target === "javascript")
        .map(({ id, setting }) => [id, setting])),
      settings, languageOptions, ruleControls,
    }));
    fs.writeFileSync(configFile, JSON.stringify(config));
    fs.writeFileSync(path.join(directory, "request.json"), JSON.stringify({ root, aliases, scopes, extensionModules }));
    fs.writeFileSync(plugin, `import { createOxlintPlugin } from ${JSON.stringify(adapter.href)};\nexport default await createOxlintPlugin(new URL("./request.json", import.meta.url), new URL("./metadata.json", import.meta.url));\n`);

    const binary = path.join(path.dirname(require.resolve("oxlint/package.json")), "bin", "oxlint");
    const typeAware = [...plan.values()].some(({ rules }) => rules.some(({ typeAware }) => typeAware));
    let env = process.env;
    if (typeAware) {
      try {
        const backendRequire = createRequire(require.resolve("oxlint-tsgolint/package.json"));
        const backend = backendRequire.resolve(`@oxlint-tsgolint/${process.platform}-${process.arch}/tsgolint${process.platform === "win32" ? ".exe" : ""}`);
        env = { ...process.env, OXLINT_TSGOLINT_PATH: backend };
      } catch (failure) {
        const error = errorWithProcessOutput(failure);
        throw new Error(`Oxlint's type-aware backend is unavailable for ${process.platform}-${process.arch}: ${error.message}`, { cause: failure });
      }
    }
    const args = [binary, "--config", configFile, "--format", "json", "--threads", "1",
      "--no-ignore", "--disable-nested-config", "--", ...plan.keys()];
    if (typeAware) args.splice(args.indexOf("--"), 0, "--type-aware");
    let stdout: string;
    try {
      ({ stdout } = await execute(process.execPath, args, { cwd: root, env, timeout: timeoutMs, maxBuffer, signal, windowsHide: true }));
    } catch (failure) {
      const error = errorWithProcessOutput(failure);
      if (error.code !== 1 || !error.stdout?.trimStart().startsWith("{")) {
        throw new Error(error.stderr?.trim() || error.stdout?.trim() ||
          (error.killed ? "Oxlint execution was interrupted or timed out." : `Oxlint exited with status ${error.code ?? "unknown"}.`), { cause: failure });
      }
      stdout = error.stdout;
    }
    return readOxlintResult({ root, stdout, metadataFile, plan, aliases });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function oxlintEvidence(root: string, files: Iterable<string>, error?: string): ExecutionRecord {
  return createExecutionRecord({ executor, status: error ? "failed" : "completed",
    scope: { kind: "paths", paths: [...files].map((file) => portable(path.relative(root, file))),
      coverage: error ? "unknown" : "observed",
      description: error ? "Oxlint failed to establish rule coverage for the listed files."
        : "Oxlint completed the configured native and JavaScript rules on the listed files." },
    error });
}

function fallbackEvidence(root: string, schedule: Map<string, { reasons: FallbackReason[] }>, results: readonly FileResult[]): LintExecutionRecord[] {
  const groups = new Map<string, { failed: boolean; fallback: OxlintRouteReason & { rules: string[] }; files: string[] }>();
  for (const { filePath, messages, suppressedMessages } of results) {
    const failed = messages.some(({ fatal, ruleId }) => fatal || ruleId === null) || Boolean(suppressedMessages?.length);
    const reasons = Map.groupBy(schedule.get(filePath)?.reasons ?? [], ({ reason }) => JSON.stringify(reason));
    for (const related of reasons.values()) {
      const fallback = { ...related[0].reason, rules: [...new Set(related.flatMap(({ ids }) => ids))].sort() };
      const key = JSON.stringify([failed, fallback]);
      if (!groups.has(key)) groups.set(key, { failed, fallback, files: [] });
      groups.get(key)?.files.push(portable(path.relative(root, filePath)));
    }
  }
  return [...groups.values()].map(({ failed, fallback, files }): LintExecutionRecord => ({
    ...createExecutionRecord({ executor: { provider: "eslint", integration: "fallback", rule: "eslint-fallback" },
      status: failed ? "failed" : "completed",
      scope: { kind: "paths", paths: files, coverage: failed ? "unknown" : "observed", description: fallback.message } }),
    fallback,
  }));
}

async function runEslintFallback({ root, planned, completed, verified, eslint, config }: {
  root: string; planned: Map<string, OxlintFallbackPlan>; completed: Map<string, OxlintFileScope>;
  verified: Map<string, Set<string>>; eslint: ESLint; config: LintInput["config"];
}): Promise<{ results: FileResult[]; schedule: Map<string, OxlintFallbackPlan>; execution: LintExecutionRecord[] }> {
  const schedule = new Map([...planned].filter(([file, plan]) => plan.wholeFile || completed.has(file)));
  const rerun = new Map<string, { rules: OxlintFileScope["rules"]; verifyRuleIds: Set<string> }>();
  for (const [file, scope] of completed) {
    const plannedReasons = schedule.get(file)?.reasons ?? [];
    const verifyRuleIds = verified.get(file) ?? new Set<string>();
    const verifiedReasons = scope.rules.filter(({ id, verificationReason }) => verifyRuleIds.has(id) && verificationReason !== undefined)
      .map(({ id, verificationReason }) => ({ ids: [id], reason: verificationReason! }));
    if (!plannedReasons.length && !verifiedReasons.length) continue;
    schedule.set(file, { wholeFile: false, reasons: [...plannedReasons, ...verifiedReasons] });
    rerun.set(file, { rules: scope.rules, verifyRuleIds });
  }
  const overrides = groupOverrides(rerun, (file) => file, ({ rules, verifyRuleIds }) => ({
    rules: Object.fromEntries(rules.filter(({ id, native }) => !native && !verifyRuleIds.has(id)).map(({ id }) => [id, "off"])),
  })).map(({ files, rules }) => {
    const selected = new Set(files);
    const override: Linter.Config = { rules: {} };
    Reflect.set(override, "rules", rules);
    Reflect.set(override, "files", [(filename: string) => selected.has(filename)]);
    return override;
  });
  const fallback = overrides.length ? eslintFor({ root, config: [...config, ...overrides] }) : eslint;
  const results = schedule.size ? await fallback.lintFiles([...schedule.keys()]) : [];
  return { results, schedule, execution: fallbackEvidence(root, schedule, results) };
}

type OxlintLauncher = (input: Parameters<typeof runOxlint>[0]) => Promise<OxlintInvocationResult>;
async function lintPass(input: LintInput,
  plan: OxlintPlan, launch: OxlintLauncher = runOxlint): Promise<LintPassResult> {
  const { root, eslint, config, extensionModules, deadline, signal } = input;
  const { oxlint, eslintFallback } = plan;
  const invalidFiles: FileResult[] = [...plan.invalidFiles];
  const completed = new Map<string, OxlintFileScope>();
  const messages = new Map<string, LintMessage[]>();
  const verified = new Map<string, Set<string>>();
  const execution: ExecutionRecord[] = [];
  const errors: string[] = [];
  const recordFailure = (paths: Iterable<string>, message: string): void => {
    errors.push(message);
    execution.push(oxlintEvidence(root, paths, message));
  };
  for (const entries of oxlintInputBatches<[string, OxlintFileScope]>(oxlint, ([file]) => file)) {
    const batch = new Map<string, OxlintFileScope>(entries);
    signal?.throwIfAborted();
    try {
      if (deadline <= Date.now()) throw new Error("Oxlint exceeded the lint time limit.");
      const result = await launch({ root, plan: batch, timeoutMs: Math.max(1, deadline - Date.now()), signal, extensionModules });
      for (const [file, scope] of result.completed) {
        completed.set(file, scope);
        messages.set(file, result.messages.get(file) ?? []);
        verified.set(file, result.verifyRules.get(file) ?? new Set());
      }
      execution.push(...result.execution);
      invalidFiles.push(...result.invalidFiles.values());
      for (const file of batch.keys()) {
        if (result.completed.has(file) || result.invalidFiles.has(file)) continue;
        const reason = result.rejected.get(file) ?? "Oxlint did not confirm the configured file scope.";
        recordFailure([file], `${portable(path.relative(root, file))}: ${reason}`);
      }
    } catch (failure) {
      const error = errorWithProcessOutput(failure);
      signal?.throwIfAborted();
      recordFailure(batch.keys(), `Oxlint execution failed: ${error.message}`);
    }
  }
  if (plan.sourceEvidence) execution.push(...plan.sourceEvidence(completed));
  if (completed.size) execution.push(oxlintEvidence(root, completed.keys()));

  const fallback = await runEslintFallback({ root, planned: eslintFallback, completed, verified, eslint, config });
  execution.push(...fallback.execution);
  const results = [...fallback.results, ...invalidFiles];
  for (const [file] of completed) {
    if (!fallback.schedule.has(file)) results.push({ filePath: file, messages: [] });
  }
  for (const result of results) {
    const file = path.resolve(result.filePath);
    const found = messages.get(file)?.filter(({ ruleId }) => ruleId === null || !verified.get(file)?.has(ruleId));
    if (!found?.length || result.messages.some(({ fatal }) => fatal)) continue;
    result.messages.push(...found);
    result.messages.sort((left, right) => (left.line ?? 0) - (right.line ?? 0) || (left.column ?? 0) - (right.column ?? 0) ||
      String(left.ruleId).localeCompare(String(right.ruleId), "en"));
  }
  execution.push(...await sourceRuleEvidence(input, results, completed, verified));
  return { results, execution, errors };
}

function lintInput({ root, files, config, fix, eslintOnly, deadline: requestedDeadline, ...options }: LintOwnerFilesRequest & { deadline?: number }): LintInput {
  return { ...options, root, config, registry: options.registry, ruleControls: options.ruleControls ?? {},
    controlsByFile: new Map(options.controlsByFile ?? []), extensionModules: options.extensionModules ?? {},
    runtimeExtension: options.runtimeExtension ?? false, deadline: requestedDeadline ?? Date.now() + (options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    files: files.map((file) => path.resolve(root, file)),
    eslint: eslintFor({ root, config, fix: fix && eslintOnly }) };
}

async function sharedOxlintResults(inputs: LintInput[], plans: OxlintPlan[]): Promise<Map<Map<string, OxlintFileScope>, OxlintInvocationResult>> {
  const results = new Map<Map<string, OxlintFileScope>, OxlintInvocationResult>();
  const lanes = new Map<boolean, OxlintPlan[]>();
  for (const plan of plans) {
    const typeAware = [...plan.oxlint.values()].some(({ rules }) => rules.some(({ typeAware }) => typeAware));
    lanes.set(typeAware, [...(lanes.get(typeAware) ?? []), plan]);
  }
  const firstInput = inputs[0];
  if (!firstInput) return results;
  const { root, deadline, signal } = firstInput;
  for (const lane of lanes.values()) {
    const active = lane.filter(({ oxlint }) => oxlint.size);
    if (active.length < 2) continue;
    const ownerByFile = new Map<string, Map<string, OxlintFileScope>>();
    const combined = new Map<string, OxlintFileScope>();
    for (const { oxlint } of active) for (const [file, scope] of oxlint) {
      ownerByFile.set(file, oxlint);
      combined.set(file, scope);
    }
    if (combined.size !== active.reduce((size, { oxlint }) => size + oxlint.size, 0) ||
        [...oxlintInputBatches<[string, OxlintFileScope]>(combined, ([file]) => file)].length !== 1) continue;
    signal?.throwIfAborted();
    try {
      const result = await runOxlint({ root, plan: combined, timeoutMs: Math.max(1, deadline - Date.now()), signal });
      // Re-run individually when a shared invocation cannot attest to every exact file.
      if (result.completed.size !== combined.size || [...combined.keys()].some((file) => !result.completed.has(file))) continue;
      const evidence = new Map<Map<string, OxlintFileScope>, ExecutionRecord[]>();
      for (const record of result.execution) {
        const owners = new Set(record.scope.paths.map((file) => ownerByFile.get(path.resolve(root, file))));
        const [owner] = owners;
        if (owners.size !== 1 || !owner) throw new Error("Cannot attribute shared Oxlint execution evidence.");
        if (!evidence.has(owner)) evidence.set(owner, []);
        evidence.get(owner)?.push(record);
      }
      for (const { oxlint } of active) {
        const select = <T>(items: Map<string, T>): Map<string, T> => new Map([...oxlint.keys()].flatMap((file) => {
          const item = items.get(file);
          return item === undefined ? [] : [[file, item] as const];
        }));
        results.set(oxlint, { completed: oxlint, messages: select(result.messages), verifyRules: select(result.verifyRules),
          rejected: new Map(), invalidFiles: new Map(), execution: evidence.get(oxlint) ?? [] });
      }
    } catch {
      signal?.throwIfAborted();
      // The standalone invocations retain their own failure attribution and diagnostics.
    }
  }
  return results;
}

/** Reuse Oxlint for disjoint built-in requests. ESLint fallback still runs in each owner context. */
export async function lintOwnerFilesBatch<T>(requests: readonly LintOwnerFilesBatchRequest[],
  onComplete: (result: LintOwnerFilesResult, index: number) => T): Promise<T[]> {
  const inputs: LintInput[] = [];
  const plans: OxlintPlan[] = [];
  for (const request of requests) {
    const input = lintInput({ ...request, deadline: Date.now() + request.timeoutMs });
    inputs.push(input);
    plans.push(await planOwnerLint(input));
  }
  const shared = await sharedOxlintResults(inputs, plans);
  const output: T[] = [];
  for (const [index, input] of inputs.entries()) {
    const plan = plans[index];
    const request = requests[index];
    if (!plan || !request) throw new Error("Missing prepared lint batch entry.");
    const result = shared.get(plan.oxlint);
    const resolvedInput = { ...input, deadline: Date.now() + request.timeoutMs };
    output.push(onComplete(await lintPass(resolvedInput, plan, result ? () => Promise.resolve(result) : runOxlint), index));
  }
  return output;
}

/** Split effective lint rules for exact owner files and execute each rule once per pass. */
export async function lintOwnerFiles({ root, files: inputFiles, config, sourceLint, typescriptProject, registry, ruleControls = {}, controlsByFile,
  extensionModules = {}, runtimeExtension = false, fix = false, eslintOnly = false, timeoutMs = DEFAULT_TIMEOUT_MS, signal }: LintOwnerFilesRequest): Promise<LintOwnerFilesResult> {
  const input = lintInput({ root, files: inputFiles, config, sourceLint, typescriptProject, registry, ruleControls, controlsByFile,
    extensionModules, runtimeExtension, fix, eslintOnly, signal });
  const { files, eslint } = input;
  if (eslintOnly) {
    const results = await eslint.lintFiles(files);
    if (fix) await ESLint.outputFixes(results);
    return { results, execution: await sourceRuleEvidence(input, results), errors: [] };
  }
  input.deadline = Date.now() + timeoutMs;
  const lint = async () => lintPass(input, await planOwnerLint(input));
  return fix ? applyLintFixes({ files, lint, signal }) : lint();
}
