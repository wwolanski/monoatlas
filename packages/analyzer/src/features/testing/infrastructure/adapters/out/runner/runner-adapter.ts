import crypto from "node:crypto";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

import { observeRepositorySelection } from "#src/features/repository/selection.js";
import type { RunnerOptions, RunnerFingerprint, RunnerSuite, RunnerVariant, TestRunnerPort } from "#src/features/testing/application/ports/out/types/test-runner-port.js";
import type { TestBudgetDecision } from "#src/features/testing/domain/test-budget.types.js";
import type { VitestExecutionProfileEvidence } from "#src/features/testing/domain/test-evidence.types.js";
import { diffTestingInputs } from "#src/features/testing/domain/testing-input-diff.js";
import {
  TEST_BRIDGE_API_VERSION, createRunReport, failedPreflight, fingerprintInputs,
  matchesSuiteFile, normalizedShard, prepareInvocation, testRunScope
} from "#src/features/testing/infrastructure/runner/contract.js";
import type { RunnerAttempt, RunnerCase, RunnerCoverage, RunnerError, RunnerIdentity, RunReport, RunReportInput } from "#src/features/testing/infrastructure/runner/contract.types.js";
import { normalizeIstanbulCoverage, normalizeV8Coverage } from "#src/features/testing/infrastructure/runner/coverage.js";
import type { IstanbulFile } from "#src/features/testing/infrastructure/runner/coverage.types.js";
import { controlledWorkerLimit, executionBudgetContext, executionBudgetReceipt, executionSummary, markExecutionLimitsApplied, nodeTestOptions, vitestLimitArgs } from "#src/features/testing/infrastructure/runner/execution-budget.js";
import { startSuiteLifecycle, stopSuiteLifecycle } from "#src/features/testing/infrastructure/runner/lifecycle.js";
import { parsePlaywrightOutput, playwrightReport } from "#src/features/testing/infrastructure/runner/playwright-report.js";
import { packageBinary, resolvePackage, runProcess, temporaryDirectory } from "#src/features/testing/infrastructure/runner/process.js";
import type { ProcessResult } from "#src/features/testing/infrastructure/runner/process.types.js";
import { analyzerAdapterVersion, processError, readJson, selectors, validateDeclaredVersion, vitestReporterAttempts, writeJson } from "#src/features/testing/infrastructure/runner/runner-adapter-utils.js";
import { isRecord, isString, isNumber, isBoolean, isOptionalValue, isArrayOf, isVitestAttempt } from "#src/features/testing/infrastructure/runner/runner-report-validation.js";
import { nodeCoverageInput, testingRuntimeInputs } from "#src/features/testing/infrastructure/runner/runtime-inputs.js";
import { validateVitestExecutionProfileSidecar } from "#src/features/testing/infrastructure/runner/vitest-execution-profile.js";
import { collectVitestCases, vitestRunArgs, vitestReportErrors, vitestProfileEnricher } from "#src/features/testing/infrastructure/runner/vitest-report.js";
import type { VitestReport, VitestAttempt } from "#src/features/testing/infrastructure/runner/vitest-report.types.js";
import { prepareVitestRuntimeObservation } from "#src/features/testing/infrastructure/runner/vitest-runtime-observation.js";

type Mode = "discover" | "run";
type Runner = { version: string | null; id?: string; manifest?: string };
type RunProcess = RunReportInput["processResult"] & Partial<ProcessResult>;
interface Context extends RunnerOptions {
  cwd: string;
  variant: RunnerVariant;
  executionPolicy: RunnerOptions["executionPolicy"] | null;
  v3ExecutionPolicy: boolean;
  budgetDecision: TestBudgetDecision;
  executionLimitations: string[];
  appliedExecutionLimits?: { maxWorkers: number | null; maxConcurrency: number | null };
  selectedFiles?: string[];
  fingerprint?: RunnerFingerprint;
  observedFingerprint?: RunnerFingerprint;
  environmentLimitations: string[];
  measure: NonNullable<RunnerOptions["measure"]>;
}
interface NativeReport {
  cases: RunnerCase[];
  attempts: RunnerAttempt[];
  selectedFiles: string[];
  errors: RunnerError[];
  coverage?: Record<string, IstanbulFile> | null;
  executionProfile?: VitestExecutionProfileEvidence | null;
  executionProfiles?: readonly VitestExecutionProfileEvidence[];
}
interface ReportData extends Omit<NativeReport, "coverage"> {
  coverage?: RunnerCoverage;
  discovery: RunReportInput["discovery"];
  focused?: boolean | null;
  retryPolicy?: RunReportInput["retryPolicy"];
  limitations?: string[];
  tool?: RunnerIdentity | null;
}
interface NodeReport extends NativeReport {
  stdout?: string; stderr?: string; outputByFile?: unknown;
  cases: (RunnerCase & { _retryIdentityStable?: boolean })[];
  attempts: (RunnerAttempt & { _retryable?: boolean; _retryIdentityStable?: boolean })[];
  retryIdentityStable?: boolean;
}
interface BridgeRequest {
  runId: string; operation: Mode; scope: ReturnType<typeof testRunScope>; fingerprint: RunnerFingerprint;
}
interface BridgeReport {
  apiVersion: string; runId: string; scope: unknown; tool: RunnerIdentity; fingerprint: RunnerFingerprint;
  discovery: RunReportInput["discovery"]; attempts: RunnerAttempt[]; errors?: RunnerError[];
  execution: { status: ProcessResult["status"] }; coverage?: RunnerCoverage;
}


async function fingerprintSuite(context: Context, runner: Runner, selectedFiles: readonly string[] = []) {
  const inputs = [...(context.suite.fingerprintInputs ?? []),
    ...(runner?.manifest ? [path.relative(context.root, runner.manifest)] : [])];
  const selection = observeRepositorySelection(context.root);
  const observed = await fingerprintInputs(context.root, { ...context.suite, fingerprintInputs: inputs }, selectedFiles, selection);
  if (runner.id === "node-test" && context.suite.coverage?.mode !== "none") observed.inputs.push(await nodeCoverageInput());
  const environmentInputs = Object.entries(context.suite.environmentVariables ?? {}).sort(([left], [right]) => left.localeCompare(right))
    .map(([name, declaration]) => {
      const value = process.env[name];
      if (value === undefined) return { path: `env:${name}`, status: "missing", classification: declaration.classification };
      if (declaration.classification === "secret") return { path: `env:${name}`, status: "secret-present", classification: "secret" };
      return { path: `env:${name}`, sha256: crypto.createHash("sha256").update(value).digest("hex"), classification: declaration.classification };
    });
  observed.inputs.push({ path: "repository:selection", sha256: selection.digest,
    status: selection.status === "unavailable" ? "unavailable" : context.suite.respectGitignore === false ? "disabled" : selection.status },
    ...await testingRuntimeInputs(), ...environmentInputs);
  observed.inputs.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
  observed.value = crypto.createHash("sha256").update(JSON.stringify(observed.inputs)).digest("hex");
  return observed;
}

function hasVitestProfilePolicy(context: Context) {
  return context.vitestPolicy != null || context.executionPolicy !== null;
}

