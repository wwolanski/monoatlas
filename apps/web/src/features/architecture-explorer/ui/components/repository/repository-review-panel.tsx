import { UploadIcon } from "@radix-ui/react-icons";
import { Button } from "@radix-ui/themes";
import { compareRepositoryDesigns, getRepositoryDesignGraphs, readAnalysisReviewReport, resolveRepositoryModel } from "@repoatlas/analyzer/architecture";
import { useMemo, useRef, useState } from "react";

import styles from "@web/features/architecture-explorer/ui/components/repository/repository-review.module.css";
import { downloadJson, edgeOwner, emptyFilters, isRecord, list, matchesFinding, matchesFilters, pretty, text, validateChangePlan } from "@web/features/architecture-explorer/ui/model/repository-review-model.js";
import type { Filters, JsonRecord, RepositoryReviewProps } from "@web/features/architecture-explorer/ui/model/repository-review.types.js";

import type { AnalysisReviewProjection } from "@repoatlas/analyzer/architecture";
import type { ChangeEvent, ReactElement, ReactNode } from "react";


type EvidenceView = "imports" | "allowedDependencies" | "ports" | "api";
const PAGE_SIZE = 200;
const views: EvidenceView[] = ["imports", "allowedDependencies", "ports", "api"];

function edgeValues(view: EvidenceView, projection: AnalysisReviewProjection | null, designGraphs: ReturnType<typeof getRepositoryDesignGraphs>): readonly unknown[] {
  const graphs = projection?.graphs;
  if (view === "imports") return graphs?.imports.edges ?? designGraphs.imports.edges;
  if (view === "allowedDependencies") return designGraphs.allowedDependencies.declarations;
  if (view === "ports") return [...designGraphs.ports.unitGraphs, ...designGraphs.ports.serverDeclarations, ...(graphs?.ports.sources ?? [])];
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
    <dl><dt>Source</dt><dd>{text(location.file ?? item.file ?? item.path) || "No file location"}{(location.line ?? item.line) ? `:${text(location.line ?? item.line)}` : ""}</dd>
      <dt>Provider</dt><dd>{[text(provider.id), text(provider.rule)].filter(Boolean).join(" / ") || text(item.provenance ?? evidence.provenance) || "Analysis report"}</dd>
      <dt>Repair</dt><dd>{text(item.repair) || text(repair.message ?? repair.hint) || (Object.keys(repair).length ? pretty(repair) : "Review the rule contract and evidence above.")}</dd></dl>
    <details><summary>Evidence{chain.length > 0 ? " and chain" : ""}</summary><pre>{pretty(evidence)}</pre>{chain.length > 0 && <pre>{pretty(chain)}</pre>}</details>
  </article>;
}

function StatusLegend({ projection }: { projection: AnalysisReviewProjection | null }): ReactElement {
  const report = isRecord(projection?.report) ? projection?.report : {};
  const coverage = projection?.analysis?.coverage ?? report.coverage;
  const statuses: Array<[string, string]> = [["disabled", "Disabled"], ["excepted", "Excepted"], ["unknown", "Unknown"], ["error", "Error"], ["not-run", "Not run"]];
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
    {problems.slice(0, PAGE_SIZE).map((problem, index) => <article className={styles.finding} key={`${problem.source}-${index}`}><div className={styles.findingHeading}><strong>{problem.category}</strong><span>{problem.source}</span></div><pre>{pretty(problem.value)}</pre></article>)}
    {problems.length > PAGE_SIZE && <p className={styles.legend}>Showing the first {PAGE_SIZE} records. Narrow the report or export the full JSON to inspect all records.</p>}
    {problems.length === 0 && <p className={styles.empty}>No provider errors or unknown evidence were reported.</p>}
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
    <p className={styles.legend}>{legends[view]} Filters only narrow the visible entries in this view.</p>
    <div className={styles.filters}>
      <label>Owner<select aria-label="Filter owner" value={filters.owner} onChange={(event) => onFilterChange({ ...filters, owner: event.target.value })}><option value="">All owners</option>{owners.map((owner) => <option key={owner}>{owner}</option>)}</select></label>
      <label>Search<input aria-label="Search evidence" value={filters.query} onChange={(event) => onFilterChange({ ...filters, query: event.target.value })} /></label>
      <label>Provenance<select aria-label="Filter provenance" value={filters.provenance} onChange={(event) => onFilterChange({ ...filters, provenance: event.target.value })}><option value="">All sources</option>{provenance.map((entry) => <option key={entry}>{entry}</option>)}</select></label>
      <label className={styles.check}><input type="checkbox" checked={filters.runtime} onChange={(event) => onFilterChange({ ...filters, runtime: event.target.checked })} />Runtime</label>
      <label className={styles.check}><input type="checkbox" checked={filters.typeOnly} onChange={(event) => onFilterChange({ ...filters, typeOnly: event.target.checked })} />Type-only</label>
    </div>
    <ul className={styles.evidenceList}>{filtered.slice(0, PAGE_SIZE).map((edge, index) => <li key={`${ownerOf(edge)}-${index}`}><code>{pretty(edge)}</code></li>)}</ul>
    {filtered.length > PAGE_SIZE && <p className={styles.legend}>Showing the first {PAGE_SIZE} entries. Narrow the filters to inspect more; export the full report for complete evidence.</p>}
    {filtered.length === 0 && <p className={styles.empty}>No entries match these filters.</p>}
  </section>;
}

