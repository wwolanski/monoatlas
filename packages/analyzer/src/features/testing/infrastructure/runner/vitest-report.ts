import crypto from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";

import type { RunnerSuite, RunnerVariant } from "#src/features/testing/application/ports/out/types/test-runner-port.js";
import type { VitestExecutionProfileEvidence } from "#src/features/testing/domain/test-evidence.types.js";
import { normalizedShard } from "#src/features/testing/infrastructure/runner/contract.js";
import type { RunnerAttempt, RunnerCase, RunnerError } from "#src/features/testing/infrastructure/runner/contract.types.js";
import { vitestLimitArgs } from "#src/features/testing/infrastructure/runner/execution-budget.js";
import type { ProcessResult } from "#src/features/testing/infrastructure/runner/process.types.js";
import type { VitestAttempt, VitestReport } from "#src/features/testing/infrastructure/runner/vitest-report.types.js";

type Mode = "discover" | "run";
type VitestContext = Parameters<typeof vitestLimitArgs>[0] & {
  root: string; cwd: string; suite: RunnerSuite; variant: RunnerVariant; selectedFiles?: string[];
};
export function collectVitestCases(reportedCases: VitestAttempt[], raw: VitestReport | null, context: VitestContext): { cases: RunnerCase[]; attempts: RunnerAttempt[]; selectedFiles: string[] } {
  const seen = new Map<string, number>();
  const cases: RunnerCase[] = [];
  const attempts: RunnerAttempt[] = [];
  const selectedFiles: string[] = [];
  if (reportedCases.length) {
    for (const reported of reportedCases) {
      const filename = path.resolve(reported.moduleId);
      selectedFiles.push(filename);
      const title = reported.fullName ?? reported.name ?? "<unnamed test>";
      const id = crypto.createHash("sha256").update(`${reported.project ?? ""}\0${reported.id}`).digest("hex").slice(0, 24);
      const reportedProject = typeof reported.project === "string" && reported.project.length > 0 ? reported.project : null;
      const item = { id, file: filename, title, project: reportedProject ?? context.variant.project ?? null,
        expectedStatus: reported.expectedFailure ? "failed" : "passed" };
      cases.push(item);
      const retryCount = Math.max(0, Number(reported.diagnostic?.retryCount) || 0);
      const errors = reported.result.errors ?? [];
      const status = reported.result.state === "passed" ? "passed"
        : reported.result.state === "skipped" || reported.result.state === "pending" ? "skipped" : "failed";
      for (let index = 0; index < retryCount; index += 1) attempts.push({ ...item, caseId: id, attempt: index + 1,
        status: item.expectedStatus === "failed" ? "expected-failure" : "failed",
        ...(errors[index] ? { error: errors[index].message ?? errors[index].stack ?? "Vitest retry failed." } : {}) });
      const finalStatus = item.expectedStatus === "failed" && status === "passed" ? "expected-failure" : status;
      attempts.push({ ...item, caseId: id, attempt: retryCount + 1, status: finalStatus,
        ...(reported.diagnostic?.duration === undefined && reported.result.duration === undefined ? {} : { durationMs: reported.diagnostic?.duration ?? reported.result.duration }),
        ...(status === "failed" && errors.length ? { error: errors.slice(retryCount).map(({ message, stack }) => message ?? stack ?? "Vitest test failed.").join("\n") } : {}),
      });
    }
  } else for (const testFile of raw?.testResults ?? []) {
    const filename = path.resolve(context.cwd, testFile.name);
    selectedFiles.push(filename);
    for (const assertion of testFile.assertionResults ?? []) {
      const title = assertion.fullName ?? assertion.title ?? "<unnamed test>";
      const key = `${filename}\0${title}`;
      const occurrence = (seen.get(key) ?? 0) + 1;
      seen.set(key, occurrence);
      const id = crypto.createHash("sha256").update(`${key}\0${occurrence}`).digest("hex").slice(0, 24);
      const item = { id, file: filename, title, project: context.variant.project ?? null,
        expectedStatus: assertion.meta?.fails ? "failed" : "passed" };
      cases.push(item);
      const status = assertion.status === "pending" ? "skipped" : assertion.status === "todo" ? "todo" : assertion.status === "passed" ? "passed" : "failed";
      attempts.push({ ...item, caseId: id, attempt: 1,
        status: item.expectedStatus === "failed" && status === "passed" ? "expected-failure" : status,
        ...(assertion.duration === undefined ? {} : { durationMs: assertion.duration }),
        ...(assertion.failureMessages?.length ? { error: assertion.failureMessages.join("\n") } : {}),
      });
    }
  }
  return { cases, attempts, selectedFiles };
}

