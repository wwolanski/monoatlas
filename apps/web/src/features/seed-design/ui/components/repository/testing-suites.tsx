import { getTestingCapabilities, testingSystemCatalog, testingSystemConfigSchema, type RepositoryModelConfig, type TestingOwnerReference, type TestingSuiteDeclaration } from "@monoatlas/analyzer/architecture";
import { AlertDialog, Button, Dialog, IconButton, Tabs } from "@radix-ui/themes";
import { Beaker, Check, FlaskConical, GitBranch, MonitorPlay, Pencil, Plus, Trash2, X } from "lucide-react";
import { useRef, useState, type FormEvent, type ReactElement } from "react";

import type { RepositoryEditorActions } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import { JsonContractEditor } from "@web/features/seed-design/ui/components/repository/json-contract-editor.js";
import { TestingListField } from "@web/features/seed-design/ui/components/repository/testing-list-field.js";
import styles from "@web/features/seed-design/ui/components/repository/testing-suites.module.css";

type Suite = TestingSuiteDeclaration;
type SuiteKind = Suite["kind"];
type SuiteRunner = Suite["runner"];
type SuiteEnvironment = Suite["environment"];
type CrossOwnerPlacement = NonNullable<Suite["crossOwnerPlacement"]>;

const suiteProperties = (testingSystemConfigSchema.properties as {
  suites: { items: { properties: {
    kind: { enum: SuiteKind[] };
    runner: { enum: SuiteRunner[] };
    environment: { enum: SuiteEnvironment[] };
    crossOwnerPlacement?: { enum: CrossOwnerPlacement[] };
  } } };
}).suites.items.properties;

const kindLabels: Record<SuiteKind, string> = { unit: "Unit", integration: "Integration", e2e: "End to end" };
const runnerLabels: Record<SuiteRunner, string> = { vitest: "Vitest", "node-test": "Node test", playwright: "Playwright", external: "External runner" };
const purpose: Record<SuiteKind, string> = {
  unit: "Check one function, like a price calculation.",
  integration: "Check parts working together, like an API and its database.",
  e2e: "Follow a complete flow, like placing an order.",
};
const runnerUse: Record<SuiteRunner, string> = {
  vitest: "Run fast checks on functions and components.",
  playwright: "Control a real browser for user journeys.",
  "node-test": "Use the test runner built into Node.js.",
  external: "Use a command supplied by your own test tool.",
};
const kindIcons: Record<SuiteKind, typeof Beaker> = { unit: Beaker, integration: GitBranch, e2e: MonitorPlay };

function ownerRoot(config: RepositoryModelConfig, owner: TestingOwnerReference): string {
  if (owner === "repository") return ".";
  const [kind, id] = owner.split(":", 2);
  const entry = kind === "application" ? config.applications[id]
    : kind === "package" ? config.packages[id]
      : config.technical?.[id];
  return entry ? config.workspaces[entry.workspaceId]?.root ?? "." : ".";
}

function ownerLanguage(config: RepositoryModelConfig, owner: TestingOwnerReference): string {
  if (!owner.startsWith("technical:")) return "javascript";
  const [, id] = owner.split(":", 2);
  return config.technical?.[id]?.language ?? "javascript";
}

function testingProfile(language: string) {
  const key = language === "javascript" || language === "typescript" ? "javascript/typescript" : language;
  return Object.entries(testingSystemCatalog.profiles).find(([name]) => name === key)?.[1];
}

function runnerDefaults(config: RepositoryModelConfig, owner: TestingOwnerReference, runner: SuiteRunner, environment: SuiteEnvironment) {
  const language = ownerLanguage(config, owner);
  const capabilities = getTestingCapabilities(runner, language).capabilities;
  const supportsCoverage = capabilities.includes("coverage");
  const root = ownerRoot(config, owner);
  const sourceRoots = config.testingSystem?.owners.find((entry) => entry.owner === owner)?.sourceRoots ?? ["src"];
  const profile = testingProfile(language);
  const extensions = profile && "extensions" in profile ? profile.extensions : [];
  const extensionGlob = extensions.length ? `**/*.{${extensions.join(",")}}` : "**/*";
  const atRoot = (path: string): string => root === "." ? path : `${root}/${path}`;
  return {
    runnerVersion: runner === "external" ? "" : testingSystemCatalog.runnerVersions[runner]?.[0] ?? "",
    bridgeVersion: runner === "external" ? testingSystemCatalog.bridgeVersions[0] ?? null : null,
    command: runner === "external" ? { executable: "", args: [] } : null,
    environment: runner === "playwright" ? "browser" as const : environment === "browser" ? "node" as const : environment,
    requiredCapabilities: [...capabilities],
    coverage: { mode: supportsCoverage ? "report" as const : "none" as const,
      metrics: supportsCoverage ? ["lines", "branches", "functions", "statements"] as const : [] as const,
      thresholds: {}, include: supportsCoverage ? sourceRoots.map((path) => atRoot(`${path}/${extensionGlob}`)) : [], exclude: [] },
  };
}

