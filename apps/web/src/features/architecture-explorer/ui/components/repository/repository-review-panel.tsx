import { compareRepositoryDesigns, getRepositoryDesignGraphs, readAnalysisReviewReport, resolveRepositoryModel } from "@monoatlas/analyzer/architecture";
import { Tabs } from "@radix-ui/themes";
import { useEffect, useMemo, useRef, useState } from "react";

import { FileImportField } from "@web/shared/ui/components/file-import-field.js";
import { InlineNotice } from "@web/shared/ui/components/inline-notice.js";
import { keyedEntries } from "@web/shared/ui/keyed-entries.js";

import { RepositoryAnalysisComparison } from "@web/features/architecture-explorer/ui/components/repository/repository-analysis-comparison.js";
import styles from "@web/features/architecture-explorer/ui/components/repository/repository-review.module.css";
import { downloadJson, edgeOwner, emptyFilters, isRecord, list, matchesFinding, matchesFilters, pretty, text, validateChangePlan } from "@web/features/architecture-explorer/ui/model/repository-review-model.js";
import type { Filters, JsonRecord, RepositoryReviewProps } from "@web/features/architecture-explorer/ui/model/repository-review.types.js";

import type { AnalysisReviewProjection } from "@monoatlas/analyzer/architecture";
import type { ReactElement, ReactNode } from "react";


type EvidenceView = "imports" | "allowedDependencies" | "ports" | "api";
const PAGE_SIZE = 200;
const views: EvidenceView[] = ["imports", "allowedDependencies", "ports", "api"];

function edgeValues(view: EvidenceView, projection: AnalysisReviewProjection | null, designGraphs: ReturnType<typeof getRepositoryDesignGraphs>): readonly unknown[] {
  const graphs = projection?.graphs;
  if (view === "imports") return graphs?.imports.edges ?? designGraphs.imports.edges;
  if (view === "allowedDependencies") return designGraphs.allowedDependencies.declarations;
  if (view === "ports") return [...designGraphs.ports.unitGraphs, ...designGraphs.ports.packageGraphs, ...designGraphs.ports.serverDeclarations, ...(graphs?.ports.sources ?? [])];
  return [...designGraphs.api.nodes, ...designGraphs.api.edges, ...(graphs ? [...graphs.api.entries, ...graphs.api.declarationEntries] : [])];
}

function findings(projection: AnalysisReviewProjection): unknown[] {
  if (projection.analysis) return [...projection.analysis.diagnostics];
  if (!isRecord(projection.report)) return [];
  return list(projection.report.diagnostics ?? projection.report.findings);
}

function Finding({ value }: { value: unknown }): ReactElement {
  const item = isRecord(value) ? value : {};
  const location = isRecord(item.location) ? item.location : {};
  const provider = isRecord(item.provider) ? item.provider : {};
  const evidence = isRecord(item.evidence) ? item.evidence : {};
  const repair = isRecord(item.fix) ? item.fix : {};
  const chain = list(evidence.chain ?? evidence.importChain ?? item.chain);
  return <article className={styles.finding}>
    <div className={styles.findingHeading}><strong>{text(item.ruleId ?? item.code) || "Finding"}</strong><span>{text(item.status ?? item.state ?? item.severity) || "reported"}</span></div>
    <p>{text(item.message) || pretty(value)}</p>
    <dl><dt>Source</dt><dd>{text(item.filePath ?? location.file ?? item.file ?? item.path) || "No file location"}{(location.line ?? item.line) ? `:${text(location.line ?? item.line)}` : ""}</dd>
      <dt>Provider</dt><dd>{[text(provider.id), text(provider.rule)].filter(Boolean).join(" / ") || text(item.provenance ?? evidence.provenance) || "Analysis report"}</dd>
      <dt>Repair</dt><dd>{text(item.repair) || text(repair.message ?? repair.hint) || (Object.keys(repair).length ? pretty(repair) : "Review the rule contract and evidence above.")}</dd></dl>
    <details><summary>Evidence{chain.length > 0 ? " and chain" : ""}</summary><pre>{pretty(evidence)}</pre>{chain.length > 0 && <pre>{pretty(chain)}</pre>}</details>
  </article>;
}

