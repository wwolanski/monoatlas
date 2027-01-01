import { ChevronRightIcon, CodeIcon } from "@radix-ui/react-icons";
import { Tooltip } from "@radix-ui/themes";
import { FilePenLine, Pencil, ShieldCheck, SquareTerminal } from "lucide-react";
import { useEffect, useRef, useState, type ReactElement } from "react";

import { CopyButton } from "@web/shared/ui/components/fields.js";
import { InlineNotice } from "@web/shared/ui/components/inline-notice.js";
import { WorkspaceHeading } from "@web/shared/ui/components/view-heading.js";

import type { OperationsRunnerPort } from "@web/features/operations/application/use-cases/operations-runner.types.js";
import { FastifyRouteReview } from "@web/features/operations/ui/components/fastify-route-review.js";
import { OperationActions, OperationConfirmations } from "@web/features/operations/ui/components/operation-actions.js";
import { OperationInputs } from "@web/features/operations/ui/components/operation-inputs.js";
import { OperationInspector } from "@web/features/operations/ui/components/operation-inspector.js";
import { OperationRunResult } from "@web/features/operations/ui/components/operation-run-result.js";
import { OperationSidebar } from "@web/features/operations/ui/components/operation-sidebar.js";
import styles from "@web/features/operations/ui/components/operations-page.module.css";
import { RunTraceInspector } from "@web/features/operations/ui/components/run-trace-inspector.js";
import { useOperationRun } from "@web/features/operations/ui/hooks/use-operation-run.js";
import { useSeedInput } from "@web/features/operations/ui/hooks/use-seed-input.js";
import type { OperationItem } from "@web/features/operations/ui/model/operation-form.types.js";
import { operationFormView, operationRunView, routePlanArgs, savedRoutePlanPath } from "@web/features/operations/ui/model/operation-page-view.js";
import { operationQuery, readOperationQuery } from "@web/features/operations/ui/model/operation-query.js";
import { browserOperationCatalog } from "@web/features/operations/ui/operation-catalog.js";

import type { WorkspaceSlots } from "@web/shared/ui/workspace-slots.types.js";


