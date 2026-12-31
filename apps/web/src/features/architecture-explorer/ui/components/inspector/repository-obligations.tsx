import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";

import type { AnalysisReviewProjection, RepositoryModelInspection } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

type Application = RepositoryModelInspection["ruleApplications"][number];
type RecordValue = Record<string, unknown>;

function record(value: unknown): RecordValue | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : null;
}

function diagnosticPath(diagnostic: RecordValue): string | null {
  const location = record(diagnostic.location);
  const path = location?.file ?? location?.path ?? diagnostic.filePath ?? diagnostic.file ?? diagnostic.path;
  return typeof path === "string" ? path.replaceAll("\\", "/") : null;
}

function targetsPath(path: string | null, targets: readonly string[]): boolean {
  return path !== null && targets.some((target) => {
    const root = target.replaceAll("\\", "/").replace(/\/$/u, "");
    return path === root || path.startsWith(`${root}/`);
  });
}

function diagnosticIdentity(application: Application, diagnostic: RecordValue): string {
  const evidence = record(diagnostic.evidence);
  return JSON.stringify([
    application.id,
    diagnostic.ruleApplicationId ?? evidence?.ruleApplicationId ?? null,
    diagnostic.ruleId ?? diagnostic.code ?? application.ruleId,
    diagnosticPath(diagnostic),
    typeof diagnostic.message === "string" ? diagnostic.message : "A matching diagnostic was reported.",
    diagnostic.severity ?? null,
  ]);
}

function uniqueDiagnostics(application: Application, diagnostics: readonly RecordValue[]): RecordValue[] {
  const unique = new Map<string, RecordValue>();
  for (const diagnostic of diagnostics) {
    const identity = diagnosticIdentity(application, diagnostic);
    if (!unique.has(identity)) unique.set(identity, diagnostic);
  }
  return [...unique.values()];
}

function matchingDiagnostics(application: Application, report: AnalysisReviewProjection | null): RecordValue[] {
  const diagnostics = report?.analysis?.diagnostics.flatMap((entry) => {
    const value = record(entry);
    return value ? [value] : [];
  }) ?? [];
  const exact = uniqueDiagnostics(application, diagnostics.filter((diagnostic) => {
    const evidence = record(diagnostic.evidence);
    return diagnostic.ruleApplicationId === application.id || evidence?.ruleApplicationId === application.id;
  }));
  if (exact.length > 0) return exact;

  return uniqueDiagnostics(application, diagnostics.filter((diagnostic) => {
    const owner = diagnostic.owner;
    const ownerMatches = typeof owner === "string" && owner === application.target.owner;
    return ownerMatches && (diagnostic.ruleId === application.ruleId || diagnostic.code === application.ruleId) &&
      targetsPath(diagnosticPath(diagnostic), application.target.paths);
  }));
}

/** Show modeled requirements separately from the tree classification and analysis evidence. */
export function RepositoryObligations({ applications, treeRole, report, onSelectPath }: {
  applications: readonly Application[];
  treeRole: string | null;
  report: AnalysisReviewProjection | null;
  onSelectPath: (path: string) => void;
}): ReactElement {
  return <section aria-labelledby="repository-obligations-heading" data-testid="repository-obligations">
    <h3 id="repository-obligations-heading" className={cx("inspector-subheading")}>Declared requirements</h3>
    {applications.length === 0
      ? <p className={cx("inspector-intro")}>No rule applications are attached to this inspection.</p>
      : <ul className={cx("inspection-obligations")}>
        {applications.map((application) => {
          const matches = report ? matchingDiagnostics(application, report) : [];
          return <li key={application.id}>
          <strong>{application.ruleId}</strong> <code>{application.id}</code>
          <dl className={cx("inspection-facts")}>
            <div><dt>Applicability</dt><dd>{application.applicability}</dd></div>
            <div><dt>Owner</dt><dd>{application.target.owner}</dd></div>
            <div><dt>Target paths</dt><dd>{application.target.paths.length > 0
              ? application.target.paths.map((target) => <code key={target}>{target}</code>)
              : "No target path is declared."}</dd></div>
          </dl>
          {report && <div className={cx("obligation-evidence")}>
            <strong>{report.freshness.status === "stale" ? "Stale report evidence" : report.freshness.status === "unknown" && report.source.freshness === "current"
              ? "Report says current; review freshness is unknown" : `${report.freshness.status} report evidence`}</strong>
            {matches.length > 0
              ? <ul>{matches.map((diagnostic) => {
                const location = diagnosticPath(diagnostic);
                const message = typeof diagnostic.message === "string" ? diagnostic.message : "A matching diagnostic was reported.";
                return <li key={diagnosticIdentity(application, diagnostic)}>{message}{location && <> <button type="button"
                  className={cx("obligation-location-link")} aria-label={`Open consumer ${location}`} onClick={() => onSelectPath(location)}><code>{location}</code></button></>}</li>;
              })}</ul>
              : <p>No diagnostic matched this application ID, owner, and target path. This does not establish a passing result.</p>}
          </div>}
        </li>;
        })}
      </ul>}
    <p className={cx("inspection-facts")}><strong>Optional tree role:</strong> {treeRole ?? "No role is assigned to this tree location."}</p>
    <p className={cx("inspection-facts")}><strong>Analysis evidence:</strong> {report
      ? `Imported report · review ${report.freshness.status}${report.source.freshness ? ` · report says ${report.source.freshness}` : ""}`
      : "not run; no report is imported."}</p>
  </section>;
}
