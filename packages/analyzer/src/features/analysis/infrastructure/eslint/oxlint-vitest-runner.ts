import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import type { FileResult } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.types.js";
import type { NativeVitestRulePlan } from "#src/features/analysis/infrastructure/eslint/vitest-eslint-config.types.js";

const execute = promisify(execFile);
const require = createRequire(import.meta.url);
const maxBuffer = 32 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 120_000;

interface NativeVitestFilePlan {
  owner: string;
  rules: readonly NativeVitestRulePlan[];
}

interface NativeVitestLintResult {
  results: FileResult[];
  execution: (ExecutionRecord & { owner: string })[];
}

interface Diagnostic {
  filename: string;
  code?: string;
  message: string;
  severity?: string;
  labels?: Array<{ span?: { offset?: number; length?: number; line?: number; column?: number } }>;
}

interface Group {
  rules: readonly NativeVitestRulePlan[];
  files: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isDiagnosticSpan(value: unknown): value is NonNullable<Diagnostic["labels"]>[number]["span"] {
  if (!isRecord(value)) return false;
  return ["offset", "length", "line", "column"].every((key) =>
    value[key] === undefined || Number.isInteger(value[key]));
}

function isDiagnosticLabel(value: unknown): value is NonNullable<Diagnostic["labels"]>[number] {
  return isRecord(value) && (value.span === undefined || isDiagnosticSpan(value.span));
}

function isDiagnostic(value: unknown): value is Diagnostic {
  return isRecord(value) && typeof value.filename === "string" && typeof value.message === "string" &&
    (value.code === undefined || typeof value.code === "string") &&
    (value.severity === undefined || typeof value.severity === "string") &&
    (value.labels === undefined || Array.isArray(value.labels) && value.labels.every(isDiagnosticLabel));
}

function portable(value: string) {
  return value.split(path.sep).join("/");
}

function absoluteFile(root: string, file: string) {
  const absolute = path.resolve(root, file);
  const relative = path.relative(root, absolute);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Native Vitest lint file is outside the repository root: ${file}`);
  }
  return absolute;
}

function severityFor(rule: NativeVitestRulePlan) {
  return rule.severity === "error" ? "error" : "warn";
}

function oxlintSettings(rules: readonly NativeVitestRulePlan[]) {
  return Object.fromEntries(rules.map(({ rule, options, providerOptions, ...rest }) => {
    const level = severityFor({ rule, options, providerOptions, ...rest });
    const configuredOptions = Object.keys(options).length ? [options] : providerOptions;
    return [rule, configuredOptions.length ? [level, ...configuredOptions] : level];
  }));
}

function groupFiles(files: ReadonlyMap<string, NativeVitestFilePlan>): Group[] {
  const groups = new Map<string, Group>();
  for (const [file, { rules }] of files) {
    if (rules.length === 0) continue;
    const key = JSON.stringify(oxlintSettings(rules));
    let group = groups.get(key);
    if (!group) {
      group = { rules, files: [] };
      groups.set(key, group);
    }
    group.files.push(file);
  }
  return [...groups.values()];
}

function diagnosticRule(code: unknown) {
  if (typeof code !== "string") return null;
  if (code.startsWith("vitest/")) return code;
  const match = /^vitest\(([^()]+)\)$/u.exec(code);
  return match?.[1] ? `vitest/${match[1]}` : null;
}

function positionAtOffset(source: Buffer, offset: number) {
  const prefix = source.subarray(0, offset).toString("utf8");
  const lines = prefix.split(/\r\n|\r|\n/u);
  return { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 };
}

export function parseOxlintVitestOutput({ root, output, files, rules }: {
  root: string;
  output: string;
  files: readonly string[];
  rules: readonly NativeVitestRulePlan[];
}): FileResult[] {
  const parsed: unknown = JSON.parse(output);
  if (!isRecord(parsed) || !Array.isArray(parsed.diagnostics) || !Number.isInteger(parsed.number_of_files) ||
      !Number.isInteger(parsed.number_of_rules)) throw new Error("Oxlint returned invalid Vitest diagnostics.");
  const expectedFiles = new Set(files.map((file) => absoluteFile(root, file)));
  const expectedRuleCount = Object.keys(oxlintSettings(rules)).length;
  if (parsed.number_of_files !== expectedFiles.size) {
    throw new Error(`Oxlint analyzed ${String(parsed.number_of_files)} of ${expectedFiles.size} requested Vitest files.`);
  }
  if (parsed.number_of_rules !== expectedRuleCount) {
    throw new Error(`Oxlint executed ${String(parsed.number_of_rules)} of ${expectedRuleCount} requested Vitest rules.`);
  }
  const ruleMap = new Map(rules.map((entry) => [entry.rule, entry]));
  const results = new Map([...expectedFiles].map((file) => [file, { filePath: file, messages: [] as FileResult["messages"] }]));
  const seen = new Set<string>();
  const sourceByFile = new Map<string, Buffer>();

  for (const entry of parsed.diagnostics) {
    if (!isDiagnostic(entry)) throw new Error("Oxlint returned an invalid Vitest diagnostic entry.");
    const finding = entry;
    const file = path.resolve(root, finding.filename);
    if (!expectedFiles.has(file)) throw new Error(`Oxlint returned a file outside the requested Vitest scope: ${finding.filename}`);
    const rule = diagnosticRule(finding.code);
    if (!rule) throw new Error(`Oxlint returned an unrecognized Vitest diagnostic code: ${String(finding.code ?? "<missing code>")}`);
    const selected = ruleMap.get(rule);
    if (!selected) throw new Error(`Oxlint reported an unconfigured Vitest rule: ${rule}`);
    if (finding.severity !== "warning" && finding.severity !== "error") {
      throw new Error(`Oxlint returned an invalid severity for ${rule}: ${String(finding.severity)}`);
    }
    const span = finding.labels?.[0]?.span;
    let endPosition: ReturnType<typeof positionAtOffset> | undefined;
    if (span?.offset !== undefined && span.length !== undefined) {
      const source = sourceByFile.get(file) ?? fs.readFileSync(file);
      sourceByFile.set(file, source);
      const endOffset = span.offset + span.length;
      if (span.offset < 0 || endOffset > source.length) throw new Error(`Oxlint returned an invalid source range for ${file}.`);
      endPosition = positionAtOffset(source, endOffset);
    }
    const identity = `${file}\u0000${rule}\u0000${span?.offset ?? ""}\u0000${span?.length ?? ""}\u0000${span?.line ?? ""}\u0000${span?.column ?? ""}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    const result = results.get(file);
    if (!result) throw new Error(`Oxlint returned an unplanned Vitest file: ${finding.filename}`);
    result.messages.push({
      ruleId: selected.rule,
      severity: finding.severity === "error" ? 2 : 1,
      message: finding.message,
      line: span?.line,
      column: span?.column,
      ...(endPosition ? { endLine: endPosition.line, endColumn: endPosition.column } : {}),
      engine: "oxlint",
      oxlintRule: selected.rule,
    });
  }

