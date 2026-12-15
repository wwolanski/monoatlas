import { ChevronRightIcon, CodeIcon, DownloadIcon, PlayIcon, StopIcon } from "@radix-ui/react-icons";
import { AlertDialog, Button, Skeleton, Spinner, Tooltip } from "@radix-ui/themes";
import { BookOpen, Compass, FilePenLine, Pencil, ShieldCheck, SlidersHorizontal, SquareTerminal, Workflow } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";

import { CopyButton, SearchField } from "@web/shared/ui/components/fields.js";
import { FileImportField } from "@web/shared/ui/components/file-import-field.js";
import { InlineNotice } from "@web/shared/ui/components/inline-notice.js";
import { navigateListButtons } from "@web/shared/ui/components/list-keyboard.js";
import { SidebarHeading } from "@web/shared/ui/components/sidebar-heading.js";
import { WorkspaceHeading } from "@web/shared/ui/components/view-heading.js";

import type { OperationsRunnerPort } from "@web/features/operations/application/use-cases/operations-runner.types.js";
import { FastifyRouteReview } from "@web/features/operations/ui/components/fastify-route-review.js";
import { OperationInspector } from "@web/features/operations/ui/components/operation-inspector.js";
import { OperationOptionsForm } from "@web/features/operations/ui/components/operation-options-form.js";
import { OperationResultPreview } from "@web/features/operations/ui/components/operation-result-preview.js";
import styles from "@web/features/operations/ui/components/operations-page.module.css";
import { RunTraceInspector } from "@web/features/operations/ui/components/run-trace-inspector.js";
import { useOperationRun } from "@web/features/operations/ui/hooks/use-operation-run.js";
import { readFastifyRouteReview } from "@web/features/operations/ui/model/fastify-route-review.model.js";
import { argsPreview, makeOperationItems, toArgs, visibleMutation, visibleOptionEntries } from "@web/features/operations/ui/model/operation-form.js";
import type { OperationItem } from "@web/features/operations/ui/model/operation-form.types.js";
import { operationQuery, readOperationQuery } from "@web/features/operations/ui/model/operation-query.js";
import { browserOperationCatalog } from "@web/features/operations/ui/operation-catalog.js";
import { normalizeTestingReport, TestingReportDetails } from "@web/features/test-system/index.js";

import type { BrowserOperationArgument, BrowserOperationTopic } from "@monoatlas/cli/operations";
import type { WorkspaceSlots } from "@web/shared/ui/workspace-slots.types.js";

const groupIcons = { verify: ShieldCheck, setup: SlidersHorizontal, explore: Compass, change: Workflow, policy: BookOpen, help: BookOpen };

const operationItems = makeOperationItems(browserOperationCatalog);
const analysisTraceCommands = new Set(["check", "lint", "repo", "typecheck", "dead-code"]);

