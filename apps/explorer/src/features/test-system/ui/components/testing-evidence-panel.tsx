
import { workspaceRoutes } from "@monoatlas/workspace-routes";
import { ArrowRightIcon } from "@radix-ui/react-icons";
import { Button, Dialog, Table, Tooltip } from "@radix-ui/themes";
import { FlaskConical } from "lucide-react";
import { useRef, useState, type ReactElement } from "react";

import { FileImportField } from "@explorer/shared/ui/components/file-import-field.js";
import { InlineNotice } from "@explorer/shared/ui/components/inline-notice.js";
import { RuleBadge } from "@explorer/shared/ui/components/rule-badge.js";
import { DialogHeading } from "@explorer/shared/ui/components/view-heading.js";

import styles from "@explorer/features/test-system/ui/components/testing-evidence-panel.module.css";
import { normalizeTestingReport } from "@explorer/features/test-system/ui/model/testing-report.js";
import type { TestingReportView } from "@explorer/features/test-system/ui/model/testing-report.types.js";

const MAX_REPORT_BYTES = 5 * 1024 * 1024;
const TESTING_TOPICS = new Set(["inspect", "discover", "run", "verify", "import", "schema", "example"]);

function operationsHref(report?: TestingReportView): string {
  const query = new URLSearchParams({ command: "tests", topic: "inspect", format: "json" });
  if (report?.kind === "gate" && report.gateId) {
    query.set("topic", "run");
    query.set("gate", report.gateId);
  } else if (report?.kind === "discovery" && report.suiteId) {
    query.set("topic", "discover");
    query.set("suite", report.suiteId);
    if (report.variantId) query.set("variant", report.variantId);
  } else if (report?.kind === "import" && report.evidencePath) {
    query.set("topic", "import");
    query.set("evidence", report.evidencePath);
  } else if (report?.operation && TESTING_TOPICS.has(report.operation)) {
    query.set("topic", report.operation);
  }
  return `${workspaceRoutes.operations}?${query.toString()}`;
}

function SuiteTable({ suites }: { suites: TestingReportView["suites"] }): ReactElement {
  if (!suites.length) return <p>No suite details are present in this report.</p>;
  return <div className={styles.reportTable}><Table.Root variant="surface" size="1">
    <Table.Header><Table.Row><Table.ColumnHeaderCell>Suite</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Variant / shard</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Owner / level</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Runner / status</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Cases</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Outcomes</Table.ColumnHeaderCell></Table.Row></Table.Header>
    <Table.Body>{suites.map((suite) => <Table.Row key={suite.key}>
      <Table.RowHeaderCell>{suite.suiteId}<br /><small>Expected: {suite.expectedLocation}</small></Table.RowHeaderCell>
      <Table.Cell>{suite.variantId}<br /><small>Shard: {suite.shard}</small></Table.Cell>
      <Table.Cell>{suite.owner}<br /><small>{suite.level}</small></Table.Cell>
      <Table.Cell>{suite.runner}<br /><small>{suite.status} · {suite.freshness}</small>
        {suite.fingerprint && <><br /><small>Hash: <code>{suite.fingerprint}</code></small></>}</Table.Cell>
      <Table.Cell>{suite.cases === null ? "Unknown" : `${suite.cases} cases`}
        <br /><small>{suite.unassigned ?? "Unknown"} unassigned · {suite.undiscovered ?? "Unknown"} undiscovered</small></Table.Cell>
      <Table.Cell>{suite.skipped ?? "Unknown"} skipped<br /><small>{suite.flaky ?? "Unknown"} flaky · {suite.quarantine ?? "Unknown"} quarantined</small></Table.Cell>
    </Table.Row>)}</Table.Body>
  </Table.Root></div>;
}

