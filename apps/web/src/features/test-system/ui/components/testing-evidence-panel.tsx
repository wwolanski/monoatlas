import { Button, Dialog, Table } from "@radix-ui/themes";
import { useState, type ChangeEvent, type ReactElement } from "react";

import { normalizeTestingReport } from "@web/features/test-system/ui/model/testing-report.js";
import type { TestingReportView } from "@web/features/test-system/ui/model/testing-report.types.js";

function SuiteTable({ suites }: { suites: TestingReportView["suites"] }): ReactElement {
  if (!suites.length) return <p>No suite details are present in this report.</p>;
  return <Table.Root variant="surface" size="1">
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
  </Table.Root>;
}

function ReportDetails({ report }: { report: TestingReportView }): ReactElement {
  return <div className="testingReport">
    <section aria-labelledby="testing-report-status"><h3 id="testing-report-status">Evidence status</h3>
      <p><strong>{report.kind === "inspection" ? "Configuration inspected; tests were not run"
        : report.reportedPassed ? "Report claims passed; uploaded provenance has not been verified" : `Evidence not accepted (${report.status})`}</strong></p>
      <p>Reported freshness: {report.freshness} · Provenance: {report.trust}</p>
      {report.gateId && <p>Gate: {report.gateId}</p>}
      {report.fingerprint && <p>Fingerprint: <code>{report.fingerprint}</code></p>}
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
      <ul>{report.findings.map((item, index) => <li key={`${item.ruleId}:${index}`}>{item.ruleId}: {item.status}{item.message && ` — ${item.message}`}</li>)}</ul>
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

  async function loadReport(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    setFilename(file.name);
    try {
      const parsed: unknown = JSON.parse(await file.text());
      setReport(normalizeTestingReport(parsed));
      setError(null);
    } catch (cause) {
      setReport(null);
      setError(cause instanceof Error ? cause.message : "The report could not be read.");
    }
  }

  return <Dialog.Root>
    <Dialog.Trigger><Button variant="soft">Testing report</Button></Dialog.Trigger>
    <Dialog.Content maxWidth="900px">
      <Dialog.Title>Test system</Dialog.Title>
      <Dialog.Description>Inspect a RepoAtlas testing report. Loading JSON never runs project code or verifies the report&apos;s CI origin.</Dialog.Description>
      <label htmlFor="testing-report-file">RepoAtlas inspection or gate report</label>
      <input id="testing-report-file" type="file" accept="application/json,.json" onChange={(event) => { void loadReport(event); }} />
      {filename && <p>File: {filename}</p>}
      {error && <p role="alert">{error}</p>}
    {report && <ReportDetails report={report} />}
    </Dialog.Content>
  </Dialog.Root>;
}
