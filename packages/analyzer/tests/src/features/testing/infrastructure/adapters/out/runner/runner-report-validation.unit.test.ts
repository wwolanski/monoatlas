import { expect, test } from "vitest";

import { isPlaywrightReport, isVitestAttempt, playwrightErrorMessage } from "#src/features/testing/infrastructure/runner/runner-report-validation.js";

test("validates Vitest attempt sidecars before consuming nested results", () => {
  const attempt = { id: "case", name: "works", moduleId: "/test.js", result: { state: "passed", errors: [] } };
  expect(isVitestAttempt(attempt)).toBe(true);
  expect(isVitestAttempt({ ...attempt, diagnostic: null, project: null })).toBe(true);
  expect(isVitestAttempt({ ...attempt, project: 42 })).toBe(false);
  expect(isVitestAttempt({ ...attempt, result: { state: "failed", errors: [null] } })).toBe(false);
  expect(isVitestAttempt({ ...attempt, diagnostic: { retryCount: "1" } })).toBe(false);
  expect(isVitestAttempt(null)).toBe(false);
});

test("validates nested Playwright suites and result errors", () => {
  const report = { suites: [{ title: "suite", specs: [{ id: "case", title: "works", tests: [{ results: [{ status: "passed" }] }] }] }] };
  expect(isPlaywrightReport(report)).toBe(true);
  expect(isPlaywrightReport({ suites: [{ title: "suite", specs: [{ id: "case", title: "works", tests: [{ results: [{ status: 1 }] }] }] }] })).toBe(false);
  expect(isPlaywrightReport({ ...report, errors: [{ message: 1 }] })).toBe(false);
  expect(isPlaywrightReport({ ...report, cases: [null], selectedFiles: [] })).toBe(false);
});

test("accepts and normalizes Playwright thrown values and stack-only errors at both levels", () => {
  const topError = { value: "thrown value", location: { file: "sample.js", line: 1 } };
  const resultError = { stack: "stack trace", snippet: "source" };
  const report = { errors: [topError], suites: [{ title: "suite", specs: [{ id: "case", title: "case",
    tests: [{ results: [{ status: "failed", errors: [resultError] }] }] }] }] };
  expect(isPlaywrightReport(report)).toBe(true);
  expect(playwrightErrorMessage(topError)).toBe("thrown value");
  expect(playwrightErrorMessage(resultError)).toBe("stack trace");
  expect(playwrightErrorMessage({ message: "message", value: "value", stack: "stack" })).toBe("message");
  expect(isPlaywrightReport({ errors: [{ value: 42 }] })).toBe(false);
  expect(isPlaywrightReport({ errors: [{}] })).toBe(false);
  expect(isPlaywrightReport({ suites: [{ title: "suite", specs: [{ id: "case", title: "case",
    tests: [{ results: [{ status: "failed", errors: [{ stack: false }] }] }] }] }] })).toBe(false);
});