function StatusLegend({ projection }: { projection: AnalysisReviewProjection | null }): ReactElement {
  const report = isRecord(projection?.report) ? projection?.report : {};
  const coverage = projection?.analysis?.coverage ?? report.coverage;
  const statuses: Array<[string, string]> = [["disabled", "Disabled"], ["excepted", "Excepted"], ["ignored", "Excluded from discovery"], ["unknown", "Unknown"], ["error", "Error"], ["not-run", "Not run"]];
  const collect = (value: unknown): JsonRecord[] => {
    if (Array.isArray(value)) return value.flatMap(collect);
    if (!isRecord(value)) return [];
    const found = ["status", "execution", "outcome"].some((key) => typeof value[key] === "string") ? [value] : [];
    return [...found, ...Object.values(value).flatMap(collect)];
  };
  const source = collect(coverage);
  return <div className={styles.statusLegend} aria-label="Evidence states">{statuses.map(([status, label]) => {
    const entries = source.filter((entry) => entry.status === status || entry.execution === status || entry.outcome === status);
    return <span key={status} data-state={status}>{label}<b>{entries.length}</b></span>;
  })}</div>;
}

function AnalysisProblems({ projection }: { projection: AnalysisReviewProjection }): ReactElement {
  const analysis = projection.analysis;
  const problems: Array<{ category: string; source: string; value: unknown }> = [];
  const add = (category: string, source: string, values: readonly unknown[]): void => values.forEach((value) => problems.push({ category, source, value }));
  add("Provider error", "analysis.errors", analysis?.errors ?? []);
  add("Unknown analysis evidence", "analysis.unknown", analysis?.unknown ?? []);
  if (projection.graphs) {
    add("Import graph error", projection.graphs.imports.provenance ?? "analysis.graph", projection.graphs.imports.errors);
    add("Unknown import evidence", projection.graphs.imports.provenance ?? "analysis.graph", projection.graphs.imports.unknown);
    add("API graph error", projection.graphs.api.provenance ?? "analysis.graph.packageContractFacts", projection.graphs.api.errors);
    add("Unknown API evidence", projection.graphs.api.provenance ?? "analysis.graph.packageContractFacts", projection.graphs.api.unknown);
    for (const source of projection.graphs.ports.sources) {
      add("Ports graph error", source.provenance, list(source.graph.errors));
      add("Unknown ports evidence", source.provenance, list(source.graph.unknown));
    }
  }
  const execution = isRecord(analysis?.execution) ? analysis.execution : {};
  add("Execution record", "analysis.execution.records", list(execution.records).filter((record) => isRecord(record) && ["disabled", "excepted", "unknown", "error", "not-run"].includes(text(record.status))));
  return <section className={styles.section} aria-label="Analysis errors and unknown evidence"><div className={styles.sectionHeading}><h3>Errors and unknown evidence</h3><small>{problems.length}</small></div>
    {keyedEntries(problems.slice(0, PAGE_SIZE)).map(({ item: problem, key }) => <article className={styles.finding} key={key}><div className={styles.findingHeading}><strong>{problem.category}</strong><span>{problem.source}</span></div><pre>{pretty(problem.value)}</pre></article>)}
    {problems.length > PAGE_SIZE && <p className={styles.legend}>Showing the first {PAGE_SIZE} records. Narrow the report or export the full JSON to inspect all records.</p>}
    {problems.length === 0 && <p className={styles.empty}>No provider errors or unknown evidence were reported.</p>}
  </section>;
}

function SelectionObservations({ projection }: { projection: AnalysisReviewProjection }): ReactElement | null {
  const report = isRecord(projection.report) ? projection.report : {};
  const coverage = isRecord(report.coverage) ? report.coverage : {};
  const workspace = isRecord(report.workspace) ? report.workspace : {};
  const selection = isRecord(workspace.selection) ? workspace.selection
    : isRecord(coverage.selection) ? coverage.selection : null;
  const excluded = list(coverage.excluded).filter(isRecord);
  if (!selection && excluded.length === 0) return null;
  return <section className={styles.section} aria-label="Repository file selection">
    <div className={styles.sectionHeading}><h3>Repository file selection</h3><span className={styles.badge}>{selection ? text(selection.status) || "observed" : "partial"}</span></div>
    <p className={styles.legend}>{selection ? `Selection digest: ${text(selection.digest) || "unavailable"}.` : "This report predates repository selection evidence; coverage may be incomplete."}</p>
    {selection && list(selection.limitations).length > 0 && <ul className={styles.limitations}>{keyedEntries(list(selection.limitations)).map(({ item: limitation, key }) => <li key={key}>{text(limitation) || pretty(limitation)}</li>)}</ul>}
    {excluded.length > 0 ? <ul className={styles.limitations}>{keyedEntries(excluded).map(({ item: entry, key }) => <li key={key}>
      <code>{text(entry.path) || "unknown path"}</code> — {text(entry.reason) || "excluded"}{text(entry.owner) ? ` · ${text(entry.owner)}` : ""}
    </li>)}</ul> : <p className={styles.empty}>No excluded discovery paths were recorded.</p>}
  </section>;
}

