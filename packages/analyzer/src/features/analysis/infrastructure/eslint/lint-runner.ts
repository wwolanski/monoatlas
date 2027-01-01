import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

import type { Executor } from "#src/features/analysis/domain/evidence-plan.types.js";
import {
  createExecutionRecord,
  repositoryScope,
} from "#src/features/analysis/domain/execution-evidence.js";
import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import { ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { lintDiagnostics } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.js";
import type { FileResult, Registry } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.types.js";
import { eslintSuppressionErrors, excludeSuppressedEslintEvidence } from "#src/features/analysis/infrastructure/eslint/result-integrity.js";
import {
  validateExtensionChecks,
} from "#src/features/analysis/infrastructure/extensions/extension-check.js";
import { diagnosticsSummary } from "#src/features/diagnostics/index.js";
import { isRuleEnabled, resolveRepositoryRoot } from "#src/features/repository/index.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { validateRuleConfiguration } from "#src/features/rules/validation.js";

import type { SpawnSyncOptionsWithStringEncoding } from "node:child_process";

const ESLINT_COMMAND_EXECUTOR = Object.freeze({ provider: "eslint", integration: "command", rule: "eslint" });

export function resolveEslintBin(): string {
  const require = createRequire(import.meta.url);
  try {
    return require.resolve("eslint/bin/eslint.js");
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ERR_PACKAGE_PATH_NOT_EXPORTED") throw error;
    const eslintEntry = require.resolve("eslint");
    return path.resolve(path.dirname(eslintEntry), "../bin/eslint.js");
  }
}

function resolveEslintConfig() {
  return createRequire(import.meta.url).resolve("@monoatlas/analyzer/eslint/config");
}

function resolveEvidenceFormatter(root: string) {
  const formatter = createRequire(import.meta.url).resolve("#src/features/analysis/infrastructure/eslint/evidence-formatter.js");
  const relative = path.relative(root, formatter).split(path.sep).join("/");
  return relative.startsWith(".") ? relative : `./${relative}`;
}

function normalizeExecutionRecords(records: ExecutionRecord[]) {
  if (!Array.isArray(records)) {
    throw new TypeError("ESLint evidence formatter must return an execution array");
  }
  return records.map((record) => {
    if (!record || typeof record !== "object" || !record.executor || !record.scope) {
      throw new TypeError("Invalid ESLint execution record");
    }
    return createExecutionRecord({
      executor: record.executor,
      ruleId: record.ruleId,
      status: record.status,
      scope: record.scope,
      error: record.error,
    });
  });
}

function fatalParserErrors(results: FileResult[]) {
  return results.flatMap((file) => (file.messages ?? [])
    .filter((message) => message.fatal === true)
    .map((message) => {
      const location = Number.isInteger(message.line)
        ? `:${message.line}${Number.isInteger(message.column) ? `:${message.column}` : ""}`
        : "";
      return `${file.filePath}${location}: ${message.message}`;
    }));
}

interface LintOptions {
  root?: string;
  eslintArgs?: readonly string[];
  maxOldSpaceSizeMb?: number | null;
  extensionChecks?: readonly unknown[];
  ruleControls?: Record<string, unknown>;
  execute?: (command: string, args: string[], options: SpawnSyncOptionsWithStringEncoding) =>
    { stdout: string; stderr?: string; status: number | null; signal?: string | null; error?: Error };
  write?: (message: string) => void;
  writeOutput?: (output: string, stream: "stderr") => void;
  environment?: NodeJS.ProcessEnv;
  registry?: Registry;
  includeOutput?: boolean;
  executors?: readonly Executor[];
}

function forwardedLintArgs(eslintArgs: readonly string[]) {
  const checksOnly = eslintArgs.includes("--checks-only");
  const eslintOnly = eslintArgs.includes("--eslint-only");
  if (checksOnly && eslintOnly) throw new Error("--checks-only and --eslint-only cannot be used together");
  const forwarded = eslintArgs.filter((argument) => !["--checks-only", "--eslint-only"].includes(argument));
  const flags = new Set(["--fix", "--fix-dry-run", "--cache", "--no-inline-config"]);
  const valuedOptions = new Set(["--fix-type", "--cache-location", "--cache-strategy"]);
  for (let index = 0; index < forwarded.length; index += 1) {
    const argument = forwarded[index];
    if (flags.has(argument)) continue;
    const equals = argument.indexOf("=");
    if (valuedOptions.has(equals === -1 ? argument : argument.slice(0, equals))) {
      if (equals !== -1 && argument.slice(equals + 1)) continue;
      if (equals === -1 && forwarded[index + 1] && !forwarded[index + 1].startsWith("-")) { index += 1; continue; }
    }
    throw new Error("MonoAtlas owns the ESLint configuration, scope, diagnostic format and failure policy; configure rules through .monoatlas. Only --fix, --fix-dry-run, --fix-type, --cache, --cache-location and --cache-strategy can be forwarded.");
  }
  return { checksOnly, eslintOnly, forwarded };
}

type CommandInspection = {
  found: ReturnType<typeof lintDiagnostics>;
  failure?: { stage: string; message: string };
  formatterExecution: ExecutionRecord[];
};

function inspectCommandResult({
  name, kind, result, root, registry, ruleControls, write,
}: {
  name: string;
  kind: string;
  result: ReturnType<NonNullable<LintOptions["execute"]>>;
  root: string;
  registry: Registry;
  ruleControls: Record<string, unknown>;
  write: NonNullable<LintOptions["write"]>;
}): CommandInspection {
  let found: ReturnType<typeof lintDiagnostics> = [];
  let failure: CommandInspection["failure"];
  let formatterExecution: ExecutionRecord[] = [];
  try {
    if (result.error) throw result.error;
    if (result.signal || result.status === null || (kind !== "eslint" && result.status > 1)) {
      throw new Error(result.stderr?.trim() || `${name} terminated (${result.signal ?? result.status})`);
    }
    let payload: unknown;
    try {
      payload = JSON.parse(result.stdout);
    } catch (error) {
      throw new Error(result.stderr?.trim() || (error instanceof Error ? error.message : String(error)), { cause: error });
    }
    let eslintResults: FileResult[] = [];
    if (kind !== "eslint") {
      const checker = payload as { notices?: string[]; errors?: {message: string}[] };
      for (const notice of checker.notices ?? []) write(notice);
      if (checker.errors?.length) throw new Error(checker.errors.map((error) => error.message).join("\n"));
    } else if (Array.isArray(payload)) {
      eslintResults = payload as FileResult[];
    } else {
      const formatter = payload as {results: FileResult[]; execution: ExecutionRecord[]};
      if (!Array.isArray(formatter?.results)) throw new TypeError("ESLint evidence formatter must return a results array");
      eslintResults = formatter.results;
      formatterExecution = normalizeExecutionRecords(formatter.execution);
      formatterExecution = excludeSuppressedEslintEvidence(eslintResults, formatterExecution, root);
    }
    const parserErrors = kind === "eslint" ? fatalParserErrors(eslintResults) : [];
    const businessResults = parserErrors.length
      ? eslintResults.map((file) => ({ ...file, messages: (file.messages ?? []).filter((message) => message.fatal !== true) }))
      : eslintResults;
    found = lintDiagnostics(kind === "eslint" ? businessResults : payload as Parameters<typeof lintDiagnostics>[0], {
      kind: kind === "eslint" ? "eslint" : name, root, registry, ruleControls,
    });
    const suppressedErrors = kind === "eslint" ? eslintSuppressionErrors(eslintResults, root) : [];
    const reportedError = kind === "eslint"
      ? businessResults.some((file) => file.messages.some((message) => message.severity === 2))
      : found.some((diagnostic) => diagnostic.severity === "error");
    failure = commandFailure({ name, kind, result, parserErrors, suppressedErrors, formatterExecution, reportedError });
  } catch (error) {
    failure = { stage: name, message: error instanceof Error ? error.message : String(error) };
  }
  return { found, failure, formatterExecution };
}

function commandFailure({ name, kind, result, parserErrors, suppressedErrors, formatterExecution, reportedError }: {
  name: string;
  kind: string;
  result: ReturnType<NonNullable<LintOptions["execute"]>>;
  parserErrors: string[];
  suppressedErrors: string[];
  formatterExecution: ExecutionRecord[];
  reportedError: boolean;
}) {
  if (parserErrors.length || suppressedErrors.length) return { stage: name, message: [...parserErrors, ...suppressedErrors].join("\n") };
  if (kind === "eslint" && formatterExecution.some((record) => record.status === "failed")) {
    const failed = formatterExecution.filter((record) => record.status === "failed");
    return { stage: name, message: failed.map((record) => `${record.ruleId ?? record.executor.rule}: ${typeof record.error === "object" ? record.error.message : record.error ?? "rule execution did not complete"}`).join("\n") };
  }
  if (kind === "eslint" && result.status !== null && result.status > 1) return { stage: name, message: result.stderr?.trim() || `eslint terminated (${result.status})` };
  if (result.status !== 0 && !reportedError) return { stage: name, message: result.stderr?.trim() || `${name} failed without error diagnostics (exit ${result.status})` };
  return undefined;
}

export function runLint({
  root = process.cwd(),
  eslintArgs = [],
  maxOldSpaceSizeMb = 1536,
  extensionChecks = [],
  ruleControls = {},
  execute = spawnSync,
  write = (message) => console.log(message),
  writeOutput = (output) => {
    if (!output) return;
    process.stdout.write(output);
  },
  environment = process.env,
  registry = lintMessageRegistry,
  includeOutput = false,
  executors = [ESLINT_COMMAND_EXECUTOR],
}: LintOptions = {}): {
  ok: boolean;
  results: { name: string; status: number; stdout?: string; stderr?: string; summary?: ReturnType<typeof diagnosticsSummary> }[];
  diagnostics: ReturnType<typeof lintDiagnostics>;
  errors: {stage: string; message: string}[];
  combinedSummary: ReturnType<typeof diagnosticsSummary>;
  execution: ExecutionRecord[];
} {
  validateRuleConfiguration(registry, ruleControls);
  const repositoryRoot = resolveRepositoryRoot(root);
  const { checksOnly, eslintOnly, forwarded: forwardedEslintArgs } = forwardedLintArgs(eslintArgs);
  const extensionChecker = createRequire(import.meta.url).resolve("#src/features/analysis/infrastructure/extensions/run-extension-check.mjs");
  const validatedExtensionChecks = validateExtensionChecks(extensionChecks);
  const commands = [
    {
      name: "eslint",
      kind: "eslint",
      args: [
        ...(maxOldSpaceSizeMb === null
          ? []
          : [`--max-old-space-size=${maxOldSpaceSizeMb}`]),
        resolveEslintBin(),
        ".",
        "--config",
        resolveEslintConfig(),
        "--format",
        resolveEvidenceFormatter(repositoryRoot),
        "--no-inline-config",
        ...forwardedEslintArgs,
      ],
    },
    ...validatedExtensionChecks
      .filter((check) => isRuleEnabled(ruleControls, check.ruleId))
      .map((check) => ({
        name: check.name,
        kind: "check",
        args: [extensionChecker, check.name, "--format=json"],
      })),
  ].filter(
    (command) =>
      (!checksOnly || command.kind === "check") &&
      (!eslintOnly || command.kind === "eslint"),
  );
  const results = [];
  const diagnostics = [];
  const errors = [];
  const execution = [];
  for (const command of commands) {
    write(`\n=== ${command.name} ===`);
    const commandEnvironment = command.kind === "eslint"
      ? { ...environment, [ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE]: "1" }
      : environment;
    const result = execute(process.execPath, command.args, {
      cwd: repositoryRoot,
      encoding: "utf8",
      env: commandEnvironment,
      maxBuffer: 16 * 1024 * 1024,
      stdio: ["inherit", "pipe", "pipe"],
    });
    writeOutput(result.stderr ?? "", "stderr");
    const { found, failure, formatterExecution } = inspectCommandResult({ name: command.name, kind: command.kind, result,
      root: repositoryRoot, registry, ruleControls, write });
    if (failure) errors.push(failure);
    diagnostics.push(...found);
    execution.push(...formatterExecution);
    const summary = diagnosticsSummary(found);
    results.push({
      name: command.name,
      status: failure || summary.errors ? 1 : 0,
      ...(includeOutput ? { stdout: result.stdout ?? "", stderr: result.stderr ?? "", summary } : {}),
    });
    const linkedExecutors = [
      ...executors,
      ...Object.values(registry)
        .flatMap((definitions) => Object.values(definitions))
        .flatMap((definition) => definition.executors ?? []),
    ].filter((candidate) => candidate.rule === command.name);
    const uniqueExecutors = new Map(linkedExecutors.map((candidate) => [
      JSON.stringify({
        provider: candidate.provider,
        integration: candidate.integration,
        rule: candidate.rule,
      }),
      { provider: candidate.provider, integration: candidate.integration, rule: candidate.rule },
    ]));
    for (const executor of uniqueExecutors.values()) {
      execution.push(createExecutionRecord({
        executor,
        status: failure ? "failed" : "completed",
        scope: repositoryScope(`${command.name} command outcome only; per-rule and per-path coverage is unknown.`),
        ...(failure ? { error: failure.message } : {}),
      }));
    }
  }
  return {
    ok: errors.length === 0 && diagnostics.every((diagnostic) => diagnostic.severity !== "error"),
    results,
    diagnostics,
    errors,
    combinedSummary: diagnosticsSummary(diagnostics),
    execution,
  };
}
