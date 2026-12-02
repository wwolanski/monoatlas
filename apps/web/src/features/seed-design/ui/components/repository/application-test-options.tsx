import { clientTestingCatalog, normalizeClientTesting } from "@repoatlas/analyzer/architecture";
import { useState, type FormEvent, type ReactElement } from "react";

import type { RepositoryEditorActions } from "@web/features/seed-design/application/state/store/seed-design-store.types.js";
import styles from "@web/features/seed-design/ui/components/repository/repository-designer.module.css";

import type { ClientTestingOptions, RepositoryApplication, RepositoryModelConfig } from "@repoatlas/analyzer/architecture";

type ClientTesting = Required<ClientTestingOptions>;
type ServerTesting = Extract<NonNullable<RepositoryApplication["testing"]>, { files: readonly string[] }>;

function filePatterns(value: string): string[] {
  return value.split("\n").map((entry) => entry.trim()).filter(Boolean);
}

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
  const [files, setFiles] = useState(serverTesting?.files.join("\n") ?? "");
  const [notice, setNotice] = useState<string | null>(null);
  const [editingServer, setEditingServer] = useState(false);

  const update = (testing: RepositoryApplication["testing"]): void => {
    const problem = onEdit((value) => ({ ...value, applications: {
      ...value.applications,
      [applicationId]: { ...value.applications[applicationId], testing },
    } }));
    setNotice(problem ?? "Application test settings saved.");
  };

  const saveServer = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const selectedFiles = filePatterns(files);
    if (!selectedFiles.length) {
      setNotice("Add at least one test file pattern.");
      return;
    }
    update({ runner: "node-test", environment: "node", files: selectedFiles });
    setEditingServer(false);
  };

  if (!application) return <p role="alert">Select a declared application to configure its tests.</p>;

  if (isClient) {
    const value = normalizeClientTesting(clientTesting ?? undefined);
    return <div className={styles.editor}>
      <section className={styles.section} aria-label="Application test settings">
        <h3>React Vitest settings</h3>
        <p className={styles.note}>These settings configure Vitest for this React application. The suite list above describes all its declared test runners.</p>
        <button type="button" role="switch" aria-label="Manage React Vitest settings" aria-checked={enabled} onClick={() => update(enabled ? null : { ...clientTestingCatalog.defaults })}>
          {enabled ? "Disable React Vitest settings" : "Enable React Vitest settings"}
        </button>
        {enabled && Object.entries(clientTestingCatalog.decisions).map(([key, decision]) => {
          const optionKey = key as keyof ClientTestingOptions;
          const selected = value[optionKey];
          return <label className={styles.field} key={key}>{decision.label}
            <select value={selected} onChange={(event) => update(normalizeClientTesting({ ...value, [optionKey]: event.target.value }))}>
              {Object.entries(decision.options).map(([option, definition]) => <option value={option} key={option}>{definition.label}</option>)}
            </select>
            <small>{decision.options[String(selected)]?.description ?? decision.description}</small>
          </label>;
        })}
      </section>
      {notice && <p role="status">{notice}</p>}
    </div>;
  }

  return <div className={styles.editor}>
    <section className={styles.section} aria-label="Server test settings">
      <h3>Server test settings</h3>
      <p className={styles.note}>The server application declaration uses the Node.js test runner and an explicit list of file patterns relative to this application workspace.</p>
      <button type="button" role="switch" aria-label="Manage server tests" aria-checked={enabled} onClick={() => {
        if (enabled) {
          update(null);
          setEditingServer(false);
        } else {
          setEditingServer(true);
          setNotice(null);
        }
      }}>{enabled ? "Disable server tests" : "Enable server tests"}</button>
      {(enabled || editingServer) && <form className={styles.stack} onSubmit={saveServer}>
        <label className={styles.field}>Test file patterns<textarea rows={4} spellCheck={false} value={files} onChange={(event) => setFiles(event.target.value)} /><small>One application-relative glob per line. The selected files belong to this server application.</small></label>
        <button className={styles.save} type="submit">Save server test settings</button>
      </form>}
    </section>
    {notice && <p role="status">{notice}</p>}
  </div>;
}