/** Keep guided suite creation complete for v3 while preserving v1/v2 declarations. */
function defaultExecutionPolicy(config: RepositoryModelConfig, runner: SuiteRunner): Suite["executionPolicy"] {
  const system = config.testingSystem;
  if (system?.apiVersion !== "monoatlas.testing-system/v3") return undefined;
  if (runner === "external" || runner === "vitest" && system.vitestPolicy === null) return null;
  return { environmentProof: runner === "vitest" ? "project" : "none", maxWorkers: 1, maxConcurrency: null, budget: null };
}

function defaultSuite(config: RepositoryModelConfig, owner: TestingOwnerReference, kind: SuiteKind, runner: SuiteRunner): Suite {
  const root = ownerRoot(config, owner);
  const scope = config.testingSystem?.owners.find((entry) => entry.owner === owner);
  const testRoot = scope?.testRoot ?? "tests";
  const ownerId = owner === "repository" ? "repository" : owner.replace(":", "-");
  const atRoot = (path: string): string => root === "." ? path : `${root}/${path}`;
  const profile = testingProfile(ownerLanguage(config, owner));
  const hasJavaScriptTestConvention = profile && "requiredSuffixes" in profile;
  const defaults = runnerDefaults(config, owner, runner, runner === "playwright" ? "browser" : "node");
  const executionPolicy = defaultExecutionPolicy(config, runner);
  const baseId = `${ownerId}-${kind}-${runner}`;
  const ids = new Set(config.testingSystem?.suites.map((entry) => entry.id));
  let id = baseId;
  let suffix = 2;
  while (ids.has(id)) id = `${baseId}-${suffix++}`;
  return {
    id, owner, kind, runner, runnerVersion: defaults.runnerVersion,
    bridgeVersion: defaults.bridgeVersion, cwd: root, config: null, command: defaults.command,
    retryPolicy: { retries: 0 }, requiredCapabilities: defaults.requiredCapabilities,
    files: { include: [atRoot(hasJavaScriptTestConvention ? `${testRoot}/**/*.${kind}.test.*` : `${testRoot}/**/*`)], exclude: [] },
    timeoutMs: 120_000, environment: defaults.environment,
    ...(executionPolicy === undefined ? {} : { executionPolicy }), participants: [],
    variants: [{ id: "default", required: true, project: null, platform: "any", shards: [] }], prerequisites: [],
    coverage: defaults.coverage,
  };
}

function updateRunner(config: RepositoryModelConfig, suite: Suite, runner: SuiteRunner): Suite {
  const defaults = runnerDefaults(config, suite.owner, runner, suite.environment);
  const executionPolicy = config.testingSystem?.apiVersion === "monoatlas.testing-system/v3"
    ? defaultExecutionPolicy(config, runner) : suite.executionPolicy;
  return { ...suite, ...defaults, runner, config: null,
    ...(executionPolicy === undefined ? {} : { executionPolicy }),
    requiredCapabilities: suite.requiredCapabilities.filter((value) => defaults.requiredCapabilities.includes(value)),
    coverage: defaults.requiredCapabilities.includes("coverage") ? suite.coverage : defaults.coverage };
}

