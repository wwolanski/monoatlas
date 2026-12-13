import { expect } from "vitest";

import { isRecord } from "#cli/presentation/json-view.js";

interface ProjectionEntry {
  kind: string;
  path: string;
  contentKind?: string;
  reason?: { code: string };
  content?: string;
}
interface SeedAnalysis {
  ok: boolean;
  errors: unknown[];
  unknown: unknown[];
  execution: { records: {
    status: string;
    ruleId?: string;
    executor: { provider: string; rule: string };
    scope: { coverage: string; paths: string[] };
  }[] };
  diagnostics: {
    ruleId: string;
    severity: string;
    location?: { file?: string };
    evidence?: { issueType?: string };
  }[];
}

const isCommentOnly = (contents: string) => contents
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "")
  .trim() === "";

function isProjection(value: unknown): value is ProjectionEntry[] {
  return Array.isArray(value) && value.every((entry: unknown) =>
    isRecord(entry) && typeof entry.kind === "string" && typeof entry.path === "string" &&
    (entry.contentKind == null || typeof entry.contentKind === "string") &&
    (entry.reason == null || isRecord(entry.reason) && typeof entry.reason.code === "string") &&
    (entry.content == null || typeof entry.content === "string"));
}

function isSeedAnalysis(value: unknown): value is SeedAnalysis {
  return isRecord(value) && typeof value.ok === "boolean" &&
    Array.isArray(value.errors) && Array.isArray(value.unknown) &&
    isRecord(value.execution) && Array.isArray(value.execution.records) &&
    value.execution.records.every((record: unknown) => isRecord(record) &&
      typeof record.status === "string" && (record.ruleId == null || typeof record.ruleId === "string") &&
      isRecord(record.executor) && typeof record.executor.provider === "string" && typeof record.executor.rule === "string" &&
      isRecord(record.scope) && typeof record.scope.coverage === "string" && Array.isArray(record.scope.paths) &&
      record.scope.paths.every((file: unknown) => typeof file === "string")) &&
    Array.isArray(value.diagnostics) && value.diagnostics.every((item: unknown) =>
      isRecord(item) && typeof item.ruleId === "string" && typeof item.severity === "string" &&
      (item.location == null || isRecord(item.location) && (item.location.file == null || typeof item.location.file === "string")) &&
      (item.evidence == null || isRecord(item.evidence) && (item.evidence.issueType == null || typeof item.evidence.issueType === "string")));
}

/** Keep provider checks strict while allowing only comment-only files emitted by this seed projection. */
export function expectSeedProviderOutcome(result: unknown, projection: unknown): asserts result is SeedAnalysis {
  if (!isSeedAnalysis(result)) throw new TypeError("Expected the complete seed analysis report.");
  if (!isProjection(projection)) throw new TypeError("Expected the generated seed projection.");
  expect(result.ok).toBe(true);
  expect(result.errors).toEqual([]);
  expect(result.unknown).toEqual([]);
  const generatedE2e = new Set(projection.filter(({ kind, path }) => kind === "file" && /\.e2e\.test\.[cm]?[jt]sx?$/.test(path)).map(({ path }) => path));
  // Static participant inspection cannot prove the runtime topology of the
  // generated browser harness. Preserve that exact limitation in the receipt.
  expect(result.execution.records.filter(({ status, ruleId, executor, scope }) => status === "failed" || status === "unknown" &&
    !(ruleId === "TEST-025" && executor.provider === "monoatlas" && executor.rule === "testing-system" && scope.coverage === "unknown" &&
      scope.paths.length > 0 && scope.paths.every((file) => generatedE2e.has(file))))).toEqual([]);

  const expected = projection.filter((entry) => entry.kind === "file" &&
    /\.(?:[cm]?[jt]sx?)$/i.test(entry.path) &&
    (entry.contentKind === "starter" || entry.reason?.code === "active-responsibility") &&
    typeof entry.content === "string" && isCommentOnly(entry.content))
    .map(({ path }) => ["DEAD-001", "warning", path, "files"])
    .sort((left, right) => left[2].localeCompare(right[2]));
  const actual = result.diagnostics.map(({ ruleId, severity, location, evidence }) =>
    [ruleId, severity, location?.file ?? null, evidence?.issueType ?? null])
    .sort((left, right) => String(left[2]).localeCompare(String(right[2])));
  expect(actual).toEqual(expected);
}