function StyleObservations({ projection }: { projection: AnalysisReviewProjection }): ReactElement {
  const report = isRecord(projection.report) ? projection.report : {};
  const observations = list(report.styles);
  const evidence = list(report.styleEvidence);
  return <section className={styles.section} aria-label="Style inventory observations">
    <div className={styles.sectionHeading}><h3>Style inventory observations</h3><small>{observations.length} observations · {evidence.length} evidence records</small></div>
    <p className={styles.legend}>These inventory observations are informational. Coverage and unknown reasons describe what the analyzer could recognize; they are not rule results.</p>
    {keyedEntries(observations).map(({ item: observation, key }) => <article className={styles.finding} key={key}>
      <div className={styles.findingHeading}><strong>{isRecord(observation) ? text(observation.kind) || "Style observation" : "Style observation"}</strong>
        {isRecord(observation) && <span>{text(observation.coverage) || "unknown"}</span>}</div>
      <pre>{pretty(observation)}</pre>
    </article>)}
    {evidence.length > 0 && <details className={styles.disclosure}><summary>Style evidence ({evidence.length})</summary><pre>{pretty(evidence)}</pre></details>}
    {observations.length === 0 && <p className={styles.empty}>This report has no style inventory observations.</p>}
  </section>;
}

function EvidenceCard({ view, projection, designGraphs, model, filters, onFilterChange }: { view: EvidenceView; projection: AnalysisReviewProjection | null; designGraphs: ReturnType<typeof getRepositoryDesignGraphs>; model: unknown; filters: Filters; onFilterChange: (next: Filters) => void }): ReactElement {
  const values = edgeValues(view, projection, designGraphs);
  const ownerOf = (entry: unknown): string => edgeOwner(entry, model);
  const filtered = values.filter((entry) => matchesFilters(entry, filters, ownerOf(entry)));
  const owners = [...new Set(values.map(ownerOf).filter(Boolean))].sort();
  const provenance = [...new Set(values.flatMap((entry) => isRecord(entry) && typeof entry.provenance === "string" ? [entry.provenance] : []))].sort();
  const labels: Record<EvidenceView, string> = { imports: "Observed imports", allowedDependencies: "Allowed dependencies · declarations", ports: "Ports and adapters", api: "API · facts and declarations" };
  const graph = view === "imports" ? projection?.graphs?.imports ?? designGraphs.imports
    : view === "allowedDependencies" ? designGraphs.allowedDependencies
      : view === "ports" ? projection?.graphs?.ports ?? designGraphs.ports
        : projection?.graphs?.api ?? designGraphs.api;
  const status = graph && "status" in graph ? graph.status : "unknown";
  const legends: Record<EvidenceView, string> = {
    imports: "Observed edges come from the imported CLI report. Without a report this graph is not run.",
    allowedDependencies: "Declarations come from the current config; unknown does not mean unrestricted.",
    ports: "Configuration shows declared port graphs; reports may add separately observed sources.",
    api: "API declarations from the current config and report facts retain their provenance.",
  };
  return <section className={styles.section} aria-label={labels[view]}>
    <div className={styles.sectionHeading}><div><h3>{labels[view]}</h3><span className={styles.badge}>{text(status)}</span></div><small>{filtered.length} / {values.length}</small></div>
    <p className={styles.legend}>{legends[view]}</p>
    {values.length > 0 && <div className={styles.filters}>
      <label>Owner<select aria-label="Filter owner" value={filters.owner} onChange={(event) => onFilterChange({ ...filters, owner: event.target.value })}><option value="">All owners</option>{owners.map((owner) => <option key={owner}>{owner}</option>)}</select></label>
      <label>Search<input aria-label="Search evidence" value={filters.query} onChange={(event) => onFilterChange({ ...filters, query: event.target.value })} /></label>
      <label>Provenance<select aria-label="Filter provenance" value={filters.provenance} onChange={(event) => onFilterChange({ ...filters, provenance: event.target.value })}><option value="">All sources</option>{provenance.map((entry) => <option key={entry}>{entry}</option>)}</select></label>
      <label className={styles.check}><input type="checkbox" checked={filters.runtime} onChange={(event) => onFilterChange({ ...filters, runtime: event.target.checked })} />Runtime</label>
      <label className={styles.check}><input type="checkbox" checked={filters.typeOnly} onChange={(event) => onFilterChange({ ...filters, typeOnly: event.target.checked })} />Type-only</label>
    </div>}
    <ul className={styles.evidenceList}>{keyedEntries(filtered.slice(0, PAGE_SIZE)).map(({ item: edge, key }) => <li key={key}><code>{pretty(edge)}</code></li>)}</ul>
    {filtered.length > PAGE_SIZE && <p className={styles.legend}>Showing the first {PAGE_SIZE} entries. Narrow the filters to inspect more; export the full report for complete evidence.</p>}
    {filtered.length === 0 && <p className={styles.empty}>{values.length ? "No entries match these filters." : view === "imports" && !projection ? "Import a report to see observed dependencies." : "No entries in this evidence."}</p>}
  </section>;
}