  return [...results.values()];
}

function processError(value: unknown) {
  if (value instanceof Error) return value as Error & { code?: string | number; stdout?: string; stderr?: string; killed?: boolean };
  return new Error(String(value)) as Error & { code?: string | number; stdout?: string; stderr?: string; killed?: boolean };
}

async function lintGroup({ root, group, signal, timeoutMs }: {
  root: string; group: Group; signal?: AbortSignal; timeoutMs: number;
}): Promise<FileResult[]> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-vitest-oxlint-"));
  try {
    const configFile = path.join(directory, "config.json");
    fs.writeFileSync(configFile, JSON.stringify({
      plugins: ["vitest"],
      categories: { correctness: "off" },
      settings: { vitest: { typecheck: false } },
      rules: oxlintSettings(group.rules),
    }));
    const binary = path.join(path.dirname(require.resolve("oxlint/package.json")), "bin", "oxlint");
    const args = [binary, "--config", configFile, "--format", "json", "--threads", "1",
      "--no-ignore", "--disable-nested-config", "--", ...group.files.map((file) => portable(path.relative(root, absoluteFile(root, file))))];
    let stdout: string;
    try {
      ({ stdout } = await execute(process.execPath, args, { cwd: root, timeout: timeoutMs, maxBuffer, signal, windowsHide: true }));
    } catch (failure) {
      const error = processError(failure);
      signal?.throwIfAborted();
      if (error.code !== 1 || !error.stdout?.trimStart().startsWith("{")) {
        throw new Error(error.stderr?.trim() || error.stdout?.trim() ||
          (error.killed ? "Oxlint Vitest execution was interrupted or timed out." : `Oxlint Vitest exited with status ${error.code ?? "unknown"}.`), { cause: failure });
      }
      stdout = error.stdout;
    }
    signal?.throwIfAborted();
    return parseOxlintVitestOutput({ root, output: stdout, files: group.files, rules: group.rules });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

/** Execute Oxlint's built-in Vitest rules, without loading the ESLint Vitest plugin bridge. */
export async function lintNativeVitestFiles({ root, files, signal, timeoutMs = DEFAULT_TIMEOUT_MS }: {
  root: string;
  files: ReadonlyMap<string, NativeVitestFilePlan>;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<NativeVitestLintResult> {
  signal?.throwIfAborted();
  const groups = groupFiles(files);
  const byAbsolutePath = new Map<string, FileResult>();
  for (const group of groups) {
    signal?.throwIfAborted();
    const results = await lintGroup({ root, group, signal, timeoutMs });
    for (const result of results) byAbsolutePath.set(path.resolve(result.filePath), result);
  }

  const execution: NativeVitestLintResult["execution"] = [];
  for (const [filename, { owner, rules }] of files) {
    const file = absoluteFile(root, filename);
    if (rules.length === 0) continue;
    if (!byAbsolutePath.has(file)) throw new Error(`Oxlint did not confirm Vitest analysis for ${filename}.`);
    for (const rule of rules) execution.push({
      owner,
      executor: { provider: "oxlint", integration: "native", rule: rule.rule },
      ruleId: rule.code,
      status: "completed",
      scope: { kind: "file", paths: [filename], coverage: "observed",
        description: `Oxlint's native Vitest rule ${rule.rule} analyzed ${filename}.` },
    });
  }
  return { results: [...byAbsolutePath.values()], execution };
}
