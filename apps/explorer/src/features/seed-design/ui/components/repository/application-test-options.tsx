import { clientTestingCatalog, normalizeClientTesting } from "@monoatlas/analyzer/architecture";
import { Switch } from "@radix-ui/themes";
import { useState, type FormEvent, type ReactElement } from "react";

import { ArchitectureChoiceSelect } from "@explorer/shared/ui/components/architecture/architecture-choice-select.js";

import type { RepositoryEditorActions } from "@explorer/features/seed-design/application/state/store/seed-design-store.types.js";
import styles from "@explorer/features/seed-design/ui/components/repository/application-test-options.module.css";
import { TestingListField } from "@explorer/features/seed-design/ui/components/repository/testing-list-field.js";

import type { ClientTestingOptions, RepositoryApplication, RepositoryModelConfig } from "@monoatlas/analyzer/architecture";

type ClientTesting = Required<ClientTestingOptions>;
type ServerTesting = Extract<NonNullable<RepositoryApplication["testing"]>, { files: readonly string[] }>;

export function ApplicationTestOptions(props: {
  config: RepositoryModelConfig;
  applicationId: string;
  onEdit: RepositoryEditorActions["edit"];
}): ReactElement {
  const testing = props.config.applications[props.applicationId]?.testing ?? null;
  return <ApplicationTestOptionsForm key={`${props.applicationId}:${JSON.stringify(testing)}`} {...props} />;
}

function ApplicationTestOptionsForm({ config, applicationId, onEdit }: {
  config: RepositoryModelConfig;
  applicationId: string;
  onEdit: RepositoryEditorActions["edit"];
}): ReactElement {
  const application = config.applications[applicationId];
  const isClient = application?.profile.id === "react-client";
  const current = application?.testing ?? null;
  const enabled = current !== null;
  const serverTesting: ServerTesting | null = current && "files" in current ? current : null;
  const clientTesting: ClientTesting | null = current && !("files" in current) ? current : null;
  const testRoot = application?.architecture?.profile === "module-layered" ? application.architecture.directories.tests : "tests";
  const [files, setFiles] = useState<readonly string[]>(serverTesting?.files ?? [testRoot + "/**/*.test.js"]);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingServer, setEditingServer] = useState(false);

  const update = (testing: RepositoryApplication["testing"]): string | null => {
    const problem = onEdit((value) => ({ ...value, applications: {
      ...value.applications,
      [applicationId]: { ...value.applications[applicationId], testing },
    } }));
    if (!problem) setNotice("Application test settings saved.");
    else setNotice(problem);
    return problem;
  };

  const saveServer = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const selectedFiles = files.map((file) => file.trim()).filter(Boolean);
    if (!selectedFiles.length) {
      setNotice("Add at least one test file pattern.");
      return;
    }
    if (!update({ runner: "node-test", environment: "node", files: selectedFiles })) setEditingServer(false);
  };

  if (!application) return <p role="alert">Select a declared application to configure its tests.</p>;

  if (isClient) {
    const value = normalizeClientTesting(clientTesting ?? undefined);
    const coverageDecision = clientTestingCatalog.decisions.coverage;
    const selectedCoverage = coverageDecision.options[value.coverage];
    return <div className={styles.panel}>
      <section className={styles.card} aria-label="Application test settings" data-muted={!enabled || undefined}>
        <header className={styles.cardHeader}>
          <div className={styles.cardTitle}>
            <h3>React tests</h3>
            <p>Generate Vitest settings for <code>{applicationId}</code>.</p>
          </div>
          <Switch size="1" aria-label="Manage React Vitest settings" checked={enabled} onCheckedChange={() => update(enabled ? null : { ...clientTestingCatalog.defaults })} />
        </header>
        {enabled ? <>
          <dl className={styles.fixedOptions}>
            <div className={styles.fixedOption}><dt>Runner</dt><dd>Vitest</dd></div>
            <div className={styles.fixedOption}><dt>Test layout</dt><dd>Matches source folders</dd></div>
            <div className={styles.fixedOption}><dt>Environment</dt><dd>jsdom · simulated browser</dd></div>
          </dl>
          <div className={styles.coverage}>
            <div className={styles.coverageLabel}>Code coverage
              <small>{selectedCoverage?.description ?? coverageDecision.description}</small>
            </div>
            <ArchitectureChoiceSelect label="Coverage" value={value.coverage} choices={Object.entries(coverageDecision.options).map(([choice, definition]) => ({
              value: choice, label: definition.label,
            }))} onValueChange={(next) => update(normalizeClientTesting({ ...value, coverage: next as ClientTestingOptions["coverage"] }))} />
          </div>
        </> : <p className={styles.status} role="status">Vitest generation is off for this application. Existing browser journeys continue under <code>{config.workspaces[application.workspaceId]?.root}/tests/e2e</code>.</p>}
      </section>
      {notice && <p className={styles.notice} role={notice === "Application test settings saved." ? "status" : "alert"}>{notice}</p>}
    </div>;
  }

  return <div className={styles.panel}>
    <section className={styles.card} aria-label="Server test settings" data-muted={!enabled || undefined}>
      <header className={styles.cardHeader}>
        <div className={styles.cardTitle}>
          <h3>Node.js application tests</h3>
          <p>Select files for the built-in Node.js test runner in <code>{config.workspaces[application.workspaceId]?.root}</code>.</p>
        </div>
        <Switch size="1" aria-label="Manage server tests" checked={enabled || editingServer} onCheckedChange={(checked) => {
          if (!checked && enabled && update(null)) return;
          setEditingServer(checked);
          setNotice(null);
        }} />
      </header>
      {enabled && <dl className={styles.fixedOptions}>
        <div className={styles.fixedOption}><dt>Runner</dt><dd>Node.js test runner</dd></div>
        <div className={styles.fixedOption}><dt>Environment</dt><dd>Node.js</dd></div>
      </dl>}
      {(enabled || editingServer) && <form className={styles.serverForm} onSubmit={saveServer}>
        <p className={styles.note}>Enter paths from <code>{config.workspaces[application.workspaceId]?.root}/</code>, starting with <code>{testRoot}/</code>. Use ** to include nested folders.</p>
        <TestingListField label="Test files" value={files} onChange={(next) => { setFiles(next); setNotice(null); }} placeholder={testRoot + "/integration/*.test.js"} />
        {!enabled && <p className={styles.note}>Save these patterns to enable the runner for this application.</p>}
        <button className={styles.save} type="submit">Save test files</button>
      </form>}
    </section>
    {notice && <p className={styles.notice} role={notice === "Application test settings saved." ? "status" : "alert"}>{notice}</p>}
  </div>;
}
