import { getTestingCapabilities, testingSystemCatalog, testingSystemConfigSchema } from "@repoatlas/analyzer/architecture";
import { useState, type FormEvent, type ReactElement } from "react";

import type { RepositoryEditorActions } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import { JsonContractEditor } from "@web/features/seed-design/ui/components/repository/json-contract-editor.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";

import type { RepositoryModelConfig, TestingOwnerReference, TestingSuiteDeclaration } from "@repoatlas/analyzer/architecture";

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

function runnerDefaults(config: RepositoryModelConfig, owner: TestingOwnerReference, runner: SuiteRunner, environment: SuiteEnvironment) {
  const language = ownerLanguage(config, owner);
  const capabilities = getTestingCapabilities(runner, language).capabilities;
  const supportsCoverage = capabilities.includes("coverage");
  const root = ownerRoot(config, owner);
  const sourceRoots = config.testingSystem?.owners.find((entry) => entry.owner === owner)?.sourceRoots ?? ["src"];
  const profileKey = ["javascript", "typescript"].includes(language) ? "javascript/typescript" : language;
  const profile = testingSystemCatalog.profiles[profileKey];
  const extensions = Array.isArray(profile?.extensions) ? profile.extensions.filter((item): item is string => typeof item === "string") : [];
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

function defaultSuite(config: RepositoryModelConfig, owner: TestingOwnerReference, kind: SuiteKind, runner: SuiteRunner): Suite {
  const root = ownerRoot(config, owner);
  const scope = config.testingSystem?.owners.find((entry) => entry.owner === owner);
  const testRoot = scope?.testRoot ?? "tests";
  const ownerId = owner === "repository" ? "repository" : owner.replace(":", "-");
  const atRoot = (path: string): string => root === "." ? path : `${root}/${path}`;
  const profileKey = ["javascript", "typescript"].includes(ownerLanguage(config, owner)) ? "javascript/typescript" : ownerLanguage(config, owner);
  const hasJavaScriptTestConvention = Array.isArray(testingSystemCatalog.profiles[profileKey]?.requiredSuffixes);
  const defaults = runnerDefaults(config, owner, runner, runner === "playwright" ? "browser" : "node");
  return {
    id: `${ownerId}-${kind}-${runner}`, owner, kind, runner, runnerVersion: defaults.runnerVersion,
    bridgeVersion: defaults.bridgeVersion, cwd: root, config: null, command: defaults.command,
    retryPolicy: { retries: 0 }, requiredCapabilities: defaults.requiredCapabilities,
    files: { include: [atRoot(hasJavaScriptTestConvention ? `${testRoot}/**/*.${kind}.test.*` : `${testRoot}/**/*`)], exclude: [] },
    timeoutMs: 120_000, environment: defaults.environment, participants: [],
    variants: [{ id: "default", required: true, project: null, platform: "any", shards: [] }], prerequisites: [],
    coverage: defaults.coverage,
  };
}

function updateRunner(config: RepositoryModelConfig, suite: Suite, runner: SuiteRunner): Suite {
  const defaults = runnerDefaults(config, suite.owner, runner, suite.environment);
  return { ...suite, ...defaults, runner, config: null,
    requiredCapabilities: suite.requiredCapabilities.filter((value) => defaults.requiredCapabilities.includes(value)),
    coverage: defaults.requiredCapabilities.includes("coverage") ? suite.coverage : defaults.coverage };
}

function patternLines(value: string): string[] {
  return value.split("\n").map((line) => line.trim()).filter(Boolean);
}

function SuiteEditor({ suite, config, onSave, onAdvancedSave }: {
  suite: Suite;
  config: RepositoryModelConfig;
  onSave: (suite: Suite) => string | null;
  onAdvancedSave: (value: unknown) => string | null;
}): ReactElement {
  const [draft, setDraft] = useState(suite);
  const [include, setInclude] = useState(suite.files.include.join("\n"));
  const [exclude, setExclude] = useState(suite.files.exclude.join("\n"));
  const [commandArgs, setCommandArgs] = useState(suite.command?.args.join("\n") ?? "");
  const [error, setError] = useState<string | null>(null);
  const { id, kind, runner, runnerVersion, environment, cwd } = draft;
  const root = ownerRoot(config, suite.owner);
  const canUseSuiteOwner = root !== "." && (kind === "integration" || kind === "e2e") && (cwd === root || cwd.startsWith(`${root}/`));
  const placement = canUseSuiteOwner ? draft.crossOwnerPlacement : "repository";
  const changeRunner = (nextRunner: SuiteRunner): void => {
    setDraft(updateRunner(config, draft, nextRunner));
    setCommandArgs("");
  };
  const save = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setError(onSave({ ...draft, id: id.trim(), runnerVersion: runnerVersion.trim(), cwd: cwd.trim(),
      command: draft.command && { executable: draft.command.executable.trim(), args: commandArgs ? commandArgs.split("\n") : [] },
      files: { include: patternLines(include), exclude: patternLines(exclude) },
      ...(draft.crossOwnerPlacement && { crossOwnerPlacement: placement }) }));
  };

  return <div className={styles.stack}>
    <form className={styles.stack} onSubmit={save}>
      <label className={styles.field}>Suite ID<input aria-label="Suite ID" value={id} onChange={(event) => setDraft({ ...draft, id: event.target.value })} /></label>
      <label className={styles.field}>Test level<select aria-label="Test level" value={kind} onChange={(event) => setDraft({ ...draft, kind: event.target.value as SuiteKind })}>
        {suiteProperties.kind.enum.map((value) => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label className={styles.field}>Runner<select aria-label="Test runner" value={runner} onChange={(event) => changeRunner(event.target.value as SuiteRunner)}>
        {suiteProperties.runner.enum.map((value) => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label className={styles.field}>Runner version<input aria-label="Runner version" value={runnerVersion} onChange={(event) => setDraft({ ...draft, runnerVersion: event.target.value })} />
        <small>{runner === "external" ? "Use executable/version, such as pytest/9.0.2." : `Supported versions ${testingSystemCatalog.runnerVersions[runner]?.join(", ") ?? "none"}.`}</small>
      </label>
      {runner === "external" && <>
        <label className={styles.field}>External executable<input aria-label="External executable" value={draft.command?.executable ?? ""} onChange={(event) => setDraft({ ...draft, command: { executable: event.target.value, args: [] } })} /></label>
        <label className={styles.field}>External command arguments<textarea aria-label="External command arguments" rows={2} value={commandArgs} onChange={(event) => setCommandArgs(event.target.value)} /></label>
      </>}
      <label className={styles.field}>Environment<select aria-label="Test environment" value={environment} disabled={runner === "playwright"} onChange={(event) => setDraft({ ...draft, environment: event.target.value as SuiteEnvironment })}>
        {suiteProperties.environment.enum.map((value) => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label className={styles.field}>Working directory<input aria-label="Suite working directory" value={cwd} onChange={(event) => setDraft({ ...draft, cwd: event.target.value })} /></label>
      <label className={styles.field}>Included suite file patterns<textarea aria-label="Included suite file patterns" rows={3} value={include} onChange={(event) => setInclude(event.target.value)} />
        <small>Repository relative globs, one per line.</small></label>
      <label className={styles.field}>Excluded suite files<textarea aria-label="Excluded suite file patterns" rows={2} value={exclude} onChange={(event) => setExclude(event.target.value)} />
        <small>Repository relative globs, one per line.</small></label>
      <label className={styles.field}>Cross owner placement<select aria-label="Cross owner placement" value={placement ?? "repository"} onChange={(event) => setDraft({ ...draft, crossOwnerPlacement: event.target.value as CrossOwnerPlacement })}>
        {suiteProperties.crossOwnerPlacement?.enum.filter((value) => value === "repository" || canUseSuiteOwner).map((value) => <option key={value} value={value}>{value === "repository" ? "Repository tests" : "Suite owner workspace"}</option>)}
      </select>
        {draft.crossOwnerPlacement === "suite-owner" && !canUseSuiteOwner && <small>The current workspace placement is invalid for this level, owner, or working directory. Saving moves it to repository tests.</small>}
      </label>
      {error && <p role="alert">{error}</p>}
      <button className={styles.save} type="submit">Save suite</button>
    </form>
    <JsonContractEditor label="Advanced suite declaration" value={suite} onSave={onAdvancedSave} />
  </div>;
}

export function TestingSuites({ config, owner, onEdit }: {
  config: RepositoryModelConfig;
  owner: TestingOwnerReference;
  onEdit: RepositoryEditorActions["edit"];
}): ReactElement {
  const system = config.testingSystem;
  const suites = system?.suites.filter((suite) => suite.owner === owner) ?? [];
  const [kind, setKind] = useState<SuiteKind>(suiteProperties.kind.enum[0]);
  const [runner, setRunner] = useState<SuiteRunner>(["javascript", "typescript"].includes(ownerLanguage(config, owner)) ? suiteProperties.runner.enum[0] : "external");
  const [pendingSuite, setPendingSuite] = useState<Suite | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const ownerDeclared = Boolean(system?.owners.some((entry) => entry.owner === owner));

  const commitSuite = (suite: Suite, previousId?: string): string | null => onEdit((current) => {
    if (!current.testingSystem) return current;
    const existing = current.testingSystem.suites;
    const suites = previousId ? existing.map((entry) => entry.id === previousId ? suite : entry) : [...existing, suite];
    return { ...current, testingSystem: { ...current.testingSystem, suites } };
  });

  const updateAdvanced = (value: unknown, suite: Suite, pending: boolean): string | null => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return "Suite declaration must be a JSON object.";
    const next = value as Suite;
    if (next.owner !== suite.owner) return "A suite must stay assigned to its selected owner.";
    const issue = commitSuite(next, pending ? undefined : suite.id);
    if (!issue && pending) setPendingSuite(null);
    return issue;
  };

  const removeSuite = (suite: Suite): void => {
    let linked = false;
    const result = onEdit((current) => {
      if (!current.testingSystem) return current;
      linked = current.testingSystem.gates.some((gate) => gate.requiredSuites.some(({ suite: id }) => id === suite.id)) ||
        current.testingSystem.quarantine.some(({ suite: id }) => id === suite.id);
      return { ...current, testingSystem: { ...current.testingSystem,
        suites: current.testingSystem.suites.filter((entry) => entry.id !== suite.id) } };
    });
    setRemoveError(result ? `${result}${linked ? " Remove this suite from its gate and quarantine entries before deleting it." : ""}` : null);
  };

  const addSuite = (): void => {
    const suite = defaultSuite(config, owner, kind, runner);
    const ids = new Set((system?.suites ?? []).map(({ id }) => id));
    let id = suite.id;
    let suffix = 2;
    while (ids.has(id)) id = `${suite.id}-${suffix++}`;
    setPendingSuite({ ...suite, id });
  };

  return <div className={styles.editor}>
    {!system && <p role="status">Add a testing system declaration before configuring suites.</p>}
    {system && !ownerDeclared && <p role="alert">The selected owner has no testing scope declaration.</p>}
    <section className={styles.section} aria-label="Test suites">
      <h3>Test suites<span>{suites.length}</span></h3>
      {suites.map((suite) => <details className={styles.disclosure} key={`${suite.id}:${JSON.stringify(suite)}`}>
        <summary>{suite.id} · {suite.kind} · {suite.runner}</summary>
        <SuiteEditor key={`${suite.id}:${JSON.stringify(suite)}`} suite={suite} config={config}
          onSave={(value) => commitSuite(value, suite.id)} onAdvancedSave={(value) => updateAdvanced(value, suite, false)} />
        <button type="button" onClick={() => removeSuite(suite)}>Remove suite</button>
      </details>)}
      {pendingSuite && <details className={styles.disclosure} open>
        <summary>New suite · {pendingSuite.kind} · {pendingSuite.runner}</summary>
        <SuiteEditor key={`${pendingSuite.id}:${JSON.stringify(pendingSuite)}`} suite={pendingSuite} config={config}
          onSave={(value) => { const issue = commitSuite(value); if (!issue) setPendingSuite(null); return issue; }}
          onAdvancedSave={(value) => updateAdvanced(value, pendingSuite, true)} />
        <button type="button" onClick={() => setPendingSuite(null)}>Discard draft</button>
      </details>}
      {removeError && <p role="alert">{removeError}</p>}
      <div className={styles.addUnit}>
        <label className={styles.field}>Test level<select aria-label="New suite test level" value={kind} onChange={(event) => setKind(event.target.value as SuiteKind)}>
          {suiteProperties.kind.enum.map((value) => <option key={value} value={value}>{value}</option>)}
        </select></label>
        <label className={styles.field}>Runner<select aria-label="New suite runner" value={runner} onChange={(event) => setRunner(event.target.value as SuiteRunner)}>
          {suiteProperties.runner.enum.map((value) => <option key={value} value={value}>{value}</option>)}
        </select></label>
        <button type="button" disabled={!system || !ownerDeclared || Boolean(pendingSuite)} onClick={addSuite}>Add suite</button>
      </div>
    </section>
  </div>;
}
