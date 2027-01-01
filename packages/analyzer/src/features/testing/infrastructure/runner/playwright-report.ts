import path from "node:path";

import type { RunnerSuite, RunnerVariant } from "#src/features/testing/application/ports/out/types/test-runner-port.js";
import { matchesSuiteFile, normalizeOutcome } from "#src/features/testing/infrastructure/runner/contract.js";
import type { RunnerAttempt, RunnerCase, RunnerError, RunReportInput } from "#src/features/testing/infrastructure/runner/contract.types.js";
import type { PlaywrightInput } from "#src/features/testing/infrastructure/runner/playwright-report.types.js";
import { isPlaywrightReport, playwrightErrorMessage } from "#src/features/testing/infrastructure/runner/runner-report-validation.js";

type Mode = "discover" | "run";
type PlaywrightContext = { root: string; cwd: string; suite: RunnerSuite; variant: RunnerVariant };
type PlaywrightSuite = NonNullable<PlaywrightInput["suites"]>[number];
type PlaywrightReport = Omit<PlaywrightInput, "errors"> & { errors?: (RunnerError & { location?: unknown })[] };

export function parsePlaywrightOutput(stdout: string, stderr: string, context: PlaywrightContext, mode: Mode): PlaywrightReport | null {
  try {
    const value: unknown = JSON.parse(stdout);
    if (!isPlaywrightReport(value)) throw new TypeError("Playwright returned an invalid report.");
    return { ...value, errors: value.errors?.map((error) => ({ ...error, message: playwrightErrorMessage(error), phase: "execution" })) };
  } catch {
    return mode === "discover" ? parsePlaywrightList(`${stdout}\n${stderr}`, context) : null;
  }
}

function parsePlaywrightList(output: string, context: PlaywrightContext) {
  const cases: RunnerCase[] = [];
  const selectedFiles = new Set<string>();
  for (const line of output.split(/\r?\n/)) {
    const match = line.match(/^\s*\[([^\]]+)\]\s+›\s+(.+?):(\d+):(\d+)\s+›\s+(.*?)\s*$/);
    if (!match) continue;
    const [, project, printedFile, lineNumber, columnNumber, title] = match;
    const file = path.relative(context.root, path.resolve(context.cwd, printedFile)).split(path.sep).join("/");
    if (!matchesSuiteFile(file, context.suite.files)) continue;
    selectedFiles.add(file);
    const id = `${project}:${file}:${lineNumber}:${columnNumber}:${title}`;
    cases.push({ id, file, title, project, expectedStatus: "passed" });
  }
  return { suites: [], errors: cases.length ? [] : [{ phase: "collection", message: `Playwright --list output could not be parsed into test cases. Output: ${output.trim().slice(0, 1000)}` }], selectedFiles: [...selectedFiles].sort(), cases };
}

export function playwrightReport(raw: PlaywrightReport | null, context: PlaywrightContext, mode: Mode): Pick<RunReportInput, "discovery" | "attempts"> & { selectedFiles: string[]; cases: RunnerCase[]; errors: RunnerError[]; focused: boolean | null; retryPolicy: { declared: number; observed: number } } {
  if (Array.isArray(raw?.cases) && Array.isArray(raw?.selectedFiles)) {
    return { selectedFiles: raw.selectedFiles, cases: raw.cases, focused: null,
      retryPolicy: { declared: context.suite.retryPolicy?.retries ?? 0, observed: 0 }, attempts: [], errors: (raw.errors ?? []).map(({ message }) => ({ phase: "collection", message })),
      discovery: { level: "cases", expectedFiles: context.suite.expectedFiles ?? [], selectedFiles: raw.selectedFiles, cases: raw.cases },
    };
  }
  const tests: RunnerCase[] = [];
  const selectedFiles = new Set<string>();
  const attempts: RunnerAttempt[] = [];
  const runnerRoot = raw?.config?.rootDir ?? context.cwd;
  const projectNames = new Set([...(raw?.config?.projects ?? []), ...(raw?.config?.filteredProjects ?? [])].map(({ name }) => name).filter(Boolean));
  const visit = (suite: PlaywrightSuite, project: string | null = null) => {
    const currentProject = suite.projectName ?? (projectNames.has(suite.title) ? suite.title : project);
    for (const child of suite.suites ?? []) visit(child, currentProject);
    for (const spec of suite.specs ?? []) for (const test of spec.tests ?? []) {
      const testProject = test.projectName ?? spec.projectName ?? currentProject ?? context.variant.project ?? null;
      const file = path.relative(context.root, path.resolve(runnerRoot, suite.file ?? spec.file ?? test.location?.file ?? "")).split(path.sep).join("/");
      if (!matchesSuiteFile(file, context.suite.files)) continue;
      selectedFiles.add(file);
      const id = `${testProject ?? "default"}:${file}:${test.id ?? spec.id}`;
      const item = { id, file, title: spec.title, project: testProject, expectedStatus: test.expectedStatus ?? "passed" };
      tests.push(item);
      for (const [index, result] of (test.results ?? []).entries()) {
        const status = normalizeOutcome(result.status);
        attempts.push({ ...item, caseId: id, attempt: (result.retry ?? index) + 1,
          status: test.expectedStatus === "failed" && status === "failed" ? "expected-failure"
            : test.expectedStatus === "failed" && status === "passed" ? "failed" : status,
          ...(result.duration === undefined ? {} : { durationMs: result.duration }),
          ...(result.errors?.length ? { error: result.errors.map(playwrightErrorMessage).join("\n") } : {}),
        });
      }
      if (!test.results?.length && test.status === "skipped") attempts.push({ ...item, caseId: id, attempt: 1, status: "skipped" });
    }
  };
  for (const suite of raw?.suites ?? []) visit(suite);
  return { selectedFiles: [...selectedFiles].sort(), cases: tests, focused: null,
    retryPolicy: { declared: context.suite.retryPolicy?.retries ?? 0,
      observed: attempts.reduce((maximum, attempt) => Math.max(maximum, attempt.attempt - 1), 0) },
    attempts: mode === "discover" ? [] : attempts,
    errors: (raw?.errors ?? []).map((error) => ({ ...error, code: "PLAYWRIGHT_RUN_ERROR", phase: "execution" })),
    discovery: { level: "cases", expectedFiles: context.suite.expectedFiles ?? [], selectedFiles: [...selectedFiles].sort(), cases: tests },
  };
}
