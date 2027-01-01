import { ArrowRightIcon } from "@radix-ui/react-icons";
import { Button, Dialog, Table, Tooltip } from "@radix-ui/themes";
import { FlaskConical } from "lucide-react";
import { useRef, useState, type ReactElement } from "react";

import { FileImportField } from "@web/shared/ui/components/file-import-field.js";
import { InlineNotice } from "@web/shared/ui/components/inline-notice.js";
import { RuleBadge } from "@web/shared/ui/components/rule-badge.js";
import { DialogHeading } from "@web/shared/ui/components/view-heading.js";
import { keyedEntries } from "@web/shared/ui/keyed-entries.js";
import { webRoutes } from "@web/shared/ui/routes.js";

import styles from "@web/features/test-system/ui/components/testing-evidence-panel.module.css";
import { normalizeTestingReport } from "@web/features/test-system/ui/model/testing-report.js";
import type { TestingReportView } from "@web/features/test-system/ui/model/testing-report.types.js";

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
  return `${webRoutes.operations}?${query.toString()}`;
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

function renderDetail(value: unknown): string {
  if (typeof value === "string") return value;
  try { return JSON.stringify(value, null, 2) ?? "Not reported"; } catch { return "Not reported"; }
}

function SuitePlans({ plans }: { plans: TestingReportView["suitePlans"] }): ReactElement | null {
  if (!plans.length) return null;
  return <section aria-labelledby="testing-suite-plans"><h3 id="testing-suite-plans">Execution plan and budget</h3>
    {keyedEntries(plans, (plan) => JSON.stringify([plan.owner, plan.suiteId])).map(({ item: plan, key }) => <article className={styles.plan} key={key}>
      <h4>{plan.suiteId} · {plan.owner}</h4>
      <p>{plan.runner} {plan.runnerVersion !== "unspecified" ? plan.runnerVersion : ""} · Environment proof: <code>{plan.environment}</code></p>
      {(plan.matchedPatterns.length > 0 || plan.excludedPatterns.length > 0) && <p>File selection: {plan.matchedPatterns.length ? plan.matchedPatterns.map((pattern) => <code key={pattern}>{pattern} </code>) : "no matching patterns"}
        {plan.excludedPatterns.length > 0 && <> · Excluded: {plan.excludedPatterns.map((pattern) => <code key={pattern}>{pattern} </code>)}</>}</p>}
      <div className={styles.planGrid}>
        <div><h5>Execution policy</h5><pre>{renderDetail(plan.executionPolicy)}</pre></div>
        <div><h5>Budget preview</h5><pre>{plan.executionPolicy === null ? "Execution policy is explicitly disabled for this suite." : plan.budgetPreview === null
          ? "No current host estimate is available. The saved policy is shown separately." : renderDetail(plan.budgetPreview)}</pre>
          <small>A preview is a current host estimate, not recorded execution evidence.</small></div>
      </div>
      {plan.recordedBudgets.length > 0 && <div><h5>Recorded execution budgets</h5><pre>{renderDetail(plan.recordedBudgets)}</pre></div>}
      {plan.variants.length > 0 && <div><h5>Variants</h5><pre>{renderDetail(plan.variants)}</pre></div>}
      {plan.gates.length > 0 && <div><h5>Gates</h5><pre>{renderDetail(plan.gates)}</pre></div>}
      {plan.prerequisites.length > 0 && <div><h5>Prerequisites</h5><ul>{keyedEntries(plan.prerequisites).map(({ item: entry, key }) => <li key={key}>{renderDetail(entry)}</li>)}</ul></div>}
      {plan.missingEvidence.length > 0 && <div role="status"><h5>Missing evidence</h5><ul>{keyedEntries(plan.missingEvidence).map(({ item: entry, key }) => <li key={key}>{renderDetail(entry)}</li>)}</ul></div>}
      {plan.slowestModules.length > 0 && <div><h5>Slowest modules</h5><ul>{keyedEntries(plan.slowestModules).map(({ item: entry, key }) => <li key={key}>{renderDetail(entry)}</li>)}</ul></div>}
      {plan.repairCommands.length > 0 && <div><h5>Repair commands</h5><ul>{plan.repairCommands.map((command) => <li key={command}><code>{command}</code></li>)}</ul></div>}
    </article>)}
  </section>;
}