async function invokeVitest(context: Context, mode: Mode) {
  const packageInfo = packageBinary(context.cwd, "vitest", "vitest");
  validateDeclaredVersion(context.suite, packageInfo.version);
  const directory = await temporaryDirectory("monoatlas-vitest-");
  try {
    const coverageDirectory = path.join(directory, "coverage");
    await fs.mkdir(coverageDirectory, { recursive: true });
    const output = path.join(directory, "report.json");
    const attemptsOutput = path.join(directory, "attempts.jsonl");
    const shard = shardString(context.variant);
    const executionProfileActive = mode === "run" && hasVitestProfilePolicy(context);
    const profileSchemaVersion = context.v3ExecutionPolicy ? 2 : 1;
    const executionProfileOutput = path.join(directory, "execution-profile.json");
    const profileRunId = executionProfileActive ? crypto.randomUUID() : undefined;
    const adapterVersion = executionProfileActive ? await analyzerAdapterVersion() : null;
    const runtimeObservation = executionProfileActive && profileSchemaVersion === 2 && context.executionPolicy?.environmentProof === "module"
      ? await prepareVitestRuntimeObservation(directory, context.cwd,
        context.suite.config ? path.resolve(context.root, context.suite.config) : undefined)
      : null;
    const args = vitestRunArgs(context, mode, packageInfo.args, output, coverageDirectory, runtimeObservation?.configPath);
    // Bind the profile to the full receipt. The adapter separately compares the
    // selected runner inputs before and after the invocation.
    const profileContext = executionProfileActive ? {
      schemaVersion: profileSchemaVersion,
      runId: profileRunId!,
      suiteId: context.suite.id,
      variantId: context.variant.id ?? "default",
      shard,
      root: context.root,
      inputFingerprint: context.fingerprint?.value ?? null,
      runnerVersion: packageInfo.version ?? null,
      adapterVersion,
      ...(profileSchemaVersion === 2 ? { declaredEnvironment: context.suite.environment ?? null } : {}),
    } : undefined;
    // A Vitest worker can itself start another suite. Never inherit its parent's report destinations.
    const environment = { ...process.env };
    delete environment.MONOATLAS_VITEST_PROFILE_REPORT;
    delete environment.MONOATLAS_VITEST_PROFILE_CONTEXT;
    delete environment.MONOATLAS_VITEST_ATTEMPT_REPORT;
    delete environment.MONOATLAS_VITEST_ENVIRONMENT_OBSERVATION;
    markExecutionLimitsApplied(context);
    const result = await runProcess({ executable: packageInfo.executable, cwd: context.cwd,
      args, signal: context.signal,
      timeoutMs: context.suite.timeoutMs,
      ...(profileRunId ? { runId: profileRunId } : {}),
      env: { ...environment, CI: process.env.CI ?? "1",
        ...(mode === "run" ? { MONOATLAS_VITEST_ATTEMPT_REPORT: attemptsOutput } : {}),
        ...(profileContext ? {
          MONOATLAS_VITEST_PROFILE_REPORT: executionProfileOutput,
          MONOATLAS_VITEST_PROFILE_CONTEXT: JSON.stringify(profileContext),
          ...(runtimeObservation ? { MONOATLAS_VITEST_ENVIRONMENT_OBSERVATION: runtimeObservation.observationPath } : {}),
        } : {}) },
    });
    const raw = await readJson<VitestReport>(output).catch(() => null);
    const reportedCases: VitestAttempt[] = mode === "run" ? (await fs.readFile(attemptsOutput, "utf8").catch(() => ""))
      .split(/\r?\n/).filter(Boolean).map((line) => {
        const value: unknown = JSON.parse(line);
        if (!isVitestAttempt(value)) throw new TypeError("Vitest attempt reporter returned an invalid case.");
        return value;
      }) : [];
    let executionProfile: VitestExecutionProfileEvidence | null = null;
    let executionProfiles: readonly VitestExecutionProfileEvidence[] | undefined;
    const profileErrors: RunnerError[] = [];
    if (executionProfileActive) {
      try {
        const sidecar = await readJson<unknown>(executionProfileOutput);
        const adapterProfiles = validateVitestExecutionProfileSidecar(sidecar, {
          schemaVersion: profileSchemaVersion,
          identity: {
            runId: profileRunId!, suiteId: context.suite.id, variantId: context.variant.id ?? "default",
            shard, projectId: typeof context.variant.project === "string" ? context.variant.project : null,
          },
          inputFingerprint: context.fingerprint?.value ?? null,
          runnerVersion: packageInfo.version ?? null,
          adapterVersion,
          root: context.root,
          ...(typeof context.variant.project === "string" ? { selectedProjectId: context.variant.project } : {}),
          testFiles: raw?.testResults?.map(({ name }) => path.resolve(context.cwd, name)) ?? [],
          reportedProjects: [...new Set(reportedCases.map(({ project }) => typeof project === "string" && project.length > 0 ? project : null))],
        });
        executionProfiles = adapterProfiles.records;
        executionProfile = adapterProfiles.records.length === 1 ? adapterProfiles.records[0] : null;
      } catch (error) {
        profileErrors.push({ code: "TEST_VITEST_PROFILE_PROTOCOL", phase: "protocol",
          message: `Vitest execution profile sidecar is missing or invalid: ${error instanceof Error ? error.message : String(error)}.` });
      }
    }
    const { cases, attempts, selectedFiles } = collectVitestCases(reportedCases, raw, context);
    const reportErrors = vitestReportErrors(raw, result, context, mode, attempts, reportedCases, profileErrors);
    let coverage: Record<string, IstanbulFile> | null = null;
    if (mode === "run" && context.suite.coverage?.mode !== "none") {
      try { coverage = await readJson<Record<string, IstanbulFile>>(path.join(coverageDirectory, "coverage-final.json")); } catch { /* explicit missing report */ }
    }
    const enrichProfile = vitestProfileEnricher(result, cases, attempts);
    const enrichedProfiles = executionProfiles?.map(enrichProfile);
    const enrichedProfile = enrichedProfiles
      ? enrichedProfiles.length === 1 ? enrichedProfiles[0] : null
      : executionProfile ? enrichProfile(executionProfile) : executionProfile;
    const report = { selectedFiles: [...new Set(selectedFiles)], cases, attempts, errors: reportErrors,
      focused: null, retryPolicy: { declared: context.suite.retryPolicy?.retries ?? 0,
        observed: attempts.reduce((maximum, attempt) => Math.max(maximum, attempt.attempt - 1), 0) },
      ...(executionProfileActive ? { executionProfile: enrichedProfile, executionProfiles: enrichedProfiles } : {}), coverage };
    return { packageInfo, directory, result, report };
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true });
    throw error;
  }
}

async function invokeVitestList(context: Context, mode: Mode) {
  const pkg = packageBinary(context.cwd, "vitest", "vitest");
  validateDeclaredVersion(context.suite, pkg.version);
  const args = [...pkg.args, "list", "--json"];
  // Vitest 5's static parser cannot see dynamic registrations such as RuleTester.run.
  // A run needs only the file list. Explicit discovery collects cases through Vitest.
  const nativeList = pkg.version?.startsWith("5.") === true;
  const filesOnly = nativeList && mode === "run";
  if (nativeList) args.push(filesOnly ? "--filesOnly" : "--staticParse=false");
  if (context.suite.config) args.push("--config", path.resolve(context.root, context.suite.config));
  if (context.variant.project) args.push("--project", context.variant.project);
  const shard = shardString(context.variant);
  if (shard && shard !== "default") args.push("--shard", shard);
  args.push(...vitestLimitArgs(context));
  markExecutionLimitsApplied(context);
  const result = await runProcess({ executable: pkg.executable, args, cwd: context.cwd, signal: context.signal,
    timeoutMs: context.suite.timeoutMs, env: { ...process.env, CI: process.env.CI ?? "1" } });
  let report = null;
  try {
    const listed: unknown = JSON.parse(result.stdout);
    if (!Array.isArray(listed)) throw new TypeError("Vitest list JSON must be an array.");
    if (!listed.length) throw new Error(`No tests were listed for config ${context.suite.config ?? "<default>"}. argv: ${JSON.stringify(args)}; stderr: ${result.stderr}`);
    const entries = listed.map((entry: unknown) => {
      if (!isRecord(entry) || !isString(entry.file) || !entry.file || (!filesOnly && !isString(entry.name))) {
        throw new TypeError("Vitest list returned an invalid file or case.");
      }
      return { file: entry.file, name: isString(entry.name) ? entry.name : "" };
    });
    const selectedFiles = [...new Set(entries.map(({ file }) => path.resolve(context.cwd, file)))];
    const seen = new Map<string, number>();
    const cases = filesOnly ? [] : entries.map(({ file, name }) => {
      const absolute = path.resolve(context.cwd, file);
      const relative = path.relative(context.root, absolute).split(path.sep).join("/");
      const key = `${relative}\0${name}`;
      const occurrence = (seen.get(key) ?? 0) + 1;
      seen.set(key, occurrence);
      const id = crypto.createHash("sha256").update(`${key}\0${occurrence}`).digest("hex").slice(0, 24);
      return { id, file: absolute, title: name, project: context.variant.project ?? null, expectedStatus: "passed" };
    });
    report = { selectedFiles, cases, attempts: [], errors: [], focused: null,
      retryPolicy: { declared: context.suite.retryPolicy?.retries ?? 0, observed: 0 } };
  } catch (error) {
    report = { selectedFiles: [], cases: [], attempts: [], errors: [{ phase: "collection", message: `Vitest list did not return valid JSON: ${error instanceof Error ? error.message : String(error)}; output: ${(result.stderr.trim() || result.stdout.trim()).slice(0, 1200)}` }] };
  }
  return { packageInfo: pkg, result, report };
}