export function OperationsPage({ renderWorkspace, runner, readSeedPreview }: { readSeedPreview: () => string; renderWorkspace: (slots: WorkspaceSlots) => ReactElement; runner: OperationsRunnerPort }): ReactElement {
  const [initial] = useState(() => readOperationQuery(new URLSearchParams(window.location.search)));
  const [selection, setSelection] = useState(initial.selection);
  const [search, setSearch] = useState(initial.search);
  const [testTopic, setTestTopic] = useState(initial.testTopic);
  const [helpTopic, setHelpTopic] = useState(initial.helpTopic);
  const [planTopic, setPlanTopic] = useState(initial.planTopic || Object.keys(browserOperationCatalog.topics.plan)[0] || "");
  const [positionals, setPositionals] = useState(initial.positionals);
  const [options, setOptions] = useState(initial.options);
  const usesStdin = selection.command === "seed" && options["--design"] === "-";
  const { seedSource, seedEditorOpen, setSeedEditorOpen, seedLoadError, seedTooLarge, seedInput, importSeed, resetSeed, changeSeed } = useSeedInput(readSeedPreview, usesStdin);
  const runButton = useRef<HTMLButtonElement>(null);
  const resultPanel = useRef<HTMLElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmingRoutePlan, setConfirmingRoutePlan] = useState(false);
  const [routeSelection, setRouteSelection] = useState<{ applicationId: string; fingerprint: string; keys: string[] } | null>(null);
  const [routePlanPath, setRoutePlanPath] = useState(".monoatlas/fastify-routes-plan.json");
  const { workspace, loadingWorkspace, run, runError, submitting, downloadError,
    downloadBusy, fullStdout, hasActiveRun, events, gaps, eventError, eventsDrained, cancelling,
    start, cancel, loadOutput, downloadOutput, clearRun } = useOperationRun(runner);

  const { testingInspection, analysisFinal, traceEligible, canInspectReport, selectedApplicationId, routeReview, selectedRouteKeys } =
    operationRunView({ run, fullStdout, selection, testTopic, positionals, routeSelection });
  const { command, form, activeTopic, argsSchema, filteredItems, groups, optionEntries, args, preview, terminalCommand, hasRequiredValues, hasRequiredOptions, requiresReview, commandExamples, item } =
    operationFormView({ selection, search, testTopic, helpTopic, planTopic, positionals, options, seedInput });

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
      resetSeed();
      setConfirming(false);
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [resetSeed]);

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
  const planArgs = routePlanArgs(routeReview, selectedApplicationId, selectedRouteKeys, routePlanPath);
  const runRoutePlan = async (): Promise<void> => {
    const args = planArgs.args;
    if (!args.length || !(await start(args))) return;
    setConfirmingRoutePlan(false);
    requestAnimationFrame(() => resultPanel.current?.focus());
  };
  const savedRoutePlan = savedRoutePlanPath(run, fullStdout);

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

  const sidebar = <OperationSidebar search={search} setSearch={setSearch} groups={groups} filteredItems={filteredItems} item={item} selectItem={selectItem} />;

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

        <OperationInputs selection={selection} setSelection={setSelection} testTopic={testTopic} setTestTopic={setTestTopic} helpTopic={helpTopic} setHelpTopic={setHelpTopic}
          planTopic={planTopic} setPlanTopic={setPlanTopic} command={command} form={form} argsSchema={argsSchema} positionals={positionals} setPositionals={setPositionals}
          options={options} setOptions={setOptions} optionEntries={optionEntries} setOption={setOption} usesStdin={usesStdin} seedInput={seedInput} seedSource={seedSource}
          changeSeed={changeSeed} seedEditorOpen={seedEditorOpen} setSeedEditorOpen={setSeedEditorOpen} seedLoadError={seedLoadError}
          seedTooLarge={seedTooLarge} importSeed={importSeed} downloadPlanExample={downloadPlanExample} />

        {routeReview && <FastifyRouteReview data={routeReview} selected={selectedRouteKeys} onToggle={toggleRoute}
          planPath={routePlanPath} onPlanPathChange={setRoutePlanPath} onCreatePlan={() => setConfirmingRoutePlan(true)}
          disabled={hasActiveRun || submitting || routeReview.errors.length > 0} />}

        <div className={styles.preview}>
          <div className={styles.previewHeading}><strong className={styles.commandLabel}><SquareTerminal size={15} aria-hidden="true" />Command preview</strong><CopyButton value={terminalCommand} label="Copy command" hint={seedInput ? "Copy the command and its complete design JSON" : "Copy a command ready to run in your terminal"} /></div>
          <pre className={styles.previewCode}><code>{preview}</code></pre>
        </div>

        <OperationActions workspace={workspace} loadingWorkspace={loadingWorkspace} run={run} hasActiveRun={hasActiveRun} submitting={submitting}
          hasRequiredValues={hasRequiredValues} hasRequiredOptions={hasRequiredOptions} usesStdin={usesStdin} seedInput={seedInput} begin={begin}
          runButton={runButton} requiresReview={requiresReview} cancelling={cancelling} cancel={cancel} />
      </section>

      {runError && <InlineNotice tone="error">{runError}</InlineNotice>}
      {!run?.analysis?.channel && eventError && <InlineNotice tone="error">{eventError}</InlineNotice>}
      {run && <OperationRunResult run={run} resultPanel={resultPanel} analysisFinal={analysisFinal} cancelling={cancelling} canInspectReport={canInspectReport}
        fullStdout={fullStdout} testingInspection={testingInspection} traceEligible={traceEligible} hasActiveRun={hasActiveRun} downloadBusy={downloadBusy}
        downloadOutput={downloadOutput} loadOutput={loadOutput} downloadError={downloadError} savedRoutePlan={savedRoutePlan}
        openPlan={(path) => { setSelection({ command: "apply" }); setPositionals({ "<plan.json>": path }); setOptions({}); }}
        clearAndFocus={() => { clearRun(); runButton.current?.focus(); }} />}

      <RunTraceInspector liveEvents={events} liveGaps={gaps} liveError={eventError} liveDrained={eventsDrained}
        channel={run?.analysis?.channel} protocolFault={run?.analysis?.protocolFault} />

      <OperationConfirmations confirming={confirming} setConfirming={setConfirming} confirmingRoutePlan={confirmingRoutePlan} setConfirmingRoutePlan={setConfirmingRoutePlan}
        workspace={workspace} preview={preview} routePlanPreview={planArgs.preview} runError={runError} execute={execute} runRoutePlan={runRoutePlan} submitting={submitting} />
    </div>,
  });
}
