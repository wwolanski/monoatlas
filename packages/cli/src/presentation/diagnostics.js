import { diagnosticsSummary, formatDiagnostic } from "@repoatlas/analyzer/core";

export function outputDiagnostics({ diagnostics, summary, format, write }) {
  const resolvedSummary = summary ?? diagnosticsSummary(diagnostics);
  if (format === "json") {
    write(JSON.stringify({ diagnostics, summary: resolvedSummary }));
    return;
  }
  for (const diagnostic of diagnostics) {
    write(`\n${formatDiagnostic(diagnostic)}`);
  }
  write(
    `\n${resolvedSummary.problems} problem${resolvedSummary.problems === 1 ? "" : "s"} ` +
      `(${resolvedSummary.errors} errors, ${resolvedSummary.warnings} warnings, ${resolvedSummary.info} info)`,
  );
}

export function configurationFailure({ command, root, format, issues, write }) {
  const errors = issues.map((issue) => ({
    stage: "configuration", field: issue.field, message: issue.message,
    ...(issue.code ? { code: issue.code } : {}),
    ...(issue.hint ? { hint: issue.hint } : {}),
  }));
  const inspection = ["inspect", "options"].includes(command);
  const result = {
    apiVersion: inspection ? "repoatlas.repository-path-inspection/v1" : "repoatlas.analysis/v2",
    ok: false, status: "error", command, root, diagnostics: [], errors,
    summary: diagnosticsSummary([]), providerSummary: diagnosticsSummary([]),
    execution: { apiVersion: "repoatlas.execution/v2", records: [] },
    coverage: null, configuration: { status: "invalid", fingerprint: null },
    repository: null, unknown: [], limitations: [],
    freshness: { status: "unknown", fingerprint: null },
    ...(inspection ? { path: null, analysis: { status: "not-run" } } : {}),
  };
  if (format === "json") write(JSON.stringify(result));
  else {
    write(`RepoAtlas configuration is invalid for "${command}".`);
    write(`Repository root: ${root}`);
    for (const issue of issues) write(`\nERROR${issue.code ? ` ${issue.code}` : ""} ${issue.field}\n${issue.message}` +
      (issue.hint ? `\nHint: ${issue.hint}` : ""));
    write("Review .repoatlas/config.yaml: applications and packages declare ownership and architecture; tooling declares executor inputs. Run init --proposal to review discovery without writing.");
  }
  return result;
}
