const CERTAINTIES = new Set([
  "deterministic",
  "static-approximation",
  "heuristic",
  "runtime-measurement",
  "external-state",
  "semantic-review",
]);

const SEVERITIES = new Set(["info", "warning", "error"]);

export const checkerCertainties = Object.freeze([...CERTAINTIES]);
export const diagnosticSeverities = Object.freeze([...SEVERITIES]);

export function createDiagnostic({
  ruleId,
  capability,
  provider,
  severity = "error",
  certainty = "deterministic",
  message,
  location,
  measured,
  evidence,
  fix,
}) {
  if (typeof ruleId !== "string" || ruleId.trim() === "") {
    throw new TypeError("Diagnostic ruleId must be a non-empty string.");
  }
  if (typeof capability !== "string" || capability.trim() === "") {
    throw new TypeError("Diagnostic capability must be a non-empty string.");
  }
  if (!provider || typeof provider.id !== "string") {
    throw new TypeError("Diagnostic provider.id must be a string.");
  }
  if (!SEVERITIES.has(severity)) {
    throw new TypeError(`Unknown diagnostic severity: ${severity}`);
  }
  if (!CERTAINTIES.has(certainty)) {
    throw new TypeError(`Unknown diagnostic certainty: ${certainty}`);
  }
  if (typeof message !== "string" || message.trim() === "") {
    throw new TypeError("Diagnostic message must be a non-empty string.");
  }

  return Object.freeze({
    ruleId: ruleId.trim(),
    capability: capability.trim(),
    provider: Object.freeze({ ...provider }),
    severity,
    certainty,
    ...(location ? { location: Object.freeze({ ...location }) } : {}),
    ...(measured ? { measured: Object.freeze({ ...measured }) } : {}),
    message,
    ...(evidence === undefined ? {} : { evidence }),
    ...(fix ? { fix: Object.freeze({ ...fix }) } : {}),
  });
}

export function formatDiagnostic(diagnostic) {
  const location = diagnostic.location?.file
    ? `${diagnostic.location.file}${diagnostic.location.line ? `:${diagnostic.location.line}${diagnostic.location.column ? `:${diagnostic.location.column}` : ""}` : ""}`
    : null;
  const heading = `${diagnostic.severity.toUpperCase()} ${diagnostic.ruleId}`;
  const metadata = `certainty: ${diagnostic.certainty} | provider: ${diagnostic.provider.id}${diagnostic.provider.rule ? `/${diagnostic.provider.rule}` : ""}`;
  return [heading, location, diagnostic.message, metadata]
    .filter(Boolean)
    .join("\n");
}

export function diagnosticsSummary(diagnostics) {
  return diagnostics.reduce(
    (summary, diagnostic) => {
      summary.problems += 1;
      if (diagnostic.severity === "error") summary.errors += 1;
      else if (diagnostic.severity === "warning") summary.warnings += 1;
      else summary.info += 1;
      return summary;
    },
    { problems: 0, errors: 0, warnings: 0, info: 0 },
  );
}
