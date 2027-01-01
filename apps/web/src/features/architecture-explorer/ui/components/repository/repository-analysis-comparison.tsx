import { compareAnalysisReports, readAnalysisReviewReport } from "@monoatlas/analyzer/architecture";
import { useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";

import { FileImportField } from "@web/shared/ui/components/file-import-field.js";
import { InlineNotice } from "@web/shared/ui/components/inline-notice.js";
import { keyedEntries } from "@web/shared/ui/keyed-entries.js";

import styles from "@web/features/architecture-explorer/ui/components/repository/repository-review.module.css";
import { downloadJson, isRecord, list, pretty, text } from "@web/features/architecture-explorer/ui/model/repository-review-model.js";
import type { JsonRecord } from "@web/features/architecture-explorer/ui/model/repository-review.types.js";

import type { AnalysisReportComparison } from "@monoatlas/analyzer/architecture";

type ReportSide = "before" | "after";
type ImportedReport = {
  report: JsonRecord;
  name: string;
  command: string;
  scope: string;
  selectedOwners: string;
  coverage: string;
  selection: string;
  configFingerprint: string;
  inputFingerprint: string;
  freshnessStatus: string;
};
type Difference = { kind: string; value: unknown };
const MAX_REPORT_BYTES = 64 * 1024 * 1024;
const MAX_EVIDENCE_CHARS = 20_000;

function importedReport(report: JsonRecord, name: string): ImportedReport {
  const scope = isRecord(report.scope) ? report.scope : {};
  const owners = list(scope.selectedWorkspaceIds).filter((owner): owner is string => typeof owner === "string");
  const coverage = isRecord(report.coverage) ? report.coverage : {};
  const workspace = isRecord(report.workspace) ? report.workspace : {};
  const selection = isRecord(workspace.selection) ? workspace.selection
    : isRecord(coverage.selection) ? coverage.selection : null;
  const selectionCounts = selection && isRecord(selection.counts) ? selection.counts : {};
  const excludedFiles = typeof selectionCounts.excludedFiles === "number" ? selectionCounts.excludedFiles : 0;
  const excludedDirectories = typeof selectionCounts.excludedDirectories === "number" ? selectionCounts.excludedDirectories : 0;
  const coveredOwners = list(coverage.owners).filter(isRecord);
  const selectedCount = coveredOwners.filter((owner) => owner.selected === true).length;
  const selectedStatusKnown = coveredOwners.every((owner) => typeof owner.selected === "boolean");
  const repositoryChecks = list(coverage.repositoryExecutors).length;
  const freshness = isRecord(report.freshness) ? report.freshness : {};
  return {
    report,
    name,
    command: text(report.command) || "unknown command",
    scope: text(scope.mode) || "unknown scope",
    selectedOwners: owners.length ? owners.join(", ") : "all or unspecified owners",
    coverage: coveredOwners.length || repositoryChecks
      ? `${coveredOwners.length} owner records${selectedStatusKnown ? ` · ${selectedCount} selected` : ""} · ${repositoryChecks} repository checks`
      : "coverage details unavailable",
    selection: selection
      ? `${text(selection.status) || "observed"} · ${text(selection.digest) || "digest unavailable"}` +
        (typeof selectionCounts.excludedFiles === "number" || typeof selectionCounts.excludedDirectories === "number"
          ? ` · ${excludedFiles} files / ${excludedDirectories} directories excluded` : "")
      : "selection evidence unavailable (older report)",
    configFingerprint: text(isRecord(report.configuration) ? report.configuration.fingerprint : "") || "unknown",
    inputFingerprint: text(freshness.fingerprint) || "unknown",
    freshnessStatus: text(freshness.status) || "unknown",
  };
}

function compareSafely(before: ImportedReport | null, after: ImportedReport | null): { value: AnalysisReportComparison | null; error: string } {
  if (!before || !after) return { value: null, error: "" };
  try {
    return { value: compareAnalysisReports(before.report, after.report), error: "" };
  } catch (error) {
    return { value: null, error: error instanceof Error ? error.message : "MonoAtlas could not compare these reports." };
  }
}

function summary(value: unknown): string {
  if (!isRecord(value)) return text(value) || pretty(value);
  const location = isRecord(value.location) ? value.location : {};
  const owner = isRecord(value.owner)
    ? [text(value.owner.kind), text(value.owner.applicationId), text(value.owner.unitId), text(value.owner.packageId)].filter(Boolean).join(":")
    : text(value.owner);
  const parts = [
    text(value.ruleId ?? value.id),
    owner,
    text(value.filePath ?? value.path ?? location.file ?? location.path),
    text(value.specifier ?? value.key ?? value.executor),
    text(value.message ?? value.status ?? value.severity ?? value.surface),
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : Object.keys(value).slice(0, 5).map((key) => `${key}: ${text(value[key]) || "recorded"}`).join(" · ");
}

function differencePage(changes: JsonRecord, limit: number): { rows: Difference[]; total: number } {
  const groups = [
    { kind: "Introduced", values: list(changes.introduced) },
    { kind: "Resolved", values: list(changes.resolved) },
    { kind: "Changed", values: list(changes.changed) },
  ];
  const rows: Difference[] = [];
  for (const group of groups) {
    for (const value of group.values) {
      if (rows.length >= limit) break;
      rows.push({ kind: group.kind, value });
    }
  }
  return { rows, total: groups.reduce((count, group) => count + group.values.length, 0) };
}

function boundedPretty(value: unknown): string {
  try {
    const serialized = JSON.stringify(value, null, 2);
    if (serialized === undefined) return String(value);
    return serialized.length > MAX_EVIDENCE_CHARS
      ? `${serialized.slice(0, MAX_EVIDENCE_CHARS)}\n… evidence truncated; download the full comparison for complete data.`
      : serialized;
  } catch {
    return "Evidence could not be displayed.";
  }
}

function DifferenceRow({ difference }: { difference: Difference }): ReactElement {
  const value = isRecord(difference.value) ? difference.value : {};
  const before = value.before;
  const after = value.after;
  const changedPair = before !== undefined || after !== undefined;
  const label = changedPair ? `${summary(before)} → ${summary(after)}` : summary(difference.value);
  return <li className={styles.differenceRow}>
    <span className={styles.differenceKind} data-kind={difference.kind.toLowerCase()}>{difference.kind}</span>
    <span className={styles.differenceSummary}>{label}</span>
    <details>
      <summary>Evidence</summary>
      <pre>{boundedPretty(changedPair ? { before, after } : difference.value)}</pre>
    </details>
  </li>;
}

function ComparisonSection({ title, status, changes: input }: { title: string; status: string; changes: unknown }): ReactElement {
  const [limit, setLimit] = useState(20);
  const changes = isRecord(input) ? input : {};
  const { rows, total } = differencePage(changes, limit);
  const unchanged = typeof changes.unchangedCount === "number" ? changes.unchangedCount : null;
  const available = status !== "unknown" && status !== "unavailable";
  return <section className={styles.comparisonSection}>
    <div className={styles.sectionHeading}><h4>{title}</h4><span className={styles.badge}>{status}</span></div>
    {available ? <p className={styles.legend}>{list(changes.introduced).length} introduced · {list(changes.resolved).length} resolved · {list(changes.changed).length} changed{unchanged === null ? "" : ` · ${unchanged} unchanged`}</p>
      : <p className={styles.legend}>This comparison is unavailable from the evidence in these reports.</p>}
    {available && total > 0 && <>
      <ol className={styles.differenceList}>{keyedEntries(rows, (difference) => `${difference.kind}:${JSON.stringify(difference.value)}`).map(({ item: difference, key }) => <DifferenceRow key={key} difference={difference} />)}</ol>
      {total > limit && <button type="button" className={styles.showDifferences} onClick={() => setLimit((current) => current + 20)}>Show next {Math.min(20, total - limit)} differences</button>}
    </>}
    {available && rows.length === 0 && <p className={styles.empty}>No recorded changes.</p>}
  </section>;
}

function reportLabel(side: ReportSide): string {
  return side === "before" ? "Before" : "After";
}

export function RepositoryAnalysisComparison({ children }: { children: (panel: ReactElement) => ReactNode }): ReactNode {
  const reads = useRef({ before: 0, after: 0 });
  const [beforeReport, setBeforeReport] = useState<ImportedReport | null>(null);
  const [afterReport, setAfterReport] = useState<ImportedReport | null>(null);
  const [beforeDraft, setBeforeDraft] = useState("");
  const [afterDraft, setAfterDraft] = useState("");
  const [error, setError] = useState("");
  const comparison = useMemo(() => compareSafely(beforeReport, afterReport), [beforeReport, afterReport]);

  const importSource = (source: string, name: string, side: ReportSide, byteLength: number): void => {
    if (byteLength > MAX_REPORT_BYTES) {
      setError(`${reportLabel(side)} report exceeds the 64 MB comparison import limit. For larger reports, use Operations review and select the report files there.`);
      return;
    }
    try {
      const projection = readAnalysisReviewReport(source);
      if (projection.validation.status === "invalid") {
        setError(`${reportLabel(side)} report: ${projection.validation.issues.map((issue) => issue.message).join(" ")}`);
        return;
      }
      if (!isRecord(projection.report)) {
        setError(`${reportLabel(side)} report did not contain an analysis report object.`);
        return;
      }
      const candidate = importedReport(projection.report, name);
      if (side === "before") setBeforeReport(candidate);
      else setAfterReport(candidate);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `${reportLabel(side)} report could not be read.`);
    }
  };

  const onFile = async (file: File, side: ReportSide): Promise<void> => {
    const request = ++reads.current[side];
    try {
      if (file.size > MAX_REPORT_BYTES) {
        setError(`${reportLabel(side)} report exceeds the 64 MB comparison import limit. For larger reports, use Operations review and select the report files there.`);
        return;
      }
      const source = await file.text();
      if (request !== reads.current[side]) return;
      importSource(source, file.name, side, file.size);
      if (side === "before") setBeforeDraft(""); else setAfterDraft("");
    } catch (cause) {
      if (request !== reads.current[side]) return;
      setError(cause instanceof Error ? `Could not read ${file.name}. ${cause.message}` : `Could not read ${file.name}.`);
    }
  };

  const onPaste = (source: string, side: ReportSide): void => {
    reads.current[side] += 1;
    if (side === "before") setBeforeDraft(source); else setAfterDraft(source);
    if (!source.trim()) {
      if (side === "before") setBeforeReport(null);
      else setAfterReport(null);
      setError("");
      return;
    }
    importSource(source, `${reportLabel(side).toLowerCase()} report JSON`, side, new TextEncoder().encode(source).byteLength);
  };

  const clear = (): void => {
    reads.current.before += 1;
    reads.current.after += 1;
    setBeforeReport(null);
    setAfterReport(null);
    setBeforeDraft("");
    setAfterDraft("");
    setError("");
  };

  const panel = <section className={styles.section} aria-label="Before and after analysis comparison">
    <div className={styles.sectionHeading}><div><h3>Compare two analysis reports</h3><span className={styles.badge}>{comparison.value?.status ?? ((error || comparison.error) ? "comparison unavailable" : "waiting for reports")}</span></div></div>
    <p className={styles.legend}>Choose a baseline and a later run of the same check to compare findings, policy, dependencies and verification coverage.</p>
    <div className={styles.reportInputs} aria-label="Import comparison reports">
      {(["before", "after"] as const).map((side) => {
        const report = side === "before" ? beforeReport : afterReport;
        return <div key={side} className={styles.reportSlot}>
          <h4>{side === "before" ? "Baseline" : "After the change"}</h4>
          <FileImportField label={`Choose ${side} report`} inputLabel={`Choose ${side} report JSON`} hint="Drop an analysis report · JSON up to 64 MiB" onFile={(file) => void onFile(file, side)} />
          {report && <div className={styles.reportMeta}><strong title={report.name}>{report.name}</strong><span>{report.command} · {report.scope}</span>
            <span>Owners: {report.selectedOwners}</span><span>Coverage: {report.coverage}</span><span>Repository selection: {report.selection}</span><span title={report.configFingerprint}>Config: {report.configFingerprint}</span>
            <span data-state={report.freshnessStatus}>Input: {report.freshnessStatus} · {report.inputFingerprint}</span></div>}
          <details className={styles.disclosure}><summary>Paste {side} report</summary><label>{reportLabel(side)} report JSON<textarea aria-label={`${reportLabel(side)} report JSON`} rows={4} value={side === "before" ? beforeDraft : afterDraft} onChange={(event) => onPaste(event.target.value, side)} /></label></details>
        </div>;
      })}
    </div>
    {error && <InlineNotice tone="error">{error}</InlineNotice>}
    {(beforeReport || afterReport) && <button type="button" className={styles.clearComparison} onClick={clear}>Clear reports</button>}
    {!beforeReport || !afterReport ? null
      : comparison.error ? <InlineNotice tone="error">Could not compare the selected reports. {comparison.error}</InlineNotice>
        : comparison.value && <>
          <div className={styles.comparisonActions}><strong>Analysis changes</strong><button type="button" onClick={() => downloadJson("monoatlas-analysis-comparison.json", pretty(comparison.value))}>Download full comparison</button></div>
          <div className={styles.comparisonGrid}>
            <ComparisonSection title="Findings" status={comparison.value.findings.status ?? comparison.value.status} changes={comparison.value.findings} />
            <ComparisonSection title="Rule policy" status={text(comparison.value.policyChanges.status)} changes={comparison.value.policyChanges} />
            <ComparisonSection title="Dependencies" status={text(comparison.value.dependencies.status)} changes={comparison.value.dependencies} />
            <ComparisonSection title="Public package entries" status={text(comparison.value.publicContracts.status)} changes={comparison.value.publicContracts} />
            <ComparisonSection title="Verification" status={text(comparison.value.verification.status)} changes={comparison.value.verification} />
          </div>
          <div className={styles.comparisonFreshness}>
            <strong>Evidence conditions</strong>
            <span>Before input: {text((comparison.value.freshness.before as JsonRecord | undefined)?.status) || "unknown"}</span>
            <span>After input: {text((comparison.value.freshness.after as JsonRecord | undefined)?.status) || "unknown"}</span>
            <span>Source changed: {comparison.value.freshness.sourceChanged === null ? "unknown" : comparison.value.freshness.sourceChanged ? "yes" : "no"}</span>
          </div>
          {comparison.value.findings.status === "partial" && <p className={styles.notice}>Finding changes may reflect different scopes, checks, coverage or incomplete provider results. Review the conditions below before treating a finding as fixed.</p>}
          {comparison.value.limitations.length > 0 && <details className={styles.disclosure} open={comparison.value.findings.status === "partial"}>
            <summary>Comparison limitations ({comparison.value.limitations.length})</summary>
            <ul className={styles.limitations}>{comparison.value.limitations.map((limitation) => <li key={limitation}>{limitation}</li>)}</ul>
          </details>}
        </>}
  </section>;
  return children(panel);
}