export function OperationsPage({ renderWorkspace, runner, readSeedPreview }: { readSeedPreview: () => string; renderWorkspace: (slots: WorkspaceSlots) => ReactElement; runner: OperationsRunnerPort }): ReactElement {
  const [initial] = useState(() => readOperationQuery(new URLSearchParams(window.location.search)));
  const [selection, setSelection] = useState(initial.selection);
  const [search, setSearch] = useState(initial.search);
  const [testTopic, setTestTopic] = useState(initial.testTopic);
  const [helpTopic, setHelpTopic] = useState(initial.helpTopic);
  const [planTopic, setPlanTopic] = useState(initial.planTopic || Object.keys(browserOperationCatalog.topics.plan)[0] || "");
  const [positionals, setPositionals] = useState(initial.positionals);
  const [options, setOptions] = useState(initial.options);
  const [seedSource, setSeedSource] = useState(readSeedPreview);
  const [seedEditorOpen, setSeedEditorOpen] = useState(!seedSource);
  const [seedLoadError, setSeedLoadError] = useState("");
  const seedLoad = useRef(0);
  const seedTooLarge = useMemo(() => new Blob([seedSource]).size > 4 * 1024 * 1024, [seedSource]);
  const usesStdin = selection.command === "seed" && options["--design"] === "-";
  const seedInput = useMemo((): string | null => {
    if (!usesStdin || seedTooLarge || seedLoadError || !seedSource.trim()) return null;
    try {
      const parsed: unknown = JSON.parse(seedSource);
      return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? JSON.stringify(parsed) : null;
    } catch { return null; }
  }, [usesStdin, seedSource, seedLoadError, seedTooLarge]);
  const runButton = useRef<HTMLButtonElement>(null);
  const resultPanel = useRef<HTMLElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmingRoutePlan, setConfirmingRoutePlan] = useState(false);
  const [routeSelection, setRouteSelection] = useState<{ applicationId: string; fingerprint: string; keys: string[] } | null>(null);
  const [routePlanPath, setRoutePlanPath] = useState(".monoatlas/fastify-routes-plan.json");
  const { workspace, loadingWorkspace, run, runError, submitting, downloadError,
    downloadBusy, fullStdout, hasActiveRun, events, gaps, eventError, eventsDrained, cancelling,
    start, cancel, loadOutput, downloadOutput, clearRun } = useOperationRun(runner);

  const routeInspection = run?.state === "completed" && run.args?.[0] === "routes" && !run.args.includes("--adopt")
    ? readFastifyRouteReview(fullStdout ?? run.stdout)
    : null;
  const testingInspection = (() => {
    if (selection.command !== "tests" || testTopic !== "inspect" || run?.state !== "completed" || !run.stdout) return null;
    try {
      const report = normalizeTestingReport(JSON.parse(fullStdout ?? run.stdout));
      return report.kind === "inspection" ? report : null;
    } catch { return null; }
  })();
  const analysisFinal = run?.analysis?.final;
  const reportCommandMatches = analysisFinal?.kind !== "committed" || run?.args?.[0] === analysisFinal.command;
  const traceEligible = analysisTraceCommands.has(run?.args?.[0] ?? "");
  const outputOnlyView = !traceEligible || !run?.analysis || run.analysis.channel === "unavailable";
  const canInspectReport = outputOnlyView || (analysisFinal?.kind === "committed"
    && analysisFinal.reportVersion === "monoatlas.analysis/v2" && reportCommandMatches && Boolean(analysisFinal.evidenceFingerprint));
  const selectedApplicationId = positionals["<applicationId>"]?.trim();
  const routeReview = selection.command === "routes" && routeInspection?.applicationId === selectedApplicationId
    ? routeInspection : null;
  const selectedRouteKeys = routeReview && routeSelection?.applicationId === routeReview.applicationId
    && routeSelection.fingerprint === routeReview.fingerprint ? routeSelection.keys : [];

  const command = browserOperationCatalog.commands[selection.command] ?? browserOperationCatalog.commands.check;
  const form = command.forms?.find((candidate) => candidate.id === selection.form) ?? command.forms?.[0];
  const activeTopic: BrowserOperationTopic | undefined = selection.command === "tests" ? browserOperationCatalog.topics.tests[testTopic] : undefined;
  const formArguments = form?.arguments ?? command.arguments;
  const argsSchema: BrowserOperationArgument[] = selection.command === "help" || (selection.command === "inspect-rule" && form?.id !== "builtin") ? [] : selection.command === "tests"
    ? formArguments.slice(1)
    : formArguments;
  const filteredItems = operationItems.filter((item) => (search.trim() || item.kind === "command") && `${item.title} ${item.description} ${item.group}`.toLowerCase().includes(search.toLowerCase()));
  const groups = [...new Set(filteredItems.map((item) => item.group))];
  const optionEntries = visibleOptionEntries(selection.command, command, activeTopic).filter(([flag]) =>
    (selection.command !== "inspect-rule" || !["--provider-rule", "--workspace"].includes(flag) || form?.requiredOptions?.includes(flag))
      && (selection.command !== "routes" || !["--adopt", "--adopt-weaker", "--expected-fingerprint", "--save", "--format"].includes(flag)));
  const argsCommand = { ...command, options: Object.fromEntries(optionEntries) };
  const args = toArgs(selection.command, argsCommand, form?.id ?? "", positionals, options, testTopic, helpTopic);
  const preview = argsPreview(args);
  const terminalCommand = seedInput ? `${preview} <<'MONOATLAS_DESIGN'\n${seedInput}\nMONOATLAS_DESIGN` : preview;
  const hasRequiredValues = argsSchema.filter((argument) => argument.required).every((argument) => (positionals[argument.name] ?? "").trim());
  const hasRequiredOptions = (form?.requiredOptions ?? []).every((flag) => String(options[flag] ?? "").trim());
  const topicMutation = selection.command === "tests" ? activeTopic?.mutation
    : selection.command === "plan" ? browserOperationCatalog.topics.plan[planTopic]?.mutation : undefined;
  const requiresReview = visibleMutation(command, options, topicMutation, selection.command === "tests" ? testTopic : undefined);
  const commandExamples = activeTopic?.examples ?? command.examples;
  const selectedItem = operationItems.find((item) => item.command === selection.command
    && ((item.kind === "test-topic" && item.topic === testTopic)
      || (item.kind === "help-topic" && item.topic === helpTopic)
      || (item.kind === "plan-topic" && item.topic === planTopic)
      || (item.kind === "command" && !activeTopic && selection.command !== "plan" && (selection.command !== "help" || !helpTopic))));
  const item = selectedItem ?? operationItems.find((entry) => entry.id === `command:${selection.command}`) ?? operationItems[0];

  const query = operationQuery({ selection, search, testTopic, helpTopic, planTopic, positionals, options });
  const setupUrl = new URL(window.location.pathname, window.location.origin);
  setupUrl.search = query;
  const draft = new URLSearchParams(window.location.search).get("draft");
  if (usesStdin && draft) setupUrl.searchParams.set("draft", draft);
  const setupLink = setupUrl.href;
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (window.location.href !== setupLink) window.history.replaceState(null, "", setupLink);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [setupLink]);
  useEffect(() => {
    const restore = (): void => {
      const next = readOperationQuery(new URLSearchParams(window.location.search));
      setSelection(next.selection);
      setSearch(next.search);
      setPositionals(next.positionals);
      setOptions(next.options);
      setTestTopic(next.testTopic);
      setHelpTopic(next.helpTopic);
      setPlanTopic(next.planTopic);
      setSeedSource(readSeedPreview());
      setSeedLoadError("");
      seedLoad.current += 1;
      setConfirming(false);
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [readSeedPreview]);

  const selectItem = (next: OperationItem): void => {
    if (next.command !== selection.command || (next.topic && next.id !== item.id)) {
      window.history.replaceState(null, "", setupLink);
      window.history.pushState(null, "", `?command=${encodeURIComponent(next.command)}`);
    }
    setSelection({ command: next.command });
    setPositionals({});
    setOptions({});
    if (next.kind === "test-topic" && next.topic) setTestTopic(next.topic);
    if (next.command === "help") setHelpTopic(next.topic ?? "");
    if (next.kind === "plan-topic" && next.topic) setPlanTopic(next.topic);
  };

  const importSeed = async (file: File): Promise<void> => {
    const request = ++seedLoad.current;
    setSeedLoadError("");
    if (file.size > 4 * 1024 * 1024) {
      setSeedLoadError("Choose a design smaller than 4 MiB.");
      return;
    }
    try {
      const source = await file.text();
      if (request === seedLoad.current) { setSeedSource(source); setSeedEditorOpen(false); }
    } catch {
      if (request === seedLoad.current) setSeedLoadError(`Could not read ${file.name}. Choose the file again or paste the design.`);
    }
  };

  const setOption = (flag: string, value: string | boolean | string[]): void => {
    setOptions((current) => ({ ...current, [flag]: value }));
  };

  const execute = async (): Promise<void> => {
    if (await start(args, usesStdin ? seedInput ?? undefined : undefined)) {
      setConfirming(false);
      requestAnimationFrame(() => resultPanel.current?.focus());
    }
  };
  const begin = (): void => { if (requiresReview) setConfirming(true); else void execute(); };

  const toggleRoute = (key: string): void => {
    if (!routeReview) return;
    setRouteSelection((current) => {
      const selected = current?.applicationId === routeReview.applicationId && current.fingerprint === routeReview.fingerprint ? current.keys : [];
      return { applicationId: routeReview.applicationId, fingerprint: routeReview.fingerprint,
        keys: selected.includes(key) ? selected.filter((entry) => entry !== key) : [...selected, key] };
    });
  };
  const routePlanArgs = (): string[] => {
    if (!routeReview || !selectedApplicationId) return [];
    const adoptionArgs = selectedRouteKeys.flatMap((key) => {
      const route = routeReview.routes.find((entry) => `${entry.method} ${entry.url}` === key);
      return route?.weakens ? ["--adopt-weaker", key] : ["--adopt", key];
    });
    return ["routes", selectedApplicationId, ...adoptionArgs,
      "--expected-fingerprint", routeReview.fingerprint, "--save", routePlanPath.trim(), "--format", "json", "--full"];
  };
  const runRoutePlan = async (): Promise<void> => {
    const args = routePlanArgs();
    if (!args.length || !(await start(args))) return;
    setConfirmingRoutePlan(false);
    requestAnimationFrame(() => resultPanel.current?.focus());
  };
  let savedRoutePlan: string | null = null;
  if (run?.state === "completed" && run.args?.[0] === "routes" && run.args.includes("--adopt")) {
    try {
      const parsed: unknown = JSON.parse(fullStdout ?? run.stdout);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        const saved = (parsed as Record<string, unknown>).saved;
        if (typeof saved === "object" && saved !== null && typeof (saved as Record<string, unknown>).path === "string") {
          savedRoutePlan = (saved as Record<string, unknown>).path as string;
        }
      }
    } catch { /* The regular result panel reports malformed command output. */ }
  }

  const downloadPlanExample = (): void => {
    const topic = browserOperationCatalog.topics.plan[planTopic];
    const example = topic?.examples[0];
    if (!example) return;
    const blob = new Blob([`${JSON.stringify(example, null, 2)}\n`], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${planTopic}-request.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const sidebar = <div className={styles.sidebar}>
    <SidebarHeading page="operations" />
    <div className={styles.sidebarHead}>
      <SearchField label="Search operations" placeholder="Find a command…" value={search} onChange={setSearch} />
    </div>
    <nav className={styles.groupList} aria-label="Operation categories" onKeyDown={navigateListButtons}>
      {groups.map((group) => {
        const GroupIcon = groupIcons[group as keyof typeof groupIcons] ?? SquareTerminal;
        const entries = filteredItems.filter((entry) => entry.group === group);
        return <section className={styles.group} key={group}>
          <h3 className={styles.groupTitle}><GroupIcon size={15} strokeWidth={1.75} aria-hidden="true" />{group}</h3>
          <div className={styles.operationList}>
            {entries.map((entry) => <button type="button" className={styles.operationButton}
              key={entry.id} aria-pressed={item.id === entry.id || (!search && item.command === entry.command)} aria-label={`Select ${entry.title} operation`}
              onClick={() => selectItem(entry)}>
              <span>{entry.title}</span><ChevronRightIcon aria-hidden="true" />
            </button>)}
          </div>
        </section>;
      })}
      {groups.length === 0 && <p className={styles.empty}>No operations match this search.</p>}
    </nav>
  </div>;

  const toolbar = <div className={styles.toolbar}>
    <span className={styles.crumb}><CodeIcon aria-hidden="true" />Operations<ChevronRightIcon aria-hidden="true" /><strong>{item.group}</strong></span>
    <div className={styles.toolbarActions}><CopyButton value={setupLink} label="Copy setup link" hint={usesStdin ? "Copy the command options. A design supplied in this tab stays in this tab." : "Copy this command with its current inputs and options"} /><span className={styles.connection} data-online={Boolean(workspace)} title={workspace?.root}>{workspace?.label ?? (loadingWorkspace ? "Connecting…" : "Terminal preview")}</span></div>
  </div>;

  const usage = activeTopic?.usage.map((suffix) => `matlas tests ${testTopic} ${suffix}`.trim()).join("\n")
    ?? `matlas ${selection.command} ${form?.usage ?? command.usage}`.trim();
  const inspector = <OperationInspector usage={usage} examples={commandExamples} notes={activeTopic?.notes ?? command.notes} />;

  return renderWorkspace({
    sidebar,
    toolbar,
    inspector,
    footer: <div className={styles.footer}><span title={workspace?.root}>{workspace?.root ?? ""}</span><span>{Object.keys(browserOperationCatalog.commands).length} commands available</span></div>,
    children: <div className={styles.workspace}>
      <WorkspaceHeading title={item.kind === "plan-topic" ? "plan" : item.title} description={item.description} icon={<SquareTerminal />} tone="blue"
        action={<Tooltip content={requiresReview ? "Review the destination before allowing file changes." : options["--dry-run"] ? "Preview the changes the CLI would make." : "This command inspects the repository."}>
          <span tabIndex={0} className={styles.impact} data-write={requiresReview}>{requiresReview ? <Pencil /> : options["--dry-run"] ? <FilePenLine /> : <ShieldCheck />}
            {requiresReview ? "Can write files" : options["--dry-run"] ? "Dry run" : "Read only"}</span>
        </Tooltip>} />

      <section className={styles.commandPanel} aria-labelledby="operation-heading">
        <h2 id="operation-heading" className={styles.sectionTitle}>Command inputs</h2>

        {selection.command === "tests" && <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="tests-operation">Testing operation</label>
          <select id="tests-operation" className={styles.selectInput} aria-label="Testing operation" value={testTopic}
            onChange={(event) => setTestTopic(event.target.value)}>
            {Object.entries(browserOperationCatalog.topics.tests).map(([id, topic]) => <option key={id} value={id}>{id} · {topic.summary}</option>)}
          </select>
        </div>}

        {selection.command === "help" && <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="help-topic">Help topic</label>
          <select id="help-topic" className={styles.selectInput} aria-label="Help topic" value={helpTopic} onChange={(event) => setHelpTopic(event.target.value)}>
            <option value="">All commands</option>
            <option value="output">Output formats</option>
            {browserOperationCatalog.topics.help.groups.map((group) => <option key={group} value={group}>{group} commands</option>)}
            {[...Object.keys(browserOperationCatalog.commands), ...Object.keys(browserOperationCatalog.topics.tests).map((name) => `tests ${name}`), ...Object.keys(browserOperationCatalog.topics.plan).map((name) => `plan ${name}`)].map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </div>}

        {command.forms && command.forms.length > 0 && <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="operation-form">Command form</label>
          <select id="operation-form" className={styles.selectInput} aria-label="Command form" value={form?.id}
            onChange={(event) => { setSelection({ command: selection.command, form: event.target.value }); setPositionals({}); setOptions({}); }}>
            {command.forms.map((entry) => <option key={entry.id} value={entry.id}>{entry.summary}</option>)}
          </select>
        </div>}

        {argsSchema.length > 0 && <div className={styles.fields}>
          {argsSchema.map((argument) => <label className={styles.field} key={argument.name}>
            <span className={styles.fieldLabel}>{argument.name.replace(/[<>\[\]]/g, "")} {argument.required && <span className={styles.required}>Required</span>}</span>
            {argument.repeatable
              ? <textarea className={styles.textInput} aria-label={`Argument ${argument.name.replace(/[<>\[\]]/g, "")}`} placeholder={argument.description}
                required={argument.required} value={positionals[argument.name] ?? ""}
                onChange={(event) => setPositionals((current) => ({ ...current, [argument.name]: event.target.value }))} />
              : <input className={styles.textInput} aria-label={`Argument ${argument.name.replace(/[<>\[\]]/g, "")}`}
                placeholder={argument.description} required={argument.required} value={positionals[argument.name] ?? ""}
                onChange={(event) => setPositionals((current) => ({ ...current, [argument.name]: event.target.value }))} />}
            <span className={styles.fieldHelp}>{argument.description}</span>
          </label>)}
        </div>}

        <OperationOptionsForm key={selection.command + (form?.id ?? "") + testTopic} entries={optionEntries} values={options} requiredOptions={form?.requiredOptions ?? []} onChange={setOption} />

        {usesStdin && <div className={styles.seedInput}>
          <FileImportField label={seedInput ? "Replace loaded design" : "Choose design JSON"} inputLabel="Choose seed design JSON"
            hint={seedInput ? "Current design is ready for standard input · JSON up to 4 MiB" : "Drop a repository design or paste it below · JSON up to 4 MiB"}
            onFile={(file) => void importSeed(file)} />
          <details open={seedEditorOpen} onToggle={(event) => setSeedEditorOpen(event.currentTarget.open)}><summary>{seedInput ? "View or edit loaded design" : "Paste a repository design"}</summary>
            <textarea className={styles.textInput} aria-label="Seed design JSON" value={seedSource} spellCheck={false} rows={6}
              onChange={(event) => { seedLoad.current += 1; setSeedLoadError(""); setSeedSource(event.target.value); }} /></details>
          {seedLoadError ? <InlineNotice tone="error">{seedLoadError}</InlineNotice> : seedTooLarge ? <InlineNotice tone="error">Choose a design smaller than 4 MiB.</InlineNotice> : seedSource && !seedInput && <InlineNotice tone="error">Enter a valid JSON object.</InlineNotice>}
        </div>}

        {selection.command === "plan" && <section className={styles.templatePanel}>
          <label className={styles.fieldLabel} htmlFor="plan-template">Change request template</label>
          <select id="plan-template" aria-label="Change request type" className={styles.selectInput} value={planTopic} onChange={(event) => setPlanTopic(event.target.value)}>
            {Object.entries(browserOperationCatalog.topics.plan).map(([id, topic]) => <option value={id} key={id}>{topic.summary}</option>)}
          </select>
          <div className={styles.templateActions}><span>Save the example in the repository and enter its path above.</span>
            <Button size="1" variant="soft" onClick={downloadPlanExample}><DownloadIcon />Download JSON example</Button></div>
        </section>}

        {routeReview && <FastifyRouteReview data={routeReview} selected={selectedRouteKeys} onToggle={toggleRoute}
          planPath={routePlanPath} onPlanPathChange={setRoutePlanPath} onCreatePlan={() => setConfirmingRoutePlan(true)}
          disabled={hasActiveRun || submitting || routeReview.errors.length > 0} />}

        <div className={styles.preview}>
          <div className={styles.previewHeading}><strong className={styles.commandLabel}><SquareTerminal size={15} aria-hidden="true" />Command preview</strong><CopyButton value={terminalCommand} label="Copy command" hint={seedInput ? "Copy the command and its complete design JSON" : "Copy a command ready to run in your terminal"} /></div>
          <pre className={styles.previewCode}><code>{preview}</code></pre>
        </div>

        <div className={styles.actions}>
          {loadingWorkspace && <Skeleton width="155px" height="36px" />}
          {workspace && <button ref={runButton} type="button" className={styles.runButton} disabled={loadingWorkspace || hasActiveRun || submitting || !hasRequiredValues || !hasRequiredOptions || (usesStdin && !seedInput)} onClick={begin}>
            <Spinner loading={submitting} size="1"><PlayIcon aria-hidden="true" /></Spinner>{requiresReview ? "Review and run" : "Run operation"}
          </button>}
          {workspace && (!hasRequiredValues || !hasRequiredOptions || (usesStdin && !seedInput)) ? <span className={styles.fieldHelp}>Complete the required inputs to run this command.</span> : null}
          {!workspace && !loadingWorkspace && <details className={styles.connectGuide}>
        <summary>Connect a local repository</summary>
        <p>In your MonoAtlas checkout, build the app and start its local server with the path to your repository. Open the address printed in the terminal.</p>
        <pre><code>{"npm run build:web\nnpm run workspace:web -- --root /path/to/repository"}</code></pre>
      </details>}
          {hasActiveRun && <button type="button" className={styles.subtleButton} disabled={cancelling || Boolean(run?.cancellation)} onClick={() => { void cancel(); }}><StopIcon aria-hidden="true" />Cancel running task</button>}
        </div>
      </section>

      {runError && <InlineNotice tone="error">{runError}</InlineNotice>}
      {!run?.analysis?.channel && eventError && <InlineNotice tone="error">{eventError}</InlineNotice>}
      {run && <section ref={resultPanel} tabIndex={-1} className={styles.runPanel} aria-label="Operation result">
        <div className={styles.runHeading}><h2>Latest run</h2><span role="status" className={styles.runStatus} data-state={run.state} data-failed={run.state === "completed" && run.exitCode !== 0}>{run.state}{run.state === "completed" && typeof run.exitCode === "number" ? ` · exit ${run.exitCode}` : ""}</span></div>
        {run.cancellationReason && <p className={styles.fieldHelp}>{run.cancellationReason}</p>}
        {run.args && <p className={styles.runSummary}>Command: <code>{run.args.join(" ")}</code></p>}
        <div className={styles.runSummary}>{run.startedAt ? `Started ${new Date(run.startedAt).toLocaleString()}` : ""}{run.finishedAt ? ` · Finished ${new Date(run.finishedAt).toLocaleString()}` : ""}{run.signal ? ` · signal ${run.signal}` : ""}</div>
        {run.cancellation && <p className={styles.fieldHelp}>Cancellation: {run.cancellation.cause}
          {run.cancellation.acknowledgement ? ` · ${run.cancellation.acknowledgement.accepted ? "accepted" : "rejected"}: ${run.cancellation.acknowledgement.reason}` : " · no acknowledgement"}
          {run.cancellation.forced ? " · forced close" : ""}{run.cancellation.cleanup ? ` · cleanup ${run.cancellation.cleanup}` : ""}</p>}
        {run.cleanup === "residual" && <p role="alert">Some processes may still be running. Check them before restarting the workspace.</p>}
        {run.analysis?.final && <section className={styles.runSummary} aria-label="Analysis result">
          <h3>Analysis result</h3>
          <p>The local runner retained a validated final summary.</p>
          <p>Outcome: {run.analysis.final.kind === "committed" ? `${run.analysis.final.outcome} · ${run.analysis.final.status}` : `not started · ${run.analysis.final.reason}`}
            {run.analysis.final.kind === "committed" ? ` · ${run.analysis.final.status === "partial" ? "partial · not a pass" : run.analysis.final.ok ? "reported ok" : "not ok"}` : ""}</p>
          {run.analysis.final.kind === "committed" && <p>Coverage gaps: {run.analysis.final.coverageGaps ?? "unknown"} · Freshness: {run.analysis.final.freshness}
            {run.analysis.final.evidenceFingerprint ? ` · Evidence: ${run.analysis.final.evidenceFingerprint}` : " · Evidence fingerprint unavailable"}</p>}
          {run.analysis.final.kind === "committed" && <p>Unknown findings: {run.analysis.final.unknown ?? "unknown"} · Selected owners: {run.analysis.final.selectedOwners ?? "unknown"} · Omitted owners: {run.analysis.final.omittedOwners ?? "unknown"}</p>}
          {run.analysis.final.kind === "committed" && run.analysis.final.limitations.map((limitation) => <p key={limitation}>{limitation}</p>)}
        </section>}
        {run.analysis?.channel === "interrupted" && (!analysisFinal || analysisFinal.kind !== "committed" || !analysisFinal.evidenceFingerprint)
          && <p role="status">Analysis history was interrupted. The verdict, coverage or evidence may be unavailable.</p>}
        {run.analysis?.channel === "interrupted" && !analysisFinal?.kind && <p role="status">No evidence fingerprint was retained for this interrupted run.</p>}
        {cancelling && <p role="status">Waiting for cancellation acknowledgement and cleanup.</p>}
        {run.state === "completed" && run.stdout && canInspectReport && <OperationResultPreview stdout={fullStdout ?? run.stdout}
          truncated={run.outputDownloads?.stdout.complete === false || (fullStdout === null && run.outputTruncated.stdout)}
          {...(run.analysis?.final?.kind === "committed" ? {
            expectedVersion: run.analysis.final.reportVersion,
            expectedFingerprint: run.analysis.final.evidenceFingerprint,
            expectedCommand: run.analysis.final.command,
          } : {})} />}
        {testingInspection && <section className={styles.runSummary} aria-label="Testing inspection details">
          <h3>Suite selection, evidence and budget</h3>
          <p>Inspection describes configured checks and recorded facts. It does not execute tests or prove that a new budget recommendation is safe.</p>
          <TestingReportDetails report={testingInspection} />
        </section>}
        {run.state === "completed" && traceEligible && analysisFinal?.kind === "committed" && !canInspectReport
          && <p role="status">Full report inspection is unavailable because its command or evidence fingerprint is missing or does not match the retained result.</p>}
        {run.state === "completed" && traceEligible && run.analysis && !analysisFinal && run.stdout
          && <p role="status">Full report inspection is unavailable because no validated final result was retained.</p>}
        {run.outputTruncated.stdout && <p className={styles.fieldHelp}>{run.outputDownloads?.stdout.complete === false
          ? "Output exceeded the local capture limit. Use the CLI output file option to save a larger report."
          : "Showing the last 128 KiB. Download the full output or open its structured result."}</p>}
        <div className={styles.stream}>
          <div className={styles.streamLabel}><span>Standard output</span><Button size="1" variant="ghost" disabled={hasActiveRun || downloadBusy} onClick={() => { void downloadOutput("stdout"); }}><DownloadIcon />{run.outputDownloads?.stdout.complete === false ? "Download captured output" : "Download full output"}</Button></div>
          {run.stdout ? <details key={run.id} className={styles.rawOutput} open={hasActiveRun || !/^[{[]/.test(run.stdout.trimStart())}>
            <summary>Raw output</summary><pre className={styles.output}><code>{run.stdout}</code></pre>
          </details> : <p className={styles.fieldHelp}>No standard output.</p>}
          {!hasActiveRun && canInspectReport && run.outputTruncated.stdout && run.outputDownloads?.stdout.complete !== false && fullStdout === null && <Button size="1" variant="soft" disabled={downloadBusy} onClick={() => { void loadOutput(); }}>Inspect full JSON</Button>}
        </div>
        {(run.stderr || run.outputTruncated.stderr) && <div className={styles.stream}>
          <div className={styles.streamLabel}><span>Errors and diagnostics</span><Button size="1" variant="ghost" disabled={hasActiveRun || downloadBusy} onClick={() => { void downloadOutput("stderr"); }}><DownloadIcon />{run.outputDownloads?.stderr.complete === false ? "Download captured errors" : "Download full errors"}</Button></div>
          <pre className={styles.output}><code>{run.stderr}</code></pre>
          {run.outputTruncated.stderr && <p className={styles.fieldHelp}>Showing the last 128 KiB of diagnostic output.</p>}
        </div>}
        {downloadError && <InlineNotice tone="error">{downloadError}</InlineNotice>}
        {savedRoutePlan && <div className={styles.actions}>
          <p className={styles.fieldHelp}>Saved review plan: <code>{savedRoutePlan}</code>. Inspect it, then use Apply when you are ready.</p>
          <Button size="1" variant="soft" onClick={() => {
            setSelection({ command: "apply" });
            setPositionals({ "<plan.json>": savedRoutePlan });
            setOptions({});
          }}>Open apply operation</Button>
        </div>}
        {!hasActiveRun && <div className={styles.actions}><Button size="1" variant="soft" onClick={() => { clearRun(); runButton.current?.focus(); }}>Clear run</Button></div>}
      </section>}

      <RunTraceInspector liveEvents={events} liveGaps={gaps} liveError={eventError} liveDrained={eventsDrained}
        channel={run?.analysis?.channel} protocolFault={run?.analysis?.protocolFault} />

      <AlertDialog.Root open={confirming} onOpenChange={setConfirming}>
        <AlertDialog.Content maxWidth="460px" className={styles.confirmDialog}>
          <AlertDialog.Title>Review before running</AlertDialog.Title>
          <AlertDialog.Description>This operation can write to the selected repository. Review the command and destination before starting it.</AlertDialog.Description>
          <p>{workspace?.root}</p><pre className={styles.previewCode}><code>{preview}</code></pre>
          {runError && <p role="alert">{runError}</p>}
          <div className={styles.confirmActions}>
            <AlertDialog.Cancel><Button variant="soft" color="gray">Go back</Button></AlertDialog.Cancel>
            <Button onClick={() => { void execute(); }} loading={submitting}><PlayIcon />Confirm and run</Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Root>
      <AlertDialog.Root open={confirmingRoutePlan} onOpenChange={setConfirmingRoutePlan}>
        <AlertDialog.Content maxWidth="500px" className={styles.confirmDialog}>
          <AlertDialog.Title>Create a Fastify route review plan</AlertDialog.Title>
          <AlertDialog.Description>This saves a plan document for the selected proposals. It does not update the repository configuration.</AlertDialog.Description>
          <p>{workspace?.root}</p>
          <pre className={styles.previewCode}><code>{argsPreview(routePlanArgs())}</code></pre>
          <div className={styles.confirmActions}>
            <AlertDialog.Cancel><Button variant="soft" color="gray">Go back</Button></AlertDialog.Cancel>
            <Button onClick={() => { void runRoutePlan(); }} loading={submitting}><PlayIcon />Create plan</Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Root>
    </div>,
  });
}
