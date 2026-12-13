import assert from "node:assert/strict";

export type RuleCoverageScenario = {
  readonly id: "F03" | "F04" | "F05" | "F06" | "F07" | "F08" | "F09";
  readonly profile: "client" | "server" | "package";
  readonly requirement: string;
  readonly recognizes: string;
};

/** Maintained Appendix B acceptance matrix. Source examples are TypeScript in the consumer fixture. */
export const appendixBScenarios = [
  { id: "F03", profile: "package", requirement: "API-001", recognizes: "private infrastructure export with ports disabled and enabled" },
  { id: "F04", profile: "server", requirement: "API-002–005", recognizes: "forwarded, aliased, wildcard, and foreign-module exports" },
  { id: "F05", profile: "package", requirement: "API-003/API-020/BOUNDARY-073", recognizes: "secondary feature entry and explicitly selected distribution facade contract" },
  { id: "F06", profile: "server", requirement: "API-001", recognizes: "same export once while preserving separate exports" },
  { id: "F07", profile: "server", requirement: "TYPESCRIPT-001, 004–007", recognizes: "typed Promise uses in an explicit server project" },
  { id: "F08", profile: "server", requirement: "IMPORT-001", recognizes: "relative source specifier without emitted extension" },
  { id: "F09", profile: "package", requirement: "BOUNDARY-024/025", recognizes: "unselected integration and selected integration role" },
] as const satisfies readonly RuleCoverageScenario[];

const failures: string[] = [];

type DiagnosticResult = { readonly diagnostics: readonly { readonly ruleId: string; readonly location?: { readonly file?: string; readonly line?: number } }[] };
type ExecutionResult = { readonly execution?: { readonly records?: readonly {
  readonly owner?: string | { readonly workspaceId?: string };
  readonly ruleId?: string;
  readonly status?: string;
  readonly scope?: { readonly paths?: readonly string[] };
}[] } };

export function assertHasRule(result: DiagnosticResult, ruleId: string, file: string, reason: string, line?: number): void {
  if (!result.diagnostics.some(item => item.ruleId === ruleId && item.location?.file === file &&
      (line === undefined || item.location?.line === line))) failures.push(reason);
}

export function assertNoRule(result: DiagnosticResult, ruleId: string, file: string, reason: string): void {
  if (result.diagnostics.some(item => item.ruleId === ruleId && item.location?.file === file)) failures.push(reason);
}

export function assertScenarioEqual(actual: unknown, expected: unknown, reason: string): void {
  try { assert.deepEqual(actual, expected); } catch { failures.push(reason); }
}

export function assertCompletedEvidenceForPath(result: ExecutionResult, ruleId: string, workspaceId: string, file: string, reason: string): void {
  const found = (result.execution?.records ?? []).some(record =>
    record.ruleId === ruleId && record.status === "completed" &&
    (record.owner === `${workspaceId === "lib" ? "package" : "application"}:${workspaceId}` ||
      typeof record.owner === "object" && record.owner?.workspaceId === workspaceId) &&
    record.scope?.paths?.some(candidate => candidate === file || candidate.endsWith(`/${file}`)));
  if (!found) failures.push(reason);
}

export function scenarioFailures(): readonly string[] { return [...failures]; }