async function normalizeVitestReport(report: NativeReport, context: Context, mode: Mode, fingerprint: RunnerFingerprint) {
  const relative = (file: string) => path.relative(context.root, path.resolve(context.cwd, file)).split(path.sep).join("/");
  const selectedFiles = (report?.selectedFiles ?? []).map(relative).filter((file) => matchesSuiteFile(file, context.suite.files));
  const cases = (report?.cases ?? []).filter((test) => selectedFiles.includes(relative(test.file)))
    .map((test) => ({ ...test, file: relative(test.file) }));
  const attempts = vitestReporterAttempts(report?.attempts ?? []).map((item) => ({ ...item, file: relative(item.file) }));
  const errors = (report?.errors ?? []).map((error) => ({ ...error,
    code: error.code ?? (error.phase === "collection" ? "TEST_COLLECTION_ERROR" : "TEST_EXECUTION_ERROR") }));
  if ((report?.selectedFiles?.length ?? 0) > 0 && selectedFiles.length === 0) errors.push({ code: "TEST_FILE_SCOPE_MISMATCH", phase: "collection",
    message: `Vitest selected files outside the declared selectors: ${JSON.stringify(report.selectedFiles)}; selectors: ${JSON.stringify(context.suite.files)}.` });
  return { selectedFiles, cases, attempts, errors, focused: cases.some(({ focused }) => focused === true),
    retryPolicy: { declared: context.suite.retryPolicy?.retries ?? 0, observed: attempts.reduce((maximum, attempt) => Math.max(maximum, attempt.attempt - 1), 0) },
    discovery: { level: mode === "discover" ? "cases" : "dynamic", expectedFiles: context.suite.expectedFiles ?? [], selectedFiles, cases },
    ...(report?.executionProfile === undefined ? {} : { executionProfile: report.executionProfile }),
    ...(report?.executionProfiles === undefined ? {} : { executionProfiles: report.executionProfiles }),
    coverage: mode === "run" && context.suite.coverage?.mode !== "none"
      ? await normalizeIstanbulCoverage(report?.coverage, context.root, fingerprint)
      : { status: "unavailable", reason: mode === "discover" ? "Coverage is collected during execution." : "Coverage is disabled by suite declaration." },
  };
}

function validNodeReport(raw: unknown): raw is NodeReport {
  if (!isRecord(raw)) return false;
  const validCase = (item: unknown) => isRecord(item) && isString(item.id) && isString(item.file) && isString(item.title)
    && isOptionalValue(item.project, (value) => value === null || isString(value)) && isOptionalValue(item.expectedStatus, isString)
    && isOptionalValue(item._retryIdentityStable, isBoolean);
  const validAttempt = (item: unknown) => isRecord(item) && isString(item.caseId) && isNumber(item.attempt)
    && Number.isInteger(item.attempt) && item.attempt > 0 && isString(item.file) && isString(item.title)
    && isString(item.status) && ["passed", "failed", "skipped", "todo", "expected-failure", "interrupted"].includes(item.status)
    && isOptionalValue(item._retryable, isBoolean) && isOptionalValue(item._retryIdentityStable, isBoolean);
  const validError = (item: unknown) => isRecord(item) && isString(item.phase) && isString(item.message);
  return isArrayOf(raw.selectedFiles, isString) && isArrayOf(raw.cases, validCase) && isArrayOf(raw.attempts, validAttempt)
    && isArrayOf(raw.errors, validError) && isOptionalValue(raw.stdout, isString) && isOptionalValue(raw.stderr, isString)
    && isOptionalValue(raw.retryIdentityStable, isBoolean);
}

function recordNodeAttempts({ runCases, raw, cases, errors, limitations, attempts, attemptCounts, context, suiteAttempt, result }: {
  runCases: NodeReport["cases"]; raw: NodeReport; cases: Map<string, RunnerCase>; errors: RunnerError[]; limitations: string[];
  attempts: RunnerAttempt[]; attemptCounts: Map<string, number>; context: Context; suiteAttempt: number; result: ProcessResult;
}) {
  for (const item of runCases) {
    const publicCase = { ...item };
    delete publicCase._retryIdentityStable;
    const existing = cases.get(publicCase.id);
    if (existing && (existing.file !== publicCase.file || existing.title !== publicCase.title || existing.expectedStatus !== publicCase.expectedStatus)) {
      errors.push({ code: "TEST_NODE_RETRY_CASE_SET_CHANGED", phase: "protocol",
        message: `Node case ${publicCase.id} changed its identity metadata between whole-suite attempts.` });
      limitations.push("Node whole-suite retry stopped because a test case identity mapped to different metadata. The report keeps the actual attempts but does not join them as one case.");
    }
    cases.set(publicCase.id, publicCase);
  }
  for (const item of raw.attempts) {
    const number = (attemptCounts.get(item.caseId) ?? 0) + 1;
    attemptCounts.set(item.caseId, number);
    const publicAttempt = { ...item };
    delete publicAttempt._retryIdentityStable;
    delete publicAttempt._retryable;
    attempts.push({ ...publicAttempt, file: path.resolve(context.cwd, item.file), attempt: number,
      suiteAttempt, runnerRunId: result.runId });
  }
  errors.push(...raw.errors);
}