export function RepositoryReviewPanel({ config, baseline, children }: RepositoryReviewProps & { children?: (content: ReactNode) => ReactNode }): ReactNode {
  const reportInput = useRef<HTMLInputElement>(null);
  const planInput = useRef<HTMLInputElement>(null);
  const [reportText, setReportText] = useState("");
  const [reportError, setReportError] = useState("");
  const [rawReportText, setRawReportText] = useState<string | null>(null);
  const [planText, setPlanText] = useState("");
  const [planError, setPlanError] = useState("");
  const [plan, setPlan] = useState<JsonRecord | null>(null);
  const [view, setView] = useState<EvidenceView>("imports");
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [diagnosticQuery, setDiagnosticQuery] = useState("");
  const [findingsLimit, setFindingsLimit] = useState(PAGE_SIZE);
  const resolvedModel = useMemo(() => resolveRepositoryModel(config), [config]);
  const currentFingerprint = resolvedModel.fingerprint;
  const projection = useMemo(() => rawReportText === null ? null : readAnalysisReviewReport(rawReportText, { expectedConfigFingerprint: currentFingerprint }), [rawReportText, currentFingerprint]);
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
    setReportText(source);
    try {
      const candidate = JSON.parse(source) as unknown;
      const validation = readAnalysisReviewReport(candidate, { expectedConfigFingerprint: currentFingerprint });
      if (validation.validation.status === "invalid") {
        setReportError(validation.validation.issues.map((issue) => issue.message).join(" "));
        return;
      }
      setRawReportText(source);
      setReportError("");
      setFindingsLimit(PAGE_SIZE);
    } catch (error) { setReportError(error instanceof Error ? error.message : "Invalid JSON."); }
  };
  const onReportFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    if (!file) return;
    importReport(await file.text());
    event.target.value = "";
  };
  const importPlan = (source: string): void => {
    setPlanText(source);
    try {
      const result = validateChangePlan(JSON.parse(source) as unknown);
      setPlan(result.plan);
      setPlanError(result.reason);
    } catch (error) { setPlan(null); setPlanError(error instanceof Error ? error.message : "Invalid JSON."); }
  };
  const onPlanFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    if (!file) return;
    importPlan(await file.text());
    event.target.value = "";
  };
  const setReportTextAndParse = (value: string): void => { setReportText(value); if (value.trim()) importReport(value); else { setRawReportText(null); setReportError(""); } };
  const setPlanTextAndParse = (value: string): void => { setPlanText(value); if (value.trim()) importPlan(value); else { setPlan(null); setPlanError(""); } };

  const content = <section className={styles.review} aria-label="Analysis report details">
    <section className={styles.imports} aria-label="Report and plan import">
      <div className={styles.importPanel}><div className={styles.importActions}><Button size="2" variant="soft" color="gray" onClick={() => reportInput.current?.click()}><UploadIcon />Import report JSON</Button><span>Load a CLI report to inspect findings and observed imports.</span></div><input ref={reportInput} className={styles.hiddenInput} aria-label="Choose report JSON" type="file" accept="application/json,.json" onChange={(event) => void onReportFile(event)} /><details className={styles.disclosure}><summary>Paste report JSON</summary><label>Analysis report JSON<textarea aria-label="Analysis report JSON" value={reportText} onChange={(event) => setReportTextAndParse(event.target.value)} rows={5} /></label></details>
        {reportError && <p role="alert" className={styles.error}>{reportError}</p>}
        {projection && <div className={styles.importMeta}><span>Report version: {projection.source.apiVersion ?? "unknown"}</span><span>Analyzer: {projection.source.analyzerVersion ?? "unknown"}</span><span>Config fingerprint: {projection.source.configFingerprint ?? "unknown"}</span><span>Input fingerprint: {projection.source.inputFingerprint ?? "unknown"}</span><strong data-state={projection.freshness.status}>Configuration: {projection.freshness.configuration.status} · workspace freshness: {projection.freshness.status}</strong><span>Report freshness: {text(projection.source.freshness) || projection.freshness.input.status}</span>
          <button type="button" onClick={() => rawReportText !== null && downloadJson("repoatlas-analysis-report.json", rawReportText)}>Export original report JSON</button></div>}
      </div>
      <details className={styles.disclosure} aria-label="Change plan">
        <summary>Change plan</summary>
        <div className={styles.planImport}><div className={styles.importActions}><Button size="2" variant="soft" color="gray" onClick={() => planInput.current?.click()}><UploadIcon />Import plan JSON</Button></div><input ref={planInput} className={styles.hiddenInput} aria-label="Choose plan JSON" type="file" accept="application/json,.json" onChange={(event) => void onPlanFile(event)} /><details className={styles.disclosure}><summary>Paste plan JSON</summary><label>Change plan JSON<textarea aria-label="Change plan JSON" value={planText} onChange={(event) => setPlanTextAndParse(event.target.value)} rows={5} /></label></details>
          {planError && <p role={plan ? "status" : "alert"} className={plan ? styles.notice : styles.error}>{planError}</p>}
          {plan && <div className={styles.importMeta}><span>Version: {text(plan.apiVersion)}</span><span>ID: {text(plan.id)}</span><span>Operations: {planOperations.length}</span><span>Tasks: {planTasks.length}</span><strong>Plan preview · no apply</strong></div>}
          {plan && <section className={styles.section} aria-label="Change plan contents"><div className={styles.sectionHeading}><h3>Change plan review</h3><span className={styles.badge}>{text(plan.status)}</span></div><p>{text(plan.summary) || "Operations and tasks for review."}</p><div className={styles.planColumns}><div><h4>Operations ({planOperations.length})</h4><pre>{pretty(planOperations)}</pre></div><div><h4>Tasks ({planTasks.length})</h4><pre>{pretty(planTasks)}</pre></div><div><h4>Risks and impact</h4><pre>{pretty({ risks: plan.risks ?? plan.blockers ?? plan.limitations ?? [], impact: plan.impact ?? plan.comparison ?? null })}</pre></div></div></section>}
        </div>
      </details>
    </section>
    <details className={styles.disclosure} aria-label="Design comparison"><summary>Design comparison</summary><div className={styles.comparison}><p>{designComparison.status}: {designComparison.changes.length} changes · {designComparison.affectedOwners.length} owners · {designComparison.consumers.after.status} consumers · execution: {designComparison.execution.status}</p><p>Manual tasks: {designComparison.manualTasks.length}. This compares declared design; code review remains manual.</p><details className={styles.disclosure}><summary>Impact details</summary><pre>{pretty({ affectedOwners: designComparison.affectedOwners, consumers: designComparison.consumers, systemImpact: designComparison.systemImpact, manualTasks: designComparison.manualTasks })}</pre></details></div></details>
    <section className={styles.evidence} aria-label="Analysis evidence"><div className={styles.tabs} role="group" aria-label="Evidence views">{views.map((item) => <button type="button" key={item} aria-pressed={view === item} onClick={() => { setView(item); setFilters(emptyFilters); }}>{item === "allowedDependencies" ? "Allowed dependencies" : item === "ports" ? "Ports" : item === "api" ? "API" : "Imports"}</button>)}</div><EvidenceCard view={view} projection={projection} designGraphs={designGraphs} model={resolvedModel} filters={filters} onFilterChange={setFilters} /><StatusLegend projection={projection} /></section>
    {projection && <>
      {projection.validation.status === "invalid" && <section className={styles.error} role="alert">{projection.validation.issues.map((issue) => issue.message).join(" ")}</section>}
      <AnalysisProblems projection={projection} />
      <section className={styles.section} aria-label="Findings"><div className={styles.sectionHeading}><h3>Findings</h3><small>{visibleFindings.length} / {allFindings.length}</small></div>
        <label className={styles.diagnosticSearch}>Search diagnostics<input aria-label="Search diagnostics" value={diagnosticQuery} onChange={(event) => { setDiagnosticQuery(event.target.value); setFindingsLimit(PAGE_SIZE); }} /></label>
        {visibleFindings.slice(0, findingsLimit).map((item, index) => <Finding key={index} value={item} />)}
        {visibleFindings.length > findingsLimit && <div><p className={styles.legend}>Showing {findingsLimit} of {visibleFindings.length} matching findings. Narrow the search or load more.</p><button type="button" onClick={() => setFindingsLimit((limit) => limit + PAGE_SIZE)}>Load next {PAGE_SIZE}</button></div>}
        {visibleFindings.length === 0 && <p className={styles.empty}>No findings match this search.</p>}
        <p className={styles.legend}>Analysis execution by this panel: {projection.execution.status}.</p></section>
    </>}
    {!projection && !plan && <p className={styles.empty}>Import a CLI report to review observed imports and execution evidence. Other views show declarations from the current config.</p>}
  </section>;
  return children ? children(content) : content;
}