function FindingDetails({ findings }: { findings: TestingReportView["findings"] }): ReactElement | null {
  if (!findings.length) return null;
  return <section aria-labelledby="testing-report-findings"><h3 id="testing-report-findings">Findings and repairs</h3>
    <ul className={styles.findingList}>{keyedEntries(findings).map(({ item, key }) => <li key={key}>
      <div><RuleBadge code={item.ruleId} /> <strong>{item.status}</strong>{item.message && <p>{item.message}</p>}</div>
      <dl>{item.location && <><dt>Location</dt><dd><code>{item.location}</code></dd></>}
        {item.scope && <><dt>Scope</dt><dd>{item.scope}</dd></>}
        {item.expected && <><dt>Expected</dt><dd>{item.expected}</dd></>}
        {item.observed && <><dt>Observed</dt><dd>{item.observed}</dd></>}
        {item.cause && <><dt>Cause</dt><dd>{item.cause}</dd></>}
        {item.repair && <><dt>Repair</dt><dd>{item.repair}</dd></>}
        {item.verification && <><dt>Verify</dt><dd>{item.verification}</dd></>}</dl>
    </li>)}</ul>
  </section>;
}

export function TestingReportDetails({ report }: { report: TestingReportView }): ReactElement {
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
      {report.errors.length > 0 && <div role="alert"><h4>Errors</h4><ul>{keyedEntries(report.errors).map(({ item: error, key }) =>
        <li key={key}>{error.stage} · {error.code}: {error.message}</li>)}</ul></div>}
      {report.reasons.length > 0 && <><h4>Reasons</h4><ul>{keyedEntries(report.reasons).map(({ item: reason, key }) => <li key={key}>{reason}</li>)}</ul></>}
      <a className={styles.operationLink} href={operationsHref(report)}>Open this operation in the testing workspace</a>
    </section>
    <section aria-labelledby="testing-report-suites"><h3 id="testing-report-suites">Suites</h3><SuiteTable suites={report.suites} />
      {report.suites.some((suite) => suite.participants.length) && <ul aria-label="Suite participants">
        {report.suites.flatMap((suite) => suite.participants.map((participant) => <li key={`${suite.key}:${participant.owner}`}>
          {suite.suiteId}/{suite.variantId}/{suite.shard}: {participant.owner} ({participant.kind})
        </li>))}
      </ul>}
    </section>
    <SuitePlans plans={report.suitePlans} />
    {report.capabilities.length > 0 && <section aria-labelledby="testing-report-capabilities"><h3 id="testing-report-capabilities">Capabilities</h3>
      <ul>{report.capabilities.map((entry) => <li key={entry.name}>{entry.name}: {entry.status}</li>)}</ul>
    </section>}
    {report.coverage.length > 0 && <section aria-labelledby="testing-report-coverage"><h3 id="testing-report-coverage">Code coverage</h3>
      <ul>{keyedEntries(report.coverage, (entry) => JSON.stringify([entry.owner, entry.suiteId, entry.variantId])).map(({ item: coverage, key }) => <li key={key}>
        {coverage.owner} · {coverage.suiteId}/{coverage.variantId}: {coverage.status}
        {Object.entries(coverage.metrics).map(([name, metric]) => <span key={name}> · {name}: {metric === null ? "no metric" : `${metric}%`}</span>)}
        {coverage.missing.length > 0 && <> · Missing: {coverage.missing.join(", ")}</>}
      </li>)}</ul>
    </section>}
    {report.requirements.length > 0 && <section aria-labelledby="testing-report-requirements"><h3 id="testing-report-requirements">Behavior requirements</h3>
      <ul>{report.requirements.map((item) => <li key={item.id}>{item.id}: {item.status}; {item.linkedTests ?? "unknown"} linked, {item.activeTests ?? "unknown"} active, {item.reviewed ? "reviewed" : "review pending"}</li>)}</ul>
    </section>}
    <FindingDetails findings={report.findings} />
    {report.limitations.length > 0 && <section aria-labelledby="testing-report-limitations"><h3 id="testing-report-limitations">Limitations</h3>
      <ul>{keyedEntries(report.limitations).map(({ item, key }) => <li key={key}>{item}</li>)}</ul>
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
        {report && <TestingReportDetails report={report} />}
      </div>
      <footer className={styles.dialogFoot}><span>Imported evidence remains unverified.</span>
        <a className={styles.operationLink} href={operationsHref()}>Open testing commands <ArrowRightIcon /></a></footer>
    </Dialog.Content>
  </Dialog.Root>;
}