function nodeRetryDecision({ raw, expectedCaseIds, expectedFiles, runCaseIds, runFiles, errors, limitations, context, suiteAttempt, remainingMs }: {
  raw: NodeReport; expectedCaseIds: string[] | null; expectedFiles: string[] | null; runCaseIds: string[]; runFiles: string[];
  errors: RunnerError[]; limitations: string[]; context: Context; suiteAttempt: number; remainingMs: () => number;
}): "stop" | "error" | "cancelled" | "timeout" | null {
      const finalCaseAttempts = new Map<string, NodeReport["attempts"][number]>();
      for (const attempt of raw.attempts) finalCaseAttempts.set(attempt.caseId, attempt);
      const failed = [...finalCaseAttempts.values()].filter(({ status }) => status === "failed");
      if (!failed.length) return "stop";
      if (expectedCaseIds === null || JSON.stringify(runCaseIds) !== JSON.stringify(expectedCaseIds) ||
          JSON.stringify(runFiles) !== JSON.stringify(expectedFiles)) {
    return "error";
  }
  if (raw.retryIdentityStable !== true || failed.some(({ _retryable }) => _retryable !== true)) {
    errors.push({ code: "TEST_NODE_RETRY_IDENTITY_UNAVAILABLE", phase: "protocol",
      message: raw.retryIdentityStable !== true
        ? "Node did not provide stable file, source location and full test identity for every case; the failed suite was not retried."
        : "Node reported a failed case that is not an explicitly classified test-code failure; the suite was not retried." });
    limitations.push("No retry was started because MonoAtlas could not safely map every failed Node case to a stable, retryable test identity.");
    return "error";
  }
  if (context.signal?.aborted) {
    limitations.push(`Node retry was cancelled before suite attempt ${suiteAttempt + 1} began; no additional process was started.`);
    return "cancelled";
  }
  if (remainingMs() < 1) {
    limitations.push(`The total Node suite timeout expired before suite attempt ${suiteAttempt + 1} began; no additional process was started.`);
    return "timeout";
  }
  return null;
}

function missingNodeReport(result: ProcessResult, suiteAttempt: number, attempts: RunnerAttempt[], errors: RunnerError[], limitations: string[]): ProcessResult["status"] {

  if (result.status === "timeout" || result.status === "cancelled") {
    limitations.push(`Node reporter did not flush suite attempt ${suiteAttempt} (${result.runId}); in-flight case events from this interrupted process may be unavailable. No further retry was started.`);
  }
  if (attempts.length) errors.push({ code: "TEST_NODE_REPORT_MISSING", phase: "protocol",
    message: `Node reporter did not write a complete report for suite attempt ${suiteAttempt}.` });

  if (result.status === "completed") errors.push({ code: "TEST_NODE_REPORT_MISSING", phase: "protocol",
    message: `Node reporter did not write a complete report for suite attempt ${suiteAttempt}.` });
  return result.status === "completed" ? "error" : result.status;
}

function nodeRunnerArgs(context: Context, mode: Mode) {
  const args = ["--test", `--test-reporter=${createRequire(import.meta.url).resolve("#src/features/testing/infrastructure/runner/node-reporter.js")}`, "--test-reporter-destination=stdout"];
  if (process.allowedNodeEnvironmentFlags.has("--experimental-transform-types")) args.push("--no-experimental-transform-types");
  if (mode === "discover") args.push("--test-name-pattern=^(?!)$");
  const shard = shardString(context.variant);
  if (shard && shard !== "default") args.push(`--test-shard=${shard}`);
  args.push(...nodeTestOptions(context), ...(context.selectedFiles ?? selectors(context.suite, context.root, context.cwd)));

  return args;
}

function nodeFinalResult(terminalStatus: ProcessResult["status"] | null, lastResult: ProcessResult | null, firstResult: ProcessResult | null,
  context: Context, interruptedResult: (status: ProcessResult["status"]) => ProcessResult) {
  let result = terminalStatus ? interruptedResult(terminalStatus) : lastResult;
    if (!result) result = interruptedResult(context.signal?.aborted ? "cancelled" : "timeout");
    else result = { ...result, runId: firstResult?.runId ?? result.runId,
      startedAt: firstResult?.startedAt ?? result.startedAt,
      finishedAt: lastResult?.finishedAt ?? result.finishedAt,
      ...(terminalStatus ? { status: terminalStatus } : {}) };

  return result;
}

async function invokeNode(context: Context, mode: Mode) {
  const retries = mode === "run" ? context.suite.retryPolicy?.retries ?? 0 : 0;
  if (retries > 0 && (context.suite.nodeOptions ?? []).some((option) => typeof option === "string" &&
    (option === "--test-rerun-failures" || option.startsWith("--test-rerun-failures=")))) {
    throw Object.assign(new Error("MonoAtlas whole-suite retries cannot be combined with Node --test-rerun-failures."),
      { code: "TEST_RETRY_UNSUPPORTED" });
  }
  const args = nodeRunnerArgs(context, mode);

  const directory = await temporaryDirectory("monoatlas-node-test-");
  const v8Directory = path.join(directory, "v8-coverage");
  const collectCoverage = mode === "run" && context.suite.coverage?.mode !== "none";
  const deadline = process.hrtime.bigint() + BigInt(context.suite.timeoutMs) * 1_000_000n;
  const startedAt = new Date().toISOString();
  const cases = new Map<string, RunnerCase>();
  const attempts: RunnerAttempt[] = [];
  const selectedFiles = new Set<string>();
  const errors: RunnerError[] = [];
  const limitations: string[] = [];
  const attemptCounts = new Map<string, number>();
  let expectedCaseIds: string[] | null = null;
  let expectedFiles: string[] | null = null;
  let firstResult: ProcessResult | null = null;
  let lastResult: ProcessResult | null = null;
  let terminalStatus: ProcessResult["status"] | null = null;
  let runCount = 0;
  let retryIdentityStable = true;
  let returned = false;

  const remainingMs = () => Math.ceil(Number(deadline - process.hrtime.bigint()) / 1_000_000);
  const interruptedResult = (status: ProcessResult["status"]) => ({
    ...(lastResult ?? {}),
    runId: firstResult?.runId ?? crypto.randomUUID(),
    status,
    exitCode: lastResult?.exitCode ?? null,
    startedAt: firstResult?.startedAt ?? startedAt,
    finishedAt: new Date().toISOString(),
    stdout: lastResult?.stdout ?? "",
    stderr: lastResult?.stderr ?? "",
  });
  try {
    if (collectCoverage) await fs.mkdir(v8Directory, { recursive: true });
    while (runCount <= retries) {
      if (context.signal?.aborted) { terminalStatus = "cancelled"; break; }
      const timeoutMs = remainingMs();
      if (timeoutMs < 1) { terminalStatus = "timeout"; break; }

      const suiteAttempt = runCount + 1;
      const reportPath = path.join(directory, `events-${suiteAttempt}.json`);
      markExecutionLimitsApplied(context);
      const result = await runProcess({ executable: process.execPath, args, cwd: context.cwd, signal: context.signal,
        timeoutMs, env: { ...process.env, MONOATLAS_NODE_REPORT: reportPath,
          ...(collectCoverage ? { NODE_V8_COVERAGE: v8Directory } : {}) } });
      firstResult ??= result;
      lastResult = result;
      runCount += 1;

      const value = await readJson<unknown>(reportPath).catch(() => null);
      if (value === null) {
        terminalStatus = missingNodeReport(result, suiteAttempt, attempts, errors, limitations);
        break;
      }
      if (!validNodeReport(value)) {
        errors.push({ code: "TEST_NODE_REPORT_INVALID", phase: "protocol",
          message: `Node reporter produced an invalid report for suite attempt ${suiteAttempt}.` });
        terminalStatus = "error";
        break;
      }
      const raw = value;
      if (raw) {
        result.stdout = `${result.stdout ?? ""}${raw.stdout ?? ""}`;
        result.stderr = `${result.stderr ?? ""}${raw.stderr ?? ""}`;
        delete raw.stdout;
        delete raw.stderr;
        delete raw.outputByFile;
      }
      const runFiles = raw.selectedFiles.map((file) => path.resolve(context.cwd, file)).sort();
      const runCases = raw.cases.map((item) => ({ ...item, file: path.resolve(context.cwd, item.file) }));
      const runCaseIds = runCases.map(({ id }) => id).sort();
      const attemptIds = new Set(runCaseIds);
      if (runCases.length !== attemptIds.size || raw.attempts.some(({ caseId }) => !attemptIds.has(caseId))) {
        errors.push({ code: "TEST_NODE_REPORT_INVALID", phase: "protocol",
          message: `Node reporter returned duplicate case IDs or an attempt without a matching case in suite attempt ${suiteAttempt}.` });
        terminalStatus = "error";
        break;
      }

      if (expectedCaseIds === null) {
        expectedCaseIds = runCaseIds;
        expectedFiles = runFiles;
      } else if (JSON.stringify(runCaseIds) !== JSON.stringify(expectedCaseIds) || JSON.stringify(runFiles) !== JSON.stringify(expectedFiles)) {
        errors.push({ code: "TEST_NODE_RETRY_CASE_SET_CHANGED", phase: "protocol",
          message: `Node selected files or test case identities changed between whole-suite attempts ${suiteAttempt - 1} and ${suiteAttempt}.` });
        limitations.push("Node whole-suite retry stopped because the selected files or case set changed. Actual reported attempts are retained, but changing dynamic discovery cannot be mapped to the earlier run safely.");
      }

      retryIdentityStable &&= raw.retryIdentityStable === true;
      for (const file of runFiles) selectedFiles.add(file);
      recordNodeAttempts({ runCases, raw, cases, errors, limitations, attempts, attemptCounts, context, suiteAttempt, result });

      if (result.status !== "completed") {
        if (result.status === "timeout" || result.status === "cancelled") {
          limitations.push(`Node suite attempt ${suiteAttempt} ended with ${result.status}; no further retry was started.`);
        }
        terminalStatus = result.status;
        break;
      }
      if (errors.length) { terminalStatus = "error"; break; }
      if (runCount > retries) break;

      const retryDecision = nodeRetryDecision({ raw, expectedCaseIds, expectedFiles, runCaseIds, runFiles, errors, limitations, context, suiteAttempt, remainingMs });
      if (retryDecision) {
        if (retryDecision !== "stop") terminalStatus = retryDecision;
        break;
      }

    }

    const result = nodeFinalResult(terminalStatus, lastResult, firstResult, context, interruptedResult);

    const report = selectedFiles.size || cases.size || attempts.length || errors.length
      ? { selectedFiles: [...selectedFiles].sort(), cases: [...cases.values()], attempts, errors, retryIdentityStable }
      : null;
    let coverage: RunnerCoverage = mode === "discover" ? { status: "unavailable", reason: "Coverage is collected during execution." }
      : { status: "unavailable", reason: "Coverage is disabled by suite declaration." };
    if (collectCoverage) {
      // Keep one directory for every native CLI process so V8 files from all
      // whole-suite attempts are normalized together.
      coverage = await normalizeV8Coverage(v8Directory, context.root, context.suite, context.fingerprint ?? null);
    }
    returned = true;
    return { result, report, coverage, directory, limitations };
  } finally {
    if (!returned) await fs.rm(directory, { recursive: true, force: true });
  }
}