function SuiteEditor({ suite, config, onSave, onAdvancedSave, onCancel, title, isNew, returnFocus, addButtonRef }: {
  suite: Suite;
  config: RepositoryModelConfig;
  onSave: (suite: Suite) => string | null;
  onAdvancedSave: (value: unknown) => string | null;
  onCancel: () => void;
  title: string;
  isNew: boolean;
  returnFocus: { current: HTMLElement | null };
  addButtonRef: { current: HTMLButtonElement | null };
}): ReactElement {
  const [draft, setDraft] = useState(suite);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState("overview");
  const { id, kind, runner, runnerVersion, environment, cwd } = draft;
  const root = ownerRoot(config, suite.owner);
  const canUseSuiteOwner = root !== "." && (kind === "integration" || kind === "e2e") && (cwd === root || cwd.startsWith(`${root}/`));
  const placement = canUseSuiteOwner ? draft.crossOwnerPlacement : "repository";
  const [pickedRunner, setPickedRunner] = useState(!isNew || runner === "external");
  const levelRunner = (level: SuiteKind): SuiteRunner => pickedRunner ? runner : level === "e2e" ? "playwright" : "vitest";
  const changeProfile = (kind: SuiteKind, runner: SuiteRunner): void => {
    const next = runner === draft.runner ? { ...draft, kind } : { ...updateRunner(config, draft, runner), kind };
    if (!isNew) { setDraft(next); return; }
    const previous = defaultSuite(config, suite.owner, draft.kind, draft.runner);
    const proposed = defaultSuite(config, suite.owner, kind, runner);
    setDraft({ ...next, id: draft.id === previous.id ? proposed.id : draft.id,
      files: { ...draft.files, include: draft.files.include.map((pattern) =>
        pattern === previous.files.include[0] ? proposed.files.include[0] : pattern) } });
  };
  const save = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const patterns = (items: readonly string[]): string[] => items.map((item) => item.trim()).filter(Boolean);
    const issue = onSave({ ...draft, id: id.trim(), runnerVersion: runnerVersion.trim(), cwd: cwd.trim(),
      files: { include: patterns(draft.files.include), exclude: patterns(draft.files.exclude) },
      command: draft.command && { ...draft.command, executable: draft.command.executable.trim() },
      ...(draft.crossOwnerPlacement && { crossOwnerPlacement: placement }) });
    setError(issue);
  };

  return <Dialog.Root open onOpenChange={(open) => { if (!open) onCancel(); }}>
    <Dialog.Content className={styles.dialog} maxWidth="760px" onCloseAutoFocus={(event) => {
      event.preventDefault();
      (returnFocus.current?.isConnected ? returnFocus.current : addButtonRef.current)?.focus();
    }}>
      <header className={styles.dialogHeader}>
        <div className={styles.dialogHeadingIcon} aria-hidden="true"><FlaskConical size={20} /></div>
        <div><Dialog.Title>{title}</Dialog.Title><Dialog.Description>Group files to run together in <strong>{root === "." ? "the repository" : root}</strong>. Saving updates your design.</Dialog.Description></div>
        <Dialog.Close><IconButton type="button" variant="ghost" color="gray" aria-label="Close suite editor" className={styles.closeButton} onClick={onCancel}><X size={17} /></IconButton></Dialog.Close>
      </header>
      <div className={styles.dialogForm}>
      <form id="suite-guided-form" onSubmit={save} onChange={() => setError(null)}>
        <Tabs.Root value={tab} onValueChange={setTab} className={styles.tabs}>
          <Tabs.List aria-label="Suite settings" className={styles.tabList}>
            <Tabs.Trigger value="overview" aria-label="Overview">Overview</Tabs.Trigger>
            <Tabs.Trigger value="files" aria-label="File patterns">File patterns</Tabs.Trigger>
          </Tabs.List>
          <Tabs.Content value="overview" className={styles.tabContent}>
            <section className={styles.formSection} aria-label="Suite definition">
              <fieldset className={styles.levels}><legend>What should this suite check?</legend>
                {suiteProperties.kind.enum.map((level) => {
                  const Icon = kindIcons[level];
                  return <label key={level} data-level={level} className={styles.level}>
                    <input type="radio" name="level" aria-label={kindLabels[level]} aria-describedby={"suite-" + level}
                      checked={kind === level} onChange={() => changeProfile(level, levelRunner(level))} />
                    <span className={styles.suiteIcon}><Icon size={17} /></span>
                    <strong>{kindLabels[level]}</strong>
                    <small id={"suite-" + level}>{purpose[level]}</small>
                    {kind === level && <Check size={16} className={styles.selected} />}
                  </label>;
                })}
              </fieldset>
              <div className={styles.fieldGrid}>
                <label className={styles.field}>Suite ID<input aria-label="Suite ID" value={id} onChange={(event) => setDraft({ ...draft, id: event.target.value })} />
                  <small>A unique name used in reports and test policies.</small></label>
                <label className={styles.field}>Runner<select aria-label="Runner" value={runner} onChange={(event) => { setPickedRunner(true); changeProfile(kind, event.target.value as SuiteRunner); }}>
                  {suiteProperties.runner.enum.map((value) => <option key={value} value={value}>{runnerLabels[value]}</option>)}
                </select><small>{runnerUse[runner]}</small></label>
                <label className={styles.field}>Runner version<input aria-label="Runner version" value={runnerVersion} onChange={(event) => setDraft({ ...draft, runnerVersion: event.target.value })} />
                  <small>{runner === "external" ? "Use the tool and exact version, like pytest/9.0.2." : `${runner === "node-test" ? "Supported lines start at" : "Supported versions"} · ${testingSystemCatalog.runnerVersions[runner]?.join(", ")}`}</small>
                </label>
                {runner === "external" && <label className={styles.field}>External executable<input aria-label="External executable" value={draft.command?.executable ?? ""} onChange={(event) => setDraft({ ...draft, command: { executable: event.target.value, args: draft.command?.args ?? [] } })} /><small>The program name, for example pytest. Add arguments below.</small></label>}
                <label className={styles.field}>Environment<select aria-label="Environment" value={environment} disabled={runner === "playwright"} onChange={(event) => setDraft({ ...draft, environment: event.target.value as SuiteEnvironment })}>
                  {suiteProperties.environment.enum.map((value) => <option key={value} value={value}>{value === "node" ? "Node.js" : value === "jsdom" ? "jsdom" : "Browser"}</option>)}
                </select><small>{environment === "browser" ? "Run in a browser. Playwright selects this automatically." : environment === "node"
                  ? "Run without a browser, ideal for server code." : "Simulate a browser page in Node.js for UI checks."}</small></label>
                <label className={styles.field}>Working directory<input aria-label="Working directory" value={cwd} onChange={(event) => setDraft({ ...draft, cwd: event.target.value })} /><small>The runner starts here. Use a dot for the repository root.</small></label>
                {runner === "external" && <div className={styles.fieldWide}><TestingListField label="External command arguments" value={draft.command?.args ?? []} onChange={(args) => setDraft({ ...draft, command: { executable: draft.command?.executable ?? "", args } })} placeholder="--verbose" /></div>}
                {(canUseSuiteOwner || draft.crossOwnerPlacement === "suite-owner") && <label className={styles.field}>Tests spanning workspaces<select aria-label="Cross-owner placement" value={placement ?? "repository"} onChange={(event) => setDraft({ ...draft, crossOwnerPlacement: event.target.value as CrossOwnerPlacement })}>
                  {suiteProperties.crossOwnerPlacement?.enum.filter((value) => value === "repository" || canUseSuiteOwner).map((value) => <option key={value} value={value}>{value === "repository" ? "Repository tests" : "Suite owner workspace"}</option>)}
                </select>
                  <small>Where to keep tests that involve several workspaces.</small>
                  {draft.crossOwnerPlacement === "suite-owner" && !canUseSuiteOwner && <small>Current workspace placement does not match this level and working directory. Saving moves it to repository tests.</small>}
                </label>}
              </div>
              <div className={styles.match}><span>Selected files</span>
                <code>{draft.files.include.join(", ") || "No patterns selected"}</code>
                <button type="button" onClick={() => setTab("files")}>Edit patterns</button>
              </div>
            </section>
          </Tabs.Content>
          <Tabs.Content value="files" className={styles.tabContent}>
            <section className={styles.formSection} aria-labelledby="suite-files-heading">
              <div className={styles.sectionHeading}><div><h3 id="suite-files-heading">Files included in this suite</h3><p>Start at the repository root. A single * matches part of a name, while ** searches nested folders. Exclusions remove matches from this suite.</p></div></div>
              <div className={styles.patternGrid}>
                <TestingListField label="Included file patterns" value={draft.files.include} onChange={(include) => setDraft({ ...draft, files: { ...draft.files, include } })} placeholder={defaultSuite(config, suite.owner, kind, runner).files.include[0]} />
                <TestingListField label="Excluded file patterns" value={draft.files.exclude} onChange={(exclude) => setDraft({ ...draft, files: { ...draft.files, exclude } })} placeholder="**/fixtures/**" />
              </div>
            </section>
          </Tabs.Content>
        </Tabs.Root>
      </form>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.advanced}>
        <JsonContractEditor label="Advanced suite declaration" value={draft} onSave={(value) => {
          const issue = onAdvancedSave(value);
          if (!issue && value && typeof value === "object" && !Array.isArray(value)) setDraft(value as Suite);
          return issue;
        }} />
      </div>
      <footer className={styles.dialogFooter}>
        <Button type="button" variant="soft" color="gray" onClick={onCancel}>Cancel</Button>
        <Button type="submit" form="suite-guided-form" variant="solid" className={styles.primaryButton}>Save suite</Button>
      </footer>
      </div>
    </Dialog.Content>
  </Dialog.Root>;
}

