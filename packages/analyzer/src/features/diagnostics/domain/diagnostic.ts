export const checkerCertainties = Object.freeze([
  "deterministic",
  "static-approximation",
  "heuristic",
  "runtime-measurement",
  "external-state",
  "semantic-review",
] as const);
export const diagnosticSeverities = Object.freeze(["info", "warning", "error"] as const);

type Severity = typeof diagnosticSeverities[number];
type Certainty = typeof checkerCertainties[number];

type DiagnosticInput = {
  ruleId: string;
  capability: string;
  provider: { id: string; rule?: string; version?: string; [key: string]: unknown };
  severity?: Severity;
  certainty?: Certainty;
  message: string;
  location?: { file?: string; line?: number; column?: number; [key: string]: unknown };
  measured?: Record<string, unknown>;
  evidence?: unknown;
  fix?: Record<string, unknown>;
};

type Diagnostic = Readonly<DiagnosticInput & {
  severity: Severity;
  certainty: Certainty;
}>;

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
}: DiagnosticInput): Diagnostic {
  if (typeof ruleId !== "string" || ruleId.trim() === "") {
    throw new TypeError("Diagnostic ruleId must be a non-empty string.");
  }
  if (typeof capability !== "string" || capability.trim() === "") {
    throw new TypeError("Diagnostic capability must be a non-empty string.");
  }
  if (!provider || typeof provider.id !== "string") {
    throw new TypeError("Diagnostic provider.id must be a string.");
  }
  if (!diagnosticSeverities.includes(severity)) {
    throw new TypeError(`Unknown diagnostic severity: ${severity}`);
  }
  if (!checkerCertainties.includes(certainty)) {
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

export function formatDiagnostic(diagnostic: Pick<Diagnostic, "severity" | "ruleId" | "certainty" | "provider" | "message" | "location">): string {
  const location = diagnostic.location?.file
    ? `${diagnostic.location.file}${diagnostic.location.line ? `:${diagnostic.location.line}${diagnostic.location.column ? `:${diagnostic.location.column}` : ""}` : ""}`
    : null;
  const heading = `${diagnostic.severity.toUpperCase()} ${diagnostic.ruleId}`;
  const metadata = `certainty: ${diagnostic.certainty} | provider: ${diagnostic.provider.id}${diagnostic.provider.rule ? `/${diagnostic.provider.rule}` : ""}`;
  return [heading, location, diagnostic.message, metadata]
    .filter(Boolean)
    .join("\n");
}

export function diagnosticsSummary(diagnostics: readonly Pick<Diagnostic, "severity">[]): { problems: number; errors: number; warnings: number; info: number } {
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