export function RepositoryReviewPanel({ config, baseline, onAnalysisProjectionChange, children }: RepositoryReviewProps & { children?: (content: ReactNode) => ReactNode }): ReactNode {
  const reads = useRef({ report: 0, plan: 0 });
  const [reportText, setReportText] = useState("");
  const [reportError, setReportError] = useState("");
  const [imported, setImported] = useState<{ source: string; fingerprint: string; projection: AnalysisReviewProjection } | null>(null);
  const rawReportText = imported?.source ?? null;
  const [planText, setPlanText] = useState("");
  const [planError, setPlanError] = useState("");
  const [plan, setPlan] = useState<JsonRecord | null>(null);
  const [reviewTab, setReviewTab] = useState("report");
  const [view, setView] = useState<EvidenceView>("imports");
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [diagnosticQuery, setDiagnosticQuery] = useState("");
  const [findingsLimit, setFindingsLimit] = useState(PAGE_SIZE);
  const resolvedModel = useMemo(() => resolveRepositoryModel(config), [config]);
  const currentFingerprint = resolvedModel.fingerprint;
  const projection = useMemo(() => {
    if (!imported) return null;
    return currentFingerprint === imported.fingerprint ? imported.projection
      : readAnalysisReviewReport(imported.projection.report, { expectedConfigFingerprint: currentFingerprint });
  }, [imported, currentFingerprint]);
  useEffect(() => { onAnalysisProjectionChange?.(projection); }, [onAnalysisProjectionChange, projection]);
  const designComparison = useMemo(() => compareRepositoryDesigns(baseline, config, {
    beforeReport: projection?.report,
    afterReport: projection?.report,
  }), [baseline, config, projection?.report]);
  const designGraphs = useMemo(() => getRepositoryDesignGraphs(config), [config]);
  const planOperations = list(plan?.operations);
  const planTasks = list(plan?.tasks);
  const allFindings = projection ? findings(projection) : [];
  const visibleFindings = allFindings.filter((item) => matchesFinding(item, diagnosticQuery));

  const importReport = (source: string): void => {
    try {
      const validation = readAnalysisReviewReport(source, { expectedConfigFingerprint: currentFingerprint });
      if (validation.validation.status === "invalid") {
        setReportError(validation.validation.issues.map((issue) => issue.message).join(" "));
        return;
      }
      setImported({ source, fingerprint: currentFingerprint, projection: validation });
      setReportError("");
      setFindingsLimit(PAGE_SIZE);
    } catch (error) { setReportError(error instanceof Error ? error.message : "Invalid JSON."); }
  };
  const onReportFile = async (file: File): Promise<void> => {
    const id = ++reads.current.report;
    try {
      if (file.size > 64 * 1024 * 1024) throw new Error("Open reports over 64 MiB with the report command in Operations.");
      const source = await file.text();
      if (id !== reads.current.report) return;
      importReport(source);
      setReportText("");
    } catch (error) {
      if (id === reads.current.report) setReportError(error instanceof Error ? error.message : "The report could not be opened.");
    }
  };
  const importPlan = (source: string): void => {
    try {
      const result = validateChangePlan(JSON.parse(source) as unknown);
      setPlan(result.plan);
      setPlanError(result.reason);
    } catch (error) { setPlan(null); setPlanError(error instanceof Error ? error.message : "Invalid JSON."); }
  };
  const onPlanFile = async (file: File): Promise<void> => {
    const id = ++reads.current.plan;
    try {
      if (file.size > 64 * 1024 * 1024) throw new Error("Choose a plan smaller than 64 MiB.");
      const source = await file.text();
      if (id !== reads.current.plan) return;
      importPlan(source);
      setPlanText("");
    } catch (error) {
      if (id === reads.current.plan) setPlanError(error instanceof Error ? error.message : "The plan could not be opened.");
    }
  };
  const setReportTextAndParse = (value: string): void => { reads.current.report += 1; setReportText(value); if (value.trim()) importReport(value); else { setImported(null); setReportError(""); } };
  const setPlanTextAndParse = (value: string): void => { reads.current.plan += 1; setPlanText(value); if (value.trim()) importPlan(value); else { setPlan(null); setPlanError(""); } };

  const review = (reportComparison: ReactElement): ReactElement => <section className={styles.review} aria-label="Analysis report details">
    <Tabs.Root value={reviewTab} onValueChange={setReviewTab}>
      <Tabs.List aria-label="Review tools" className={styles.reviewTabs}>
        <Tabs.Trigger value="report" aria-label="Analysis evidence">Analysis evidence</Tabs.Trigger>
        <Tabs.Trigger value="comparison" aria-label="Compare reports">Compare reports</Tabs.Trigger>
        <Tabs.Trigger value="design" aria-label="Design comparison">Design comparison</Tabs.Trigger>
        <Tabs.Trigger value="plan" aria-label="Change plan">Change plan</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="report" className={styles.reviewPage}>
      <div className={styles.importPanel}><FileImportField label="Import report JSON" inputLabel="Choose report JSON" hint="Drop a CLI analysis report · JSON up to 64 MiB" onFile={(file) => void onReportFile(file)} /><details className={styles.disclosure}><summary>Paste report JSON</summary><label>Analysis report JSON<textarea aria-label="Analysis report JSON" value={reportText} onChange={(event) => setReportTextAndParse(event.target.value)} rows={5} /></label></details>
        {reportError && <InlineNotice tone="error">{reportError}</InlineNotice>}
        {projection && <div className={styles.importMeta}><span>Report version: {projection.source.apiVersion ?? "unknown"}</span><span>Analyzer: {projection.source.analyzerVersion ?? "unknown"}</span><span>Config fingerprint: {projection.source.configFingerprint ?? "unknown"}</span><span>Input fingerprint: {projection.source.inputFingerprint ?? "unknown"}</span><strong data-state={projection.freshness.status}>Configuration: {projection.freshness.configuration.status} · workspace freshness: {projection.freshness.status}</strong><span>Report freshness: {text(projection.source.freshness) || projection.freshness.input.status}</span>
          <button type="button" onClick={() => rawReportText !== null && downloadJson("monoatlas-analysis-report.json", rawReportText)}>Export original report JSON</button></div>}
      </div>
    {projection && <>
      {projection.validation.status === "invalid" && <section className={styles.error} role="alert">{projection.validation.issues.map((issue) => issue.message).join(" ")}</section>}
      <AnalysisProblems projection={projection} />
      <SelectionObservations projection={projection} />
      <StyleObservations projection={projection} />
      <section className={styles.section} aria-label="Findings"><div className={styles.sectionHeading}><h3>Findings</h3><small>{visibleFindings.length} / {allFindings.length}</small></div>
        <label className={styles.diagnosticSearch}>Search diagnostics<input aria-label="Search diagnostics" value={diagnosticQuery} onChange={(event) => { setDiagnosticQuery(event.target.value); setFindingsLimit(PAGE_SIZE); }} /></label>
        {keyedEntries(visibleFindings.slice(0, findingsLimit)).map(({ item, key }) => <Finding key={key} value={item} />)}
        {visibleFindings.length > findingsLimit && <div><p className={styles.legend}>Showing {findingsLimit} of {visibleFindings.length} matching findings. Narrow the search or load more.</p><button type="button" onClick={() => setFindingsLimit((limit) => limit + PAGE_SIZE)}>Load next {PAGE_SIZE}</button></div>}
        {visibleFindings.length === 0 && <p className={styles.empty}>{diagnosticQuery ? "No findings match this search." : "This report contains no findings."}</p>}
        <p className={styles.legend}>Analysis execution by this panel: {projection.execution.status}.</p></section>
    </>}
    <section className={styles.evidence} aria-label="Analysis evidence"><div className={styles.tabs} role="group" aria-label="Evidence views">{views.map((item) => <button type="button" key={item} aria-pressed={view === item} onClick={() => { setView(item); setFilters(emptyFilters); }}>{item === "allowedDependencies" ? "Allowed dependencies" : item === "ports" ? "Ports" : item === "api" ? "API" : "Imports"}</button>)}</div><EvidenceCard view={view} projection={projection} designGraphs={designGraphs} model={resolvedModel} filters={filters} onFilterChange={setFilters} />{projection && <StatusLegend projection={projection} />}</section>
      </Tabs.Content>
      <Tabs.Content value="comparison" className={styles.reviewPage}>{reportComparison}</Tabs.Content>
      <Tabs.Content value="design" className={styles.reviewPage}>
        <h3>Changes from the starting design</h3>
<div className={styles.comparison}><p>{designComparison.status}: {designComparison.changes.length} changes · {designComparison.affectedOwners.length} owners · {designComparison.consumers.after.status} consumers · execution: {designComparison.execution.status}</p><p>Manual tasks: {designComparison.manualTasks.length}. This compares declared design; code review remains manual.</p><details className={styles.disclosure}><summary>Impact details</summary><pre>{pretty({ affectedOwners: designComparison.affectedOwners, consumers: designComparison.consumers, systemImpact: designComparison.systemImpact, manualTasks: designComparison.manualTasks })}</pre></details></div>
      </Tabs.Content>
      <Tabs.Content value="plan" className={styles.reviewPage}>
        <h3>Review a saved change plan</h3>
<div className={styles.planImport}><FileImportField label="Import plan JSON" inputLabel="Choose plan JSON" hint="Drop a saved change plan · JSON up to 64 MiB" onFile={(file) => void onPlanFile(file)} /><details className={styles.disclosure}><summary>Paste plan JSON</summary><label>Change plan JSON<textarea aria-label="Change plan JSON" value={planText} onChange={(event) => setPlanTextAndParse(event.target.value)} rows={5} /></label></details>
          {planError && <InlineNotice tone={plan ? "info" : "error"}>{planError}</InlineNotice>}
          {plan && <div className={styles.importMeta}><span>Version: {text(plan.apiVersion)}</span><span>ID: {text(plan.id)}</span><span>Operations: {planOperations.length}</span><span>Tasks: {planTasks.length}</span><strong>Plan preview · no apply</strong></div>}
          {plan && <section className={styles.section} aria-label="Change plan contents"><div className={styles.sectionHeading}><h3>Change plan review</h3><span className={styles.badge}>{text(plan.status)}</span></div><p>{text(plan.summary) || "Operations and tasks for review."}</p><div className={styles.planColumns}><div><h4>Operations ({planOperations.length})</h4><pre>{pretty(planOperations)}</pre></div><div><h4>Tasks ({planTasks.length})</h4><pre>{pretty(planTasks)}</pre></div><div><h4>Risks and impact</h4><pre>{pretty({ risks: plan.risks ?? plan.blockers ?? plan.limitations ?? [], impact: plan.impact ?? plan.comparison ?? null })}</pre></div></div></section>}
        </div>
      </Tabs.Content>
    </Tabs.Root>
  </section>;
  return <RepositoryAnalysisComparison>{(comparison) => children ? children(review(comparison)) : review(comparison)}</RepositoryAnalysisComparison>;
}