export function vitestRunArgs(context: VitestContext, mode: Mode, packageArgs: string[], output: string, coverageDirectory: string, runtimeConfig?: string): string[] {
  const args = [...packageArgs, "run", "--reporter=json", "--outputFile", output];
  const attemptReporter = createRequire(import.meta.url).resolve("#src/features/testing/infrastructure/runner/vitest-attempt-reporter.js");
  if (mode === "run") args.push(`--reporter=${attemptReporter}`);
  if (runtimeConfig) args.push("--config", runtimeConfig);
  else if (context.suite.config) args.push("--config", path.resolve(context.root, context.suite.config));
  if (context.variant.project) args.push("--project", context.variant.project);
  const shard = normalizedShard(context.variant);
  if (shard && shard !== "default") args.push("--shard", shard);
  args.push(...vitestLimitArgs(context));
  if (mode === "run") args.push(`--retry=${context.suite.retryPolicy?.retries ?? 0}`);
  if (mode === "run" && context.suite.coverage?.mode !== "none") {
    args.push("--coverage.enabled", "--coverage.reporter=json", `--coverage.reportsDirectory=${coverageDirectory}`);
    // Vitest 5 matches coverage globs against the project root. Declare that root as the suite cwd.
    const relativeGlob = (pattern: string) => path.relative(context.cwd, path.resolve(context.root, pattern)).split(path.sep).join("/");
    for (const pattern of context.suite.coverage?.include ?? []) args.push(`--coverage.include=${relativeGlob(pattern)}`);
    for (const item of context.suite.coverage?.exclude ?? []) args.push(`--coverage.exclude=${relativeGlob(item.path)}`);
  }
  args.push(...(context.selectedFiles ?? []));
  return args;
}

export function vitestReportErrors(raw: VitestReport | null, result: ProcessResult, context: VitestContext, mode: Mode,
  attempts: RunnerAttempt[], reportedCases: VitestAttempt[], profileErrors: RunnerError[]): RunnerError[] {
  const hasTestFailures = attempts.some(({ status }) => status === "failed");
  const reportErrors: RunnerError[] = raw ? (raw.testResults?.length ? raw.testResults.filter((testFile) => testFile.status === "failed" && testFile.message)
    .map((testFile) => {
      const phase = testFile.assertionResults?.some(({ status }) => !["pending", "skipped", "todo"].includes(status)) ? "teardown" : "setup";
      return { code: phase === "setup" ? "TEST_SETUP_ERROR" : "TEST_TEARDOWN_ERROR", phase,
        file: path.relative(context.root, path.resolve(context.cwd, testFile.name)).split(path.sep).join("/"), message: testFile.message };
    })
    : [{ phase: "collection", message: `Vitest JSON report contains no test files: ${JSON.stringify(raw)}; stdout: ${result.stdout.trim().slice(0, 800)}; stderr: ${result.stderr.trim().slice(0, 800)}` }])
    : [{ phase: "protocol", message: `Vitest did not write its JSON report. stdout: ${result.stdout.trim().slice(0, 1200)}; stderr: ${result.stderr.trim().slice(0, 1200)}` }];
  reportErrors.push(...profileErrors);
  if (mode === "run" && raw?.testResults?.some((testFile) => (testFile.assertionResults?.length ?? 0) > 0) && !reportedCases.length) reportErrors.push({
    phase: "protocol", message: "Vitest did not emit its attempt reporter sidecar; retry and expected-failure metadata are unavailable.",
  });
  if (mode === "run" && result.exitCode !== 0 && !hasTestFailures && reportErrors.length === 0) reportErrors.push({ phase: "runner", message: `Vitest exited with ${result.exitCode} without a corresponding failed test attempt. stdout: ${result.stdout.trim().slice(0, 800)}; stderr: ${result.stderr.trim().slice(0, 800)}` });
  return reportErrors;
}

export function vitestProfileEnricher(result: ProcessResult, cases: RunnerCase[], attempts: RunnerAttempt[]): (profile: VitestExecutionProfileEvidence) => VitestExecutionProfileEvidence {
  const startedAtMs = Date.parse(result.startedAt);
  const finishedAtMs = Date.parse(result.finishedAt);
  const durationMs = Number.isFinite(startedAtMs) && Number.isFinite(finishedAtMs) && finishedAtMs >= startedAtMs
    ? finishedAtMs - startedAtMs : null;
  return (profile: VitestExecutionProfileEvidence): VitestExecutionProfileEvidence => {
    if (profile.schemaVersion !== 2) return profile;
    const projectCases = cases.filter(({ project }) => (project ?? null) === profile.identity.projectId);
    const projectAttempts = attempts.filter(({ project }) => (project ?? null) === profile.identity.projectId);
    return { ...profile, execution: {
      exitCode: result.exitCode,
      durationMs,
      discoveredTests: projectCases.length,
      executedTests: new Set(projectAttempts.filter(({ status }) => ["passed", "failed", "expected-failure"].includes(status))
        .map(({ caseId }) => caseId)).size,
    } };
  };
}
