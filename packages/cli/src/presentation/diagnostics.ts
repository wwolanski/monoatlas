import { diagnosticsSummary, formatDiagnostic } from "@monoatlas/analyzer/core";

import type { CliResult } from "#cli/cli-contract.types.js";
import { clipAnalysisText, writeAnalysisRows } from "#cli/presentation/analysis-preview.js";
import { executionOutcomeCounts } from "#cli/presentation/execution.js";
import type { ExecutionRecord } from "#cli/presentation/execution.types.js";
import { writeJson } from "#cli/presentation/write-json.js";

type Diagnostic = Parameters<typeof formatDiagnostic>[0];
type Summary = ReturnType<typeof diagnosticsSummary>;
type Write = (message: string) => void;

function diagnosticSample(diagnostics: readonly Diagnostic[], limit: number) {
  if (diagnostics.length <= limit) return diagnostics;
  const sample = [];
  for (const severity of ["error", "warning", "info"]) {
    for (const diagnostic of diagnostics) {
      if (diagnostic.severity !== severity) continue;
      sample.push(diagnostic);
      if (sample.length === limit) return sample;
    }
  }
  return sample;
}

function previewFields(record: object, keys: string[], limit?: number) {
  const preview: Record<string, string | number | boolean | null> = {};
  for (const key of keys) {
    const value: unknown = Reflect.get(record, key);
    if (typeof value === "string") preview[key] = clipAnalysisText(value, limit);
    else if (typeof value === "number" || typeof value === "boolean" || value === null) preview[key] = value;
  }
  return preview;
}

function previewRows<Item, Row>(items: readonly Item[], render: (item: Item) => Row, budget: number) {
  const rows = [];
  for (const item of items) {
    const row = render(item);
    const bytes = Buffer.byteLength(JSON.stringify(row)) + 1;
    if (bytes > budget) break;
    rows.push(row);
    budget -= bytes;
  }
  return rows;
}

export function analysisOverview(result: {
  execution?: { records?: ExecutionRecord[] };
  errors?: object[];
  diagnostics?: Diagnostic[];
  unknown?: unknown[];
  summary?: Summary;
  freshness?: object;
  configuration?: object;
  scope?: {
    mode?: string; full?: boolean; selectedWorkspaceIds?: string[]; selected?: string[];
    fallbackReasons?: unknown[]; fallbackFacts?: unknown[];
  };
}): Record<string, unknown> {
  const records = result.execution?.records ?? [];
  const errors = result.errors ?? [];
  const diagnostics = result.diagnostics ?? [];
  const unknown = result.unknown ?? [];
  const scope = result.scope;
  return {
    ...previewFields(result, ["command", "status", "ok", "reason", "baseRevision"]),
    summary: result.summary ?? diagnosticsSummary(diagnostics),
    errorCount: errors.length,
    errors: previewRows(errors.slice(0, 3), (error) => ({
      ...previewFields(error, ["stage", "code", "field", "project", "provider"], 100),
      ...previewFields(error, ["message", "hint"], 180),
    }), 1500),
    diagnostics: previewRows(diagnosticSample(diagnostics, 5), (diagnostic) => ({
      ...previewFields(diagnostic, ["severity", "ruleId", "message"], 180),
      ...(diagnostic.location ? { location: previewFields(diagnostic.location, ["file", "line", "column"], 120) } : {}),
      provider: previewFields(diagnostic.provider, ["id", "rule"], 60),
    }), 2100),
    execution: { count: records.length, outcomes: Object.fromEntries(executionOutcomeCounts(records)) },
    unknownCount: unknown.length,
    ...(scope ? {
      scope: {
        mode: scope.mode,
        full: scope.full,
        selectedOwnerCount: (scope.selectedWorkspaceIds ?? scope.selected ?? []).length,
        fallbackReasonCount: scope.fallbackReasons?.length ?? 0,
        fallbackFactCount: scope.fallbackFacts?.length ?? 0,
      },
    } : {}),
    ...(result.freshness ? { freshness: previewFields(result.freshness, ["status"]) } : {}),
    ...(result.configuration ? { configuration: previewFields(result.configuration, ["status"]) } : {}),
  };
}

export function outputDiagnosticSummary({ diagnostics, summary, write }: { diagnostics: readonly Diagnostic[]; summary?: Summary; write: Write }): void {
  const resolvedSummary = summary ?? diagnosticsSummary(diagnostics);
  write(
    `\n${resolvedSummary.problems} problem${resolvedSummary.problems === 1 ? "" : "s"} ` +
      `(${resolvedSummary.errors} errors, ${resolvedSummary.warnings} warnings, ${resolvedSummary.info} info)`,
  );
}

export function outputDiagnostics({ diagnostics, limit, write }: { diagnostics: readonly Diagnostic[]; limit: number; write: Write }): void {
  const sample = diagnosticSample(diagnostics, limit);
  writeAnalysisRows({ items: sample, limit, total: diagnostics.length, label: "findings", pointer: "/diagnostics",
    render: (diagnostic) => `\n${formatDiagnostic(diagnostic)}`, write, clip: false });
}

export function configurationFailure({ command, root, format, issues, write }: {
  command: string; root: string; format?: string; write: Write;
  issues: { field: string; message: string; code?: string; hint?: string }[];
}): CliResult & Record<string, unknown> {
  const errors = issues.map((issue) => ({
    stage: "configuration", field: issue.field, message: issue.message,
    ...(issue.code ? { code: issue.code } : {}),
    ...(issue.hint ? { hint: issue.hint } : {}),
  }));
  const inspection = ["inspect", "options"].includes(command);
  const result = {
    apiVersion: inspection ? "monoatlas.repository-path-inspection/v1" : "monoatlas.analysis/v2",
    ok: false, status: "error", command, root, diagnostics: [], errors,
    summary: diagnosticsSummary([]), providerSummary: diagnosticsSummary([]),
    execution: { apiVersion: "monoatlas.execution/v2", records: [] },
    coverage: null, configuration: { status: "invalid", fingerprint: null },
    repository: null, unknown: [], limitations: [],
    freshness: { status: "unknown", fingerprint: null },
    ...(inspection ? { path: null, analysis: { status: "not-run" } } : {}),
  };
  if (format === "json") writeJson(write, result);
  else {
    write(`MonoAtlas configuration is invalid for "${command}".`);
    write(`Repository root: ${root}`);
    for (const issue of issues) write(`\nERROR${issue.code ? ` ${issue.code}` : ""} ${issue.field}\n${issue.message}` +
      (issue.hint ? `\nHint: ${issue.hint}` : ""));
    write("Review .monoatlas/config.yaml: applications and packages declare ownership and architecture; tooling declares executor inputs. Run init --proposal to review discovery without writing.");
  }
  return result;
}