interface EditingSuite { suite: Suite; isNew: boolean; previousId?: string; }

export function TestingSuites({ config, owner, onEdit }: {
  config: RepositoryModelConfig;
  owner: TestingOwnerReference;
  onEdit: RepositoryEditorActions["edit"];
}): ReactElement {
  const system = config.testingSystem;
  const suites = system?.suites.filter((suite) => suite.owner === owner) ?? [];
  const [editing, setEditing] = useState<EditingSuite | null>(null);
  const [removing, setRemoving] = useState<Suite | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const ownerDeclared = Boolean(system?.owners.some((entry) => entry.owner === owner));

  const managed = system?.owners.find((scope) => scope.owner === owner && scope.management === "managed");
  const openSuite = editing?.isNew ? editing.suite : suites.find((suite) => suite.id === editing?.previousId);

  const commitSuite = (suite: Suite, previousId?: string): string | null => onEdit((current) => {
    if (!current.testingSystem) return current;
    const existing = current.testingSystem.suites;
    const nextSuites = previousId ? existing.map((entry) => entry.id === previousId ? suite : entry) : [...existing, suite];
    return { ...current, testingSystem: { ...current.testingSystem, suites: nextSuites } };
  });

  const saveGuided = (suite: Suite): string | null => {
    const issue = commitSuite(suite, editing?.isNew ? undefined : editing?.previousId);
    if (!issue) setEditing(null);
    return issue;
  };

  const updateAdvanced = (value: unknown): string | null => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return "Suite declaration must be a JSON object.";
    const next = value as Suite;
    if (next.owner !== editing?.suite.owner) return "A suite must stay assigned to its selected owner.";
    const issue = commitSuite(next, editing?.isNew ? undefined : editing?.previousId);
    if (!issue) setEditing({ suite: next, isNew: false, previousId: next.id });
    return issue;
  };

  const gates = system?.gates.filter((gate) => gate.requiredSuites.some(({ suite }) => suite === removing?.id)).map(({ id }) => id) ?? [];
  const quarantined = system?.quarantine.some(({ suite }) => suite === removing?.id);
  const blockers = [
    gates.length ? "Remove this suite from the following gates first · " + gates.join(", ") : null,
    quarantined ? "Remove its quarantine entries in Test policies." : null,
    suites.length === 1 && managed?.sourceRoots.length ? "This is the last suite. Add another or switch to Unmanaged in the test scope." : null,
  ].filter(Boolean);
  const removeSuite = (): void => {
    if (!removing || blockers.length) return;
    setRemoveError(onEdit((current) => !current.testingSystem ? current : { ...current, testingSystem: { ...current.testingSystem,
      suites: current.testingSystem.suites.filter((entry) => entry.id !== removing.id) } }));
    setRemoving(null);
  };

  const addSuite = (trigger: HTMLButtonElement): void => {
    returnFocus.current = trigger;
    const preferredRunner: SuiteRunner = ["javascript", "typescript"].includes(ownerLanguage(config, owner)) ? suiteProperties.runner.enum[0] : "external";
    const level = suiteProperties.kind.enum.find((kind) => !suites.some((entry) => entry.kind === kind)) ?? "unit";
    const suite = defaultSuite(config, owner, level, level === "e2e" && preferredRunner !== "external" ? "playwright" : preferredRunner);
    setRemoveError(null);
    setEditing({ suite, isNew: true });
  };

  return <div className={styles.panel}>
    {!system && <p role="status">Add a testing system declaration before configuring suites.</p>}
    {system && !ownerDeclared && <p className={styles.error} role="alert">The selected owner has no testing scope declaration.</p>}
    <section className={styles.suiteSection} aria-label="Test suites">
      <header className={styles.listHeader}>
        <h3>Test suites <span className={styles.count}>{suites.length}</span></h3>
        <Button ref={addButtonRef} type="button" aria-label="New test suite" onClick={(event) => addSuite(event.currentTarget)} disabled={!system || !ownerDeclared} className={styles.addButton}><Plus size={16} aria-hidden="true" />Add</Button>
      </header>
      {suites.length ? <div className={styles.suiteList}>
        {suites.map((suite) => {
          const Icon = kindIcons[suite.kind];
          const runner = suite.command?.executable || runnerLabels[suite.runner];
          return <article className={styles.suiteRow} key={suite.id} data-level={suite.kind}>
            <button type="button" className={styles.suiteOpen} title={`Edit suite ${suite.id}`} aria-label={`Edit suite ${suite.id}`} onClick={(event) => {
              returnFocus.current = event.currentTarget;
              setRemoveError(null);
              setEditing({ suite, isNew: false, previousId: suite.id });
            }}>
              <span className={styles.suiteIcon} aria-hidden="true"><Icon size={18} /></span>
              <span className={styles.suiteInfo}><span className={styles.suiteTitle}>{kindLabels[suite.kind]} · {runner}</span>
                <span className={styles.suiteMeta}>{suite.id}</span>
                <span className={styles.purpose}>{purpose[suite.kind]}</span></span><Pencil size={14} aria-hidden="true" />
            </button>
            <Button type="button" variant="ghost" color="gray" className={styles.removeButton} title={`Remove suite ${suite.id}`} aria-label={`Remove suite ${suite.id}`} onClick={(event) => {
              returnFocus.current = event.currentTarget;
              setRemoving(suite);
            }}><Trash2 size={16} aria-hidden="true" /></Button>
          </article>;
        })}
      </div> : <div className={styles.emptyState}><span className={styles.emptyIcon} aria-hidden="true"><FlaskConical size={20} /></span><div><strong>No test suites yet</strong><p>Choose Add to group related tests and pick the tool that runs them.</p></div></div>}
      {removeError && <p className={styles.error} role="alert">{removeError}</p>}
    </section>
    {editing && openSuite && <SuiteEditor key={JSON.stringify(openSuite)} suite={openSuite} config={config} isNew={editing.isNew} title={editing.isNew ? "New test suite" : `Edit test suite · ${editing.suite.id}`} returnFocus={returnFocus} addButtonRef={addButtonRef}
      onSave={saveGuided} onAdvancedSave={updateAdvanced} onCancel={() => setEditing(null)} />}
    <AlertDialog.Root open={Boolean(removing)} onOpenChange={(open) => { if (!open) setRemoving(null); }}>
      <AlertDialog.Content className={styles.confirmDialog} maxWidth="440px" onCloseAutoFocus={(event) => {
        event.preventDefault();
        (returnFocus.current?.isConnected ? returnFocus.current : addButtonRef.current)?.focus();
      }}>
        <AlertDialog.Title>{blockers.length ? "This suite is still required" : "Remove test suite?"}</AlertDialog.Title>
        <AlertDialog.Description>{blockers.length ? blockers.join(" ") : <>Remove <strong>{removing?.id}</strong> from the design? Test files stay in place.</>}</AlertDialog.Description>
        <div className={styles.confirmActions}><AlertDialog.Cancel><Button type="button" variant="soft" color="gray">{blockers.length ? "Got it" : "Cancel"}</Button></AlertDialog.Cancel>
          <AlertDialog.Action><Button type="button" color="red" disabled={Boolean(blockers.length)} onClick={removeSuite}>Remove suite</Button></AlertDialog.Action></div>
      </AlertDialog.Content>
    </AlertDialog.Root>
  </div>;
}
