import { expect } from "vitest";

const isCommentOnly = (contents) => contents
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "")
  .trim() === "";

/** Keep provider checks strict while allowing only comment-only files emitted by this seed projection. */
export function expectSeedProviderOutcome(result, projection) {
  expect(result.ok).toBe(true);
  expect(result.errors).toEqual([]);
  expect(result.unknown).toEqual([]);
  expect(result.execution.records.filter(({ status }) => ["failed", "unknown"].includes(status))).toEqual([]);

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
