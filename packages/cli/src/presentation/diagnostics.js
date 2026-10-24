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

function outputConfigurationScope(scope, write) {
  write("\n=== analysis scope ===");
  if (!scope || scope.status === "invalid") {
    write("Configuration scope is unavailable because preflight failed.");
    return;
  }
  const exclusions = [...(scope.exclusions ?? []), ...(scope.command?.exclusions ?? [])];
  if (exclusions.length === 0) {
    write("No explicit scope exclusions were declared.");
    return;
  }
  write(`${exclusions.length} declared or command-selected scope exclusion${exclusions.length === 1 ? "" : "s"}:`);
  for (const entry of exclusions) {
    const values = entry.values?.length ? ` (${entry.values.join(", ")})` : "";
    write(`- ${entry.field}: ${entry.reason}${values}`);
  }
}

export function configurationFailure({ command, root, format, issues, write }) {
  const errors = issues.map((issue) => ({
    stage: "configuration",
    field: issue.field,
    message: issue.message,
    ...(issue.code ? { code: issue.code } : {}),
    ...(issue.hint ? { hint: issue.hint } : {}),
  }));

  if (format === "json") {
    write(
      JSON.stringify({
        apiVersion: ["inspect", "options"].includes(command) ? "repoatlas.path-inspection/v2" : "repoatlas.analysis/v1",
        command,
        root,
        diagnostics: [],
        errors,
        lint: [],
        execution: { apiVersion: "repoatlas.execution/v1", records: [] },
        coverage: null,
        configuration: { apiVersion: "repoatlas.configuration-scope/v1", status: "invalid", exclusions: [], command: { name: command, exclusions: [] } },
        summary: diagnosticsSummary([]),
        providerSummary: diagnosticsSummary([]),
      }),
    );
  } else {
    write("\n=== configuration ===");
    write(`RepoAtlas configuration is invalid for "${command}".`);
    write(`Repository root: ${root}`);
    for (const issue of issues) {
      write(
        `\nERROR${issue.code ? ` ${issue.code}` : ""} ${issue.field}\n${issue.message}` +
          (issue.hint ? `\nHint: ${issue.hint}` : ""),
      );
    }
    outputConfigurationScope(null, write);
    if (issues.some((issue) => issue.field !== ".repoatlas/config.yaml")) {
      write(
        "\nEdit .repoatlas/config.yaml: `paths` describe your repository layout, " +
          "while `tools` select the projects used by individual providers. " +
          "Use null for an optional features, packages, or tests directory that " +
          "this repository does not have. `repoatlas init` adopts detected frontend " +
          "TypeScript projects for typed ESLint and typecheck; it creates " +
          "`.repoatlas/tsconfig.json` only as a fallback when none exists.",
      );
    }
  }

  return {
    apiVersion: ["inspect", "options"].includes(command) ? "repoatlas.path-inspection/v2" : "repoatlas.analysis/v1",
    ok: false,
    command,
    diagnostics: [],
    errors,
    lintResults: [],
    execution: { apiVersion: "repoatlas.execution/v1", records: [] },
    coverage: null,
    configuration: { apiVersion: "repoatlas.configuration-scope/v1", status: "invalid", exclusions: [], command: { name: command, exclusions: [] } },
  };
}

export { outputConfigurationScope };
