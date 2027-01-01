import type { PlaywrightInput } from "#src/features/testing/infrastructure/runner/playwright-report.types.js";
import type { VitestAttempt } from "#src/features/testing/infrastructure/runner/vitest-report.types.js";

type PlaywrightError = NonNullable<PlaywrightInput["errors"]>[number];

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isOptionalValue(value: unknown, check: (value: unknown) => boolean): boolean {
  return value === undefined || check(value);
}
export const isString = (value: unknown): value is string => typeof value === "string";
export const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
export const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
export const isArrayOf = (value: unknown, check: (item: unknown) => boolean): boolean => Array.isArray(value) && value.every(check);

export function isVitestAttempt(value: unknown): value is VitestAttempt {
  if (!isRecord(value) || !isString(value.id) || !isString(value.name) || !isString(value.moduleId) || !isRecord(value.result)) return false;
  const result = value.result;
  return isOptionalValue(value.fullName, isString) && isOptionalValue(value.project, (item) => item === null || isString(item)) && isOptionalValue(value.expectedFailure, isBoolean)
    && isOptionalValue(value.diagnostic, (item) => item === null || isRecord(item) && isOptionalValue(item.retryCount, isNumber) && isOptionalValue(item.duration, isNumber))
    && isString(result.state) && isOptionalValue(result.duration, isNumber)
    && isOptionalValue(result.errors, (items) => isArrayOf(items, (item) => isRecord(item) && isOptionalValue(item.message, isString) && isOptionalValue(item.stack, isString)));
}

function isPlaywrightError(value: unknown): value is PlaywrightError {
  return isRecord(value) && isOptionalValue(value.message, isString) && isOptionalValue(value.value, isString)
    && isOptionalValue(value.stack, isString) && (isString(value.message) || isString(value.value) || isString(value.stack));
}

export function playwrightErrorMessage(error: PlaywrightError): string {
  return error.message ?? error.value ?? error.stack ?? "Unknown Playwright error.";
}

function isPlaywrightResult(value: unknown): boolean {
  return isRecord(value) && isString(value.status) && isOptionalValue(value.retry, isNumber) && isOptionalValue(value.duration, isNumber)
    && isOptionalValue(value.errors, (items) => isArrayOf(items, isPlaywrightError));
}
function isPlaywrightTest(value: unknown): boolean {
  return isRecord(value) && isOptionalValue(value.id, isString) && isOptionalValue(value.projectName, isString)
    && isOptionalValue(value.location, (item) => isRecord(item) && isString(item.file))
    && isOptionalValue(value.expectedStatus, isString) && isOptionalValue(value.status, isString)
    && isOptionalValue(value.results, (items) => isArrayOf(items, isPlaywrightResult));
}
function isPlaywrightSpec(value: unknown): boolean {
  return isRecord(value) && isString(value.id) && isString(value.title) && isOptionalValue(value.file, isString)
    && isOptionalValue(value.projectName, isString) && isOptionalValue(value.tests, (items) => isArrayOf(items, isPlaywrightTest));
}
function isPlaywrightSuite(value: unknown): boolean {
  return isRecord(value) && isString(value.title) && isOptionalValue(value.file, isString) && isOptionalValue(value.projectName, isString)
    && isOptionalValue(value.suites, (items) => isArrayOf(items, isPlaywrightSuite)) && isOptionalValue(value.specs, (items) => isArrayOf(items, isPlaywrightSpec));
}
export function isPlaywrightReport(value: unknown): value is PlaywrightInput {
  if (!isRecord(value) || value.cases !== undefined || value.selectedFiles !== undefined) return false;
  const project = (item: unknown) => isRecord(item) && isString(item.name);
  return isOptionalValue(value.config, (item) => isRecord(item) && isOptionalValue(item.rootDir, isString)
    && isOptionalValue(item.projects, (items) => isArrayOf(items, project)) && isOptionalValue(item.filteredProjects, (items) => isArrayOf(items, project)))
    && isOptionalValue(value.suites, (items) => isArrayOf(items, isPlaywrightSuite))
    && isOptionalValue(value.errors, (items) => isArrayOf(items, isPlaywrightError));
}