function shardString(variant: RunnerVariant) {
  const value = normalizedShard(variant);
  if (value !== "default" && !/^[1-9]\d*\/[1-9]\d*$/.test(value)) throw new TypeError(`Unsupported shard selector: ${value}. Expected N/M or default.`);
  return value;
}

async function invokePlaywright(context: Context, mode: Mode) {
  const pkg = packageBinary(context.cwd, "@playwright/test", "playwright");
  validateDeclaredVersion(context.suite, pkg.version);
  // File filters are regular expressions. Place them before variadic options:
  // Playwright reserves arguments after -- for the tests themselves.
  const fileFilters = mode === "discover" ? [] : (context.selectedFiles ?? selectors(context.suite, context.root, context.cwd))
    .map((file) => `^${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
  const args = [...pkg.args, "test", ...fileFilters, "--reporter=json"];
  if (context.suite.config) args.push("--config", path.resolve(context.root, context.suite.config));
  if (mode === "discover") args.push("--list");
  args.push("--forbid-only");
  if (mode === "run") args.push(`--retries=${context.suite.retryPolicy?.retries ?? 0}`);
  if (context.variant.project) args.push("--project", context.variant.project);
  const shard = shardString(context.variant);
  if (shard && shard !== "default") args.push("--shard", shard);
  const maxWorkers = controlledWorkerLimit(context);
  if (maxWorkers !== null) args.push(`--workers=${maxWorkers}`);
  markExecutionLimitsApplied(context);
  const result = await runProcess({ executable: pkg.executable, args, cwd: context.cwd, signal: context.signal,
    timeoutMs: context.suite.timeoutMs, env: { ...process.env, CI: process.env.CI ?? "1" } });
  const report = parsePlaywrightOutput(result.stdout, result.stderr, context, mode);
  return { packageInfo: pkg, result, report };
}

function validateBridgeAttempts(report: BridgeReport, request: BridgeRequest, suite: RunnerSuite,
  ids: Set<string>, casesById: Map<string, RunnerCase>) {
  const outcomes = new Set(["passed", "failed", "skipped", "todo", "expected-failure", "interrupted"]);
  for (const test of report.discovery.cases) if (!report.discovery.selectedFiles.includes(test.file)) throw new Error(`External runner case references unselected file ${test.file}.`);
  const sequences = new Map<string, number>();
  for (const attempt of report.attempts) {
    if (!ids.has(attempt.caseId)) throw new Error(`External runner attempt references unknown case ${attempt.caseId}.`);
    if (!outcomes.has(attempt.status) || !Number.isInteger(attempt.attempt) || attempt.attempt < 1) throw new Error(`External runner attempt for ${attempt.caseId} has an invalid status or sequence.`);
    const declaredCase = casesById.get(attempt.caseId)!;
    if (attempt.file !== declaredCase.file || (declaredCase.project ?? null) !== (attempt.project ?? null)) {
      throw new Error(`External runner attempt for ${attempt.caseId} does not match its discovered file/project.`);
    }
    const previous = sequences.get(attempt.caseId) ?? 0;
    if (attempt.attempt !== previous + 1 || attempt.attempt > (suite.retryPolicy?.retries ?? 0) + 1) {
      throw new Error(`External runner attempt for ${attempt.caseId} has a duplicate, missing, or undeclared retry sequence.`);
    }
    sequences.set(attempt.caseId, attempt.attempt);
  }
  if (request.operation === "run" && report.execution.status === "completed") {
    for (const id of ids) if (!sequences.has(id)) throw new Error(`External runner omitted a terminal result for discovered case ${id}.`);
  }
}

async function validateBridgeReport(report: BridgeReport, request: BridgeRequest, commandResult: ProcessResult, root: string, suite: RunnerSuite) {
  if (!report || report.apiVersion !== TEST_BRIDGE_API_VERSION) throw new Error(`External runner must write ${TEST_BRIDGE_API_VERSION}.`);
  if (report.runId !== request.runId) throw new Error("External runner report runId does not match this invocation.");
  const stable = (value: unknown): string => value && typeof value === "object"
    ? Array.isArray(value) ? `[${value.map(stable).join(",")}]`
      : `{${Object.entries(value).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(",")}}`
    : JSON.stringify(value);
  if (stable(report.scope) !== stable(request.scope)) throw new Error("External runner report scope does not match this invocation.");
  if (report.fingerprint?.value !== request.fingerprint.value) throw new Error("External runner report fingerprint does not match this invocation.");
  if (!report.tool?.id || !report.tool?.version || !Array.isArray(report.discovery?.selectedFiles) || !Array.isArray(report.discovery?.cases) || !Array.isArray(report.attempts)) {
    throw new Error("External runner report omits runner identity, real discovery, or attempt results.");
  }
  if (`${report.tool.id}/${report.tool.version}` !== suite.runnerVersion) throw new Error(`External report tool ${report.tool.id}/${report.tool.version} does not match declared runnerVersion ${suite.runnerVersion}.`);
  if (!new Set(["completed", "error", "timeout", "cancelled"]).has(report.execution?.status)) throw new Error("External runner report omits a valid execution.status.");
  for (const file of report.discovery.selectedFiles) {
    if (typeof file !== "string" || path.isAbsolute(file) || file.split(/[\\/]/).includes("..") || !matchesSuiteFile(file, suite.files)) {
      throw new Error(`External runner selected a file outside the declared suite scope: ${file}.`);
    }
    try { if (!(await fs.stat(path.resolve(root, file))).isFile()) throw new Error(`External runner selected a non-file path: ${file}.`); }
    catch (error) { throw new Error(`External runner selected a missing file ${file}: ${error instanceof Error ? error.message : String(error)}`, { cause: error }); }
  }
  const ids = new Set(report.discovery.cases.map((test) => test.id));
  const casesById = new Map(report.discovery.cases.map((test) => [test.id, test]));
  if (ids.size !== report.discovery.cases.length || [...ids].some((id) => typeof id !== "string" || !id.trim())) {
    throw new Error("External runner discovery requires unique non-empty case IDs.");
  }
  validateBridgeAttempts(report, request, suite, ids, casesById);
  if (commandResult.status !== "completed" && report.execution?.status === "completed") throw new Error("External runner cannot report completed execution after a process failure.");
}

async function invokeExternal(context: Context, mode: Mode, fingerprint: RunnerFingerprint) {
  if (!context.suite.command || typeof context.suite.command.executable !== "string" || !Array.isArray(context.suite.command.args)) {
    throw new TypeError("External suites require command.executable and command.args as an argv array.");
  }
  if (context.suite.bridgeVersion !== TEST_BRIDGE_API_VERSION) throw new Error(`External suite bridgeVersion must be ${TEST_BRIDGE_API_VERSION}.`);
  const directory = await temporaryDirectory("monoatlas-external-test-");
  const runId = crypto.randomUUID();
  const scope = testRunScope(context.suite, context.variant);
  const request = { apiVersion: TEST_BRIDGE_API_VERSION, runId, operation: mode, scope,
    selectors: { include: context.suite.files?.include ?? [], exclude: context.suite.files?.exclude ?? [] }, fingerprint,
    observedFingerprint: context.observedFingerprint,
    retryPolicy: context.suite.retryPolicy, runnerVersion: context.suite.runnerVersion };
  const inputPath = await writeJson(directory, "request.json", request);
  const outputPath = path.join(directory, "report.json");
  markExecutionLimitsApplied(context);
  const result = await runProcess({ executable: context.suite.command.executable, args: context.suite.command.args,
    cwd: context.cwd, signal: context.signal, timeoutMs: context.suite.timeoutMs,
    env: { ...process.env, MONOATLAS_TEST_BRIDGE_INPUT: inputPath, MONOATLAS_TEST_BRIDGE_OUTPUT: outputPath,
      MONOATLAS_TEST_BRIDGE_OPERATION: mode }, });
  let report;
  try {
    report = await readJson<BridgeReport>(outputPath);
    await validateBridgeReport(report, request, result, context.root, context.suite);
  } catch (error) {
    report = null;
    result.bridgeError = error instanceof Error ? error.message : String(error);
  }
  if (report && result.status === "completed") result.status = report.execution.status;
  return { result, report, runId, scope, directory };
}

type Invocation = { directory?: string; coverage?: RunnerCoverage; report?: { errors?: RunnerError[] } | null; limitations?: string[] };

async function dispatchNode(context: Context, mode: Mode) {
  const { root, suite } = context;
  const runner: Runner = { id: "node-test", version: process.version.replace(/^v/, "") };
  let invocation: Invocation | undefined;
  let processResult: RunProcess;
  let reportData: ReportData | null;
  const candidates = suite.expectedFiles ?? [];
  context.selectedFiles = [];
  for (const file of candidates.filter((item) => matchesSuiteFile(item, suite.files))) {
    const absolute = path.resolve(root, file);
    try { if ((await fs.stat(absolute)).isFile()) context.selectedFiles.push(absolute); }
    catch { /* a vanished candidate is omitted and reported through the observed inventory */ }
  }
  validateDeclaredVersion(suite, runner.version);
  const observedFingerprint = await fingerprintSuite(context, runner, context.selectedFiles?.map((file) => path.relative(context.root, file)) ?? suite.expectedFiles ?? []);
  context.observedFingerprint = observedFingerprint;
  if (context.selectedFiles?.length === 0) {
    processResult = { runId: crypto.randomUUID(), status: "completed", exitCode: 0,
      startedAt: new Date().toISOString(), finishedAt: new Date().toISOString() };
    reportData = { discovery: { level: "cases", expectedFiles: suite.expectedFiles ?? [], selectedFiles: [], cases: [] },
      selectedFiles: [], cases: [], attempts: [], errors: [], coverage: { status: "missing", reason: "The required Node test suite contained no selected files." } };
  } else if (mode === "discover") {
    processResult = { runId: crypto.randomUUID(), status: "completed", exitCode: 0,
      startedAt: new Date().toISOString(), finishedAt: new Date().toISOString() };
    reportData = { discovery: { level: "files", expectedFiles: suite.expectedFiles ?? [], selectedFiles: context.selectedFiles.map((file) => path.relative(root, file).split(path.sep).join("/")), cases: [] },
      selectedFiles: context.selectedFiles.map((file) => path.relative(root, file).split(path.sep).join("/")), cases: [], attempts: [], errors: [], focused: null,
      limitations: ["Node's built-in test runner does not expose static case collection; discovery is file-level until execution."],
      coverage: { status: "unavailable", reason: "Coverage is collected during execution." } };
  } else {
    const invoked = await context.measure("runner-execution", () => invokeNode(context, mode));
    invocation = invoked;
    processResult = invoked.result;
    const selectedFiles = (invoked.report?.selectedFiles ?? []).map((file) => path.relative(context.root, path.resolve(root, file)).split(path.sep).join("/"));
    const cases = (invoked.report?.cases ?? []).map((item) => ({ ...item, file: path.relative(context.root, path.resolve(root, item.file)).split(path.sep).join("/") }));
    const attempts = (invoked.report?.attempts ?? []).map((item) => ({ ...item, file: path.relative(context.root, path.resolve(root, item.file)).split(path.sep).join("/") }));
    reportData = invoked.report ? { ...invoked.report, selectedFiles, cases, attempts,
      // The common reporting path appends invoked.report.errors below.
      // Start empty here so retry/protocol errors are retained only once.
      errors: [],
      focused: null,
      retryPolicy: { declared: suite.retryPolicy?.retries ?? 0, observed: attempts.reduce((maximum, attempt) => Math.max(maximum, attempt.attempt - 1), 0) },
      discovery: { level: selectedFiles.length ? "cases" : "unknown", expectedFiles: suite.expectedFiles ?? [], selectedFiles, cases },
    } : null;
    if (reportData && mode === "run" && suite.coverage?.mode !== "none") reportData.coverage = invoked.coverage;
  }
  return { runner, observedFingerprint, invocation, processResult, reportData };
}

async function dispatchRunner(context: Context, mode: Mode, fingerprint: RunnerFingerprint, initialRunner: Runner, initialObserved: Awaited<ReturnType<typeof fingerprintSuite>>) {
  const { root, suite } = context;
  let runner = initialRunner;
  let observedFingerprint = initialObserved;
  let invocation: Invocation | undefined;
  let reportData: ReportData | null;
  let processResult: RunProcess;
  let actualTool: RunnerIdentity | null | undefined;
  if (suite.runner === "vitest") {
    const discovered = await context.measure("runner-discovery", () => invokeVitestList(context, mode));
    const normalized = await normalizeVitestReport(discovered.report, context, "discover", fingerprint);
    if (normalized.selectedFiles.length === 0) normalized.errors.push({ code: "TEST_DISCOVERY_EMPTY", phase: "collection",
      message: `Vitest list selected zero files. Raw files: ${JSON.stringify(discovered.report?.selectedFiles)}; raw cases: ${JSON.stringify(discovered.report?.cases)}; selectors: ${JSON.stringify(suite.files)}.` });
    context.selectedFiles = normalized.selectedFiles.map((file) => path.resolve(root, file));
    observedFingerprint = await fingerprintSuite(context, runner, context.selectedFiles?.map((file) => path.relative(context.root, file)) ?? []);
    context.observedFingerprint = observedFingerprint;
    if (mode === "discover") {
      processResult = discovered.result;
      reportData = { ...normalized, discovery: { level: "cases", expectedFiles: suite.expectedFiles ?? [], selectedFiles: normalized.selectedFiles, cases: normalized.cases } };
    } else if (context.selectedFiles?.length === 0) {
      processResult = discovered.result;
      reportData = { ...normalized, discovery: { level: "cases", expectedFiles: suite.expectedFiles ?? [], selectedFiles: [], cases: [] }, selectedFiles: [], cases: [], attempts: [], focused: null,
        coverage: { status: "missing", reason: "Vitest selected no files for this required suite." } };
    } else {
      const invoked = await context.measure("runner-execution", () => invokeVitest(context, mode));
      invocation = invoked;
      processResult = invoked.result;
      reportData = invoked.report ? await normalizeVitestReport(invoked.report, context, mode, fingerprint) : null;
    }
  } else if (suite.runner === "playwright") {
    let listError = null;
    let listed;
    let normalized;
    if (mode === "run") {
      listed = await context.measure("runner-discovery", () => invokePlaywright(context, "discover"));
      normalized = playwrightReport(listed.report, context, "discover");
      context.selectedFiles = normalized.selectedFiles.map((file) => path.resolve(root, file));
      if (!context.selectedFiles.length) listError = { code: "TEST_DISCOVERY_EMPTY", phase: "collection",
        message: `Playwright selected no files. --list stdout: ${listed.result.stdout.trim().slice(0, 1200)}; stderr: ${listed.result.stderr.trim().slice(0, 1200)}` };
    }
    observedFingerprint = await fingerprintSuite(context, runner, context.selectedFiles?.map((file) => path.relative(context.root, file)) ?? []);
    context.observedFingerprint = observedFingerprint;
    if (listError && listed && normalized) {
      processResult = { ...listed.result, status: "error" };
      reportData = { ...normalized, errors: [...normalized.errors, listError] };
    } else {
      const invoked = await context.measure(mode === "discover" ? "runner-discovery" : "runner-execution", () => invokePlaywright(context, mode));
      invocation = invoked;
      processResult = invoked.result;
      reportData = invoked.report ? playwrightReport(invoked.report, context, mode) : null;
    }
  } else if (suite.runner === "node-test") {
    ({ runner, observedFingerprint, invocation, processResult, reportData } = await dispatchNode(context, mode));
  } else {
    observedFingerprint = await fingerprintSuite(context, runner, suite.expectedFiles ?? []);
    context.observedFingerprint = observedFingerprint;
    const invoked = await context.measure(mode === "discover" ? "runner-discovery" : "runner-execution", () => invokeExternal(context, mode, fingerprint));
    invocation = invoked;
    processResult = invoked.result;
    processResult.runId = invoked.runId;
    actualTool = invoked.report?.tool ?? null;
    reportData = invoked.report ? { selectedFiles: invoked.report.discovery.selectedFiles.map((file) => path.relative(context.root, path.resolve(context.root, file)).split(path.sep).join("/")),
      discovery: { ...invoked.report.discovery,
        expectedFiles: suite.expectedFiles ?? [],
        selectedFiles: invoked.report.discovery.selectedFiles.map((file) => path.relative(context.root, path.resolve(context.root, file)).split(path.sep).join("/")),
        cases: invoked.report.discovery.cases.map((item) => ({ ...item, file: path.relative(context.root, path.resolve(context.root, item.file)).split(path.sep).join("/") })) },
      cases: invoked.report.discovery.cases.map((item) => ({ ...item, file: path.relative(context.root, path.resolve(context.root, item.file)).split(path.sep).join("/") })),
      attempts: invoked.report.attempts.map((item) => ({ ...item, file: path.relative(context.root, path.resolve(context.root, item.file)).split(path.sep).join("/") })), errors: invoked.report.errors ?? [],
      tool: actualTool,
      coverage: invoked.report.coverage ?? { status: "unavailable", reason: "External bridge omitted coverage." },
    } : null;
  }
  return { invocation, reportData, processResult, observedFingerprint, actualTool, runner };
}

function reconcileRunnerReport(reportData: ReportData | null, processResult: RunProcess, invocation: Invocation | undefined, mode: Mode, suite: RunnerSuite): ReportData {
    if (!reportData) {
      const errors = processError(processResult, mode === "discover" ? "collection" : "execution");
      if (processResult.bridgeError) errors.push({ code: "TEST_BRIDGE_INVALID", message: processResult.bridgeError, phase: "protocol" });
      if (!errors.length) errors.push({ code: "TEST_REPORT_MISSING", message: "The runner exited without a complete machine-readable result.", phase: "protocol" });
      reportData = { discovery: { level: "unknown", expectedFiles: suite.expectedFiles ?? [], selectedFiles: [], cases: [] },
        cases: [], selectedFiles: [], attempts: [], errors,
        coverage: { status: "unavailable", reason: "No valid runner report was available." } };
    } else {
      const caseFailureObserved = (reportData.attempts ?? []).some(({ status }) => status === "failed" || status === "interrupted");
      reportData.errors = [...(reportData.errors ?? []), ...(caseFailureObserved ? [] : processError(processResult, mode === "discover" ? "collection" : "execution"))];
      if (invocation?.report?.errors?.length) {
        const reported = new Set(reportData.errors.map((error) => JSON.stringify([error.code, error.phase, error.message, error.file])));
        reportData.errors.push(...invocation.report.errors.filter((error) => {
          const key = JSON.stringify([error.code, error.phase, error.message, error.file]);
          if (reported.has(key)) return false;
          reported.add(key);
          return true;
        }));
      }
      if (processResult.status === "completed" && reportData.errors.some(({ phase }) => ["setup", "teardown", "collection", "protocol"].includes(phase))) processResult.status = "error";
    }
    if (invocation?.limitations?.length) reportData.limitations = [...(reportData.limitations ?? []), ...invocation.limitations];
  return reportData;
}

function runnerCapabilities(suite: RunnerSuite, mode: Mode, processResult: RunProcess, reportData: ReportData) {
    const capabilityState = (id: string, status: string, reason?: string) => ({ id, status, ...(reason ? { reason } : {}) });
    const hasDiscovery = reportData.discovery.level !== "unknown";
    const hasRun = mode === "run" && processResult.status === "completed" && reportData.discovery.level !== "unknown";
    const observedCoverage = reportData.coverage?.status === "observed";
    const hasAttempts = reportData.attempts.length > 0;
    const capabilities = (suite.requiredCapabilities ?? []).map((id) => {
      if (id === "discovery") return capabilityState(id, hasDiscovery ? "observed" : "unavailable", hasDiscovery ? undefined : "Runner did not produce a validated discovery result.");
      if (id === "results") return capabilityState(id, hasRun && hasAttempts ? "observed" : "unavailable", "Runner results require completed execution with actual test attempts.");
      if (id === "coverage") return capabilityState(id, observedCoverage ? "observed" : "unavailable", observedCoverage ? undefined : "No complete supported coverage report was produced.");
      return capabilityState(id, "unavailable", `The ${suite.runner} runner adapter does not provide the ${id} capability.`);
    });
  return capabilities;
}

function resolveSuiteRunner(context: Context): Runner {
  const { suite } = context;
  const runner = suite.runner === "vitest" ? resolvePackage(context.cwd, "vitest")
      : suite.runner === "playwright" ? resolvePackage(context.cwd, "@playwright/test")
        : suite.runner === "node-test" ? { id: "node-test", version: process.version.replace(/^v/, "") } : { id: "external", version: suite.runnerVersion };
    if (suite.runner !== "external") validateDeclaredVersion(suite, runner.version);
    if (suite.runner === "external" && suite.bridgeVersion !== TEST_BRIDGE_API_VERSION) throw new Error(`External suite bridgeVersion must be ${TEST_BRIDGE_API_VERSION}.`);
  return runner;
}

function declaredFingerprintValue(expected: RunnerOptions["expectedFingerprint"]) {
  return typeof expected === "string" ? expected : expected?.value ?? expected?.fingerprint ?? null;
}

async function execute({ root, suite, variant = {}, signal, expectedFingerprint, vitestPolicy, executionPolicy,
  measure = async (_phase, operation) => operation() }: RunnerOptions, mode: Mode) {
  let context: Context;
  try {
    const policy = executionBudgetContext(suite, executionPolicy);
    context = { ...await prepareInvocation({ root, suite, variant }), signal, measure, vitestPolicy,
      executionPolicy: policy.executionPolicy, v3ExecutionPolicy: policy.v3ExecutionPolicy, budgetDecision: policy.budgetDecision,
      executionLimitations: policy.executionLimitations, environmentLimitations: [] };
  }
  catch (error) {
    return failedPreflight({ suite, variant, error });
  }
  context.signal = signal;
  context.measure = (phase, operation) => measure(phase, operation, { suiteId: suite.id, variantId: variant.id, shard: variant.shard });
  context.environmentLimitations = Object.entries(suite.environmentVariables ?? {})
    .filter(([name, declaration]) => declaration.classification === "secret" && Object.hasOwn(process.env, name))
    .map(([name]) => `Changes to secret environment variable ${name} cannot be detected without storing a secret digest.`);
  if (context.budgetDecision.status === "over-budget") {
    const error = Object.assign(new Error(context.budgetDecision.warnings[0] ?? "The resolved test budget cannot fit one worker tree."),
      { code: "TEST_BUDGET_OVER_BUDGET" });
    const failed = failedPreflight({ suite, variant, error });
    const executionBudget = executionBudgetReceipt(context, failed.runId);
    return executionBudget ? { ...failed, executionBudget } : failed;
  }
  let invocation: Invocation | undefined;
  let reportData: ReportData | null;
  let runner: Runner | undefined;
  let actualTool;
  let processResult: RunProcess;
  let fingerprint: RunnerFingerprint;
  let observedFingerprint;
  let lifecycle: Awaited<ReturnType<typeof startSuiteLifecycle>> | null = null;
  try {
    const declaredFingerprint = declaredFingerprintValue(expectedFingerprint);
    runner = resolveSuiteRunner(context);
    observedFingerprint = await fingerprintSuite(context, runner, suite.expectedFiles ?? []);
    fingerprint = expectedFingerprint && typeof expectedFingerprint === "object" ? expectedFingerprint
      : declaredFingerprint ? { algorithm: "monoatlas.expected-fingerprint/v1", value: declaredFingerprint, inputs: [] }
        : observedFingerprint;
    context.fingerprint = fingerprint;
    context.observedFingerprint = observedFingerprint;
    lifecycle = await context.measure("prerequisites", () => startSuiteLifecycle(context));
    if (lifecycle.errors.length) {
      runner = { id: suite.runner, version: null };
      processResult = { runId: crypto.randomUUID(), status: "error", exitCode: null,
        startedAt: new Date().toISOString(), finishedAt: new Date().toISOString() };
      reportData = { discovery: { level: "unknown", expectedFiles: suite.expectedFiles ?? [], selectedFiles: [], cases: [] },
        selectedFiles: [], cases: [], attempts: [], errors: lifecycle.errors,
        coverage: { status: "unavailable", reason: "Participant setup failed before runner discovery." } };
    } else {
      ({ invocation, reportData, processResult, observedFingerprint, actualTool, runner } =
        await dispatchRunner(context, mode, fingerprint, runner, observedFingerprint));
    }
    reportData = reconcileRunnerReport(reportData, processResult, invocation, mode, suite);
    // Node shards report only their executed subset. Revalidate the complete candidate
    // set observed before sharding, including candidates assigned to other shards.
    const revalidatedFiles = suite.runner === "node-test"
      ? context.selectedFiles?.map((file) => path.relative(context.root, file)) ?? [] : reportData.discovery.selectedFiles;
    const currentFingerprint = await fingerprintSuite(context, runner, revalidatedFiles);
    const inputsUnchanged = currentFingerprint.value === observedFingerprint.value;
    if (!inputsUnchanged) {
      reportData.errors.push({ code: "TEST_INPUTS_CHANGED_DURING_RUN", message: "Fingerprint inputs changed during test discovery or execution.", phase: "execution" });
      reportData.limitations = [...(reportData.limitations ?? []), "Evidence is stale because one or more input files changed during the run."];
    }
    if (mode === "discover") reportData.attempts = [];
    const lifecycleErrors = await stopSuiteLifecycle(lifecycle, context);
    lifecycle = null;
    reportData.errors.push(...lifecycleErrors);
    const capabilities = runnerCapabilities(suite, mode, processResult, reportData);
    const runnerIdentity = runner?.id ? { ...runner, id: runner.id } : { id: suite.runner, version: runner?.version ?? null };
    return createRunReport({ suite, variant, runner: runnerIdentity, fingerprint, discovery: reportData.discovery,
      attempts: reportData.attempts ?? [], errors: reportData.errors ?? [], processResult,
      executionProfile: reportData.executionProfile,
      executionProfiles: reportData.executionProfiles,
      executionBudget: executionBudgetReceipt(context, processResult.runId),
      executionSummary: context.v3ExecutionPolicy ? executionSummary(processResult, reportData.discovery, reportData.attempts ?? []) : undefined,
      coverage: reportData.coverage ?? invocation?.coverage ?? { status: "unavailable", reason: "Runner did not support coverage." },
      limitations: [...(reportData.limitations ?? []), ...(reportData.coverage?.limitations ?? []),
        ...context.environmentLimitations, ...context.executionLimitations],
      capabilities,
      focused: reportData.focused ?? null,
      retryPolicy: reportData.retryPolicy,
      observedFingerprint,
      inputsUnchanged,
      runnerInputChanges: inputsUnchanged ? undefined : diffTestingInputs(observedFingerprint, currentFingerprint),
      tool: actualTool ?? runnerIdentity,
    });
  } catch (error) {
    if (lifecycle) await stopSuiteLifecycle(lifecycle, context);
    if (invocation?.directory) await fs.rm(invocation.directory, { recursive: true, force: true });
    const failed = failedPreflight({ suite, variant, runner: runner ? { id: suite.runner, version: runner.version } : undefined, error });
    const executionBudget = executionBudgetReceipt(context, failed.runId);
    return executionBudget ? { ...failed, executionBudget } : failed;
  } finally {
    if (lifecycle) await stopSuiteLifecycle(lifecycle, context);
    if (invocation?.directory) await fs.rm(invocation.directory, { recursive: true, force: true });
  }
}

export const discoverTestSuite = ((options): Promise<RunReport> => execute(options, "discover")) satisfies TestRunnerPort;
export const runTestSuite = ((options): Promise<RunReport> => execute(options, "run")) satisfies TestRunnerPort;