function ReportDetails({ report }: { report: TestingReportView }): ReactElement {
  return <div className={styles.testingReport}>
    <section aria-labelledby="testing-report-status"><h3 id="testing-report-status">Evidence status</h3>
      <p><strong>{report.kind === "inspection" ? "Configuration inspected; tests were not run"
        : report.kind === "discovery" ? `Discovery result (${report.status}); test execution was not requested`
          : report.kind === "import" ? `Evidence import result (${report.status}); local acceptance has not been verified`
            : report.kind === "operation" ? `Testing operation ${report.operation ?? "unknown"} reports ${report.status}; uploaded result is unverified`
              : report.reportedPassed ? "Report claims passed; uploaded provenance has not been verified" : `Evidence not accepted (${report.status})`}</strong></p>
      <p>Reported freshness: {report.freshness} · Provenance: {report.trust}</p>
      {report.truncated && <p role="status">This report contains more detail than the viewer displays. The largest lists are capped to keep the page responsive.</p>}
      {report.gateId && <p>Gate: {report.gateId}</p>}
      {report.suiteId && <p>Suite: {report.suiteId}{report.variantId ? ` · Variant: ${report.variantId}` : ""}</p>}
      {report.evidencePath && <p>Evidence file: <code>{report.evidencePath}</code></p>}
      {report.fingerprint && <p>Fingerprint: <code>{report.fingerprint}</code></p>}
      {report.selectedFiles.length > 0 && <><p>Selected test files: {report.selectedFiles.length}</p>
        <ul aria-label="Selected test files">{report.selectedFiles.map((file) => <li key={file}><code>{file}</code></li>)}</ul></>}
      {report.errors.length > 0 && <div role="alert"><h4>Errors</h4><ul>{report.errors.map((error, index) =>
        <li key={`${error.code}:${index}`}>{error.stage} · {error.code}: {error.message}</li>)}</ul></div>}
      {report.reasons.length > 0 && <><h4>Reasons</h4><ul>{report.reasons.map((reason, index) => <li key={`${index}:${reason}`}>{reason}</li>)}</ul></>}
      <a className={styles.operationLink} href={operationsHref(report)}>Open this operation in the testing workspace</a>
    </section>
    <section aria-labelledby="testing-report-suites"><h3 id="testing-report-suites">Suites</h3><SuiteTable suites={report.suites} />
      {report.suites.some((suite) => suite.participants.length) && <ul aria-label="Suite participants">
        {report.suites.flatMap((suite) => suite.participants.map((participant) => <li key={`${suite.key}:${participant.owner}`}>
          {suite.suiteId}/{suite.variantId}/{suite.shard}: {participant.owner} ({participant.kind})
        </li>))}
      </ul>}
    </section>
    {report.capabilities.length > 0 && <section aria-labelledby="testing-report-capabilities"><h3 id="testing-report-capabilities">Capabilities</h3>
      <ul>{report.capabilities.map((entry) => <li key={entry.name}>{entry.name}: {entry.status}</li>)}</ul>
    </section>}
    {report.coverage.length > 0 && <section aria-labelledby="testing-report-coverage"><h3 id="testing-report-coverage">Code coverage</h3>
      <ul>{report.coverage.map((coverage, index) => <li key={`${coverage.owner}:${coverage.suiteId}:${coverage.variantId}:${index}`}>
        {coverage.owner} · {coverage.suiteId}/{coverage.variantId}: {coverage.status}
        {Object.entries(coverage.metrics).map(([name, metric]) => <span key={name}> · {name}: {metric === null ? "no metric" : `${metric}%`}</span>)}
        {coverage.missing.length > 0 && <> · Missing: {coverage.missing.join(", ")}</>}
      </li>)}</ul>
    </section>}
    {report.requirements.length > 0 && <section aria-labelledby="testing-report-requirements"><h3 id="testing-report-requirements">Behavior requirements</h3>
      <ul>{report.requirements.map((item) => <li key={item.id}>{item.id}: {item.status}; {item.linkedTests ?? "unknown"} linked, {item.activeTests ?? "unknown"} active, {item.reviewed ? "reviewed" : "review pending"}</li>)}</ul>
    </section>}
    {report.findings.length > 0 && <section aria-labelledby="testing-report-findings"><h3 id="testing-report-findings">Findings</h3>
      <ul>{report.findings.map((item, index) => <li key={`${item.ruleId}:${index}`}><RuleBadge code={item.ruleId} /> {item.status}{item.message && ` — ${item.message}`}</li>)}</ul>
    </section>}
    {report.limitations.length > 0 && <section aria-labelledby="testing-report-limitations"><h3 id="testing-report-limitations">Limitations</h3>
      <ul>{report.limitations.map((item, index) => <li key={`${index}:${item}`}>{item}</li>)}</ul>
    </section>}
  </div>;
}

export function TestingEvidencePanel(): ReactElement {
  const [report, setReport] = useState<TestingReportView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filename, setFilename] = useState<string | null>(null);

  const latest = useRef(0);
  const [reading, setReading] = useState(false);

  async function loadReport(file: File): Promise<void> {
    const request = ++latest.current;
    setReading(false);
    setFilename(file.name);
    setReport(null);
    setError(null);
    if (file.size > MAX_REPORT_BYTES) {
      setError("Choose a report smaller than 5 MB. Export a focused report from matlas tests and try again.");
      return;
    }
    try {
      setReading(true);
      const source = await file.text();
      if (request !== latest.current) return;
      const parsed: unknown = JSON.parse(source);
      setReport(normalizeTestingReport(parsed));
      setError(null);
    } catch (cause) {
      if (request !== latest.current) return;
      setReport(null);
      setError(cause instanceof Error ? cause.message : "The report could not be read.");
    } finally { if (request === latest.current) setReading(false); }
  }

  return <Dialog.Root>
    <Tooltip content="Testing report"><Dialog.Trigger><Button variant="ghost" aria-label="Testing report" color="gray" size="2"><FlaskConical size={17} aria-hidden="true" /></Button></Dialog.Trigger></Tooltip>
    <Dialog.Content className={styles.dialog} maxWidth={report ? "1020px" : "680px"}>
      <DialogHeading title="Testing report" description="Inspect suite results, coverage gaps and the source of the evidence."
        icon={<FlaskConical />} tone="teal" closeLabel="Close testing report" />
      <div className={styles.dialogBody}>
        <FileImportField label={report ? "Replace report" : "Choose testing report"} inputLabel="MonoAtlas testing JSON report"
          hint="Drop an inspection, discovery, import, operation or gate report · JSON up to 5 MiB" onFile={(file) => { void loadReport(file); }} />
        {filename && <p className={styles.filename} role="status">{reading ? "Reading" : "File:"} {filename}</p>}
        {error && <InlineNotice tone="error">{error}</InlineNotice>}
        {report && <ReportDetails report={report} />}
      </div>
      <footer className={styles.dialogFoot}><span>Imported evidence remains unverified.</span>
        <a className={styles.operationLink} href={operationsHref()}>Open testing commands <ArrowRightIcon /></a></footer>
    </Dialog.Content>
  </Dialog.Root>;
}
