import { Inbox, Plug, Workflow } from "lucide-react";
import { useState } from "react";

import { PathCode } from "@explorer/shared/ui/components/fields.js";
import { HelpButton } from "@explorer/shared/ui/components/help-button.js";

import { ServerBackgroundStartup } from "@explorer/features/seed-design/ui/components/repository/server-background-startup.js";
import { RuntimeError, RuntimeFormDialog, RuntimeRemove } from "@explorer/features/seed-design/ui/components/repository/server-runtime-dialog.js";
import { availableName, exportPattern, fieldText, identifierPattern, workspaceFile } from "@explorer/features/seed-design/ui/components/repository/server-runtime-fields.js";
import type { RuntimeSettings, RuntimeUpdate } from "@explorer/features/seed-design/ui/components/repository/server-runtime-options.types.js";
import styles from "@explorer/features/seed-design/ui/components/repository/server-runtime.module.css";

import type { ServerWorkersConfig } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

type Consumer = ServerWorkersConfig["consumers"][number];

function ConsumerDialog({ consumer, application, value, onUpdate }: {
  consumer?: Consumer;
} & Omit<RuntimeSettings<ServerWorkersConfig>, "architecture">): ReactElement {
  const title = consumer ? "Edit consumer" : "Add consumer";
  return <RuntimeFormDialog title={title} description="Choose the queue to listen to and the public module function that handles messages."
    action={consumer ? { label: `Edit consumer ${consumer.id}`, iconOnly: true }
      : { label: title, disabled: !application.units.length || !value.queues.length }}
    submit={consumer ? "Save changes" : "Add consumer"} onSave={(fields) => onUpdate((current) => {
      const updated: Consumer = { id: fieldText(fields, "id"), queue: fieldText(fields, "queue"),
        handler: { module: fieldText(fields, "module"), export: fieldText(fields, "handler") } };
      return { ...current, consumers: consumer ? current.consumers.map((item) => item.id === consumer.id ? updated : item) : [...current.consumers, updated] };
    })}>
    <label className={styles.field}>Consumer ID<input name="id" defaultValue={consumer?.id ?? availableName("send-confirmations", value.consumers.map(({ id }) => id))} pattern={identifierPattern} required /><small>Use a unique name with no spaces.</small></label>
    <label className={styles.field}>Queue<select name="queue" defaultValue={consumer?.queue} required>
      {value.queues.map((queue) => <option key={queue} value={queue}>{queue}</option>)}
    </select></label>
    <label className={styles.field}>Handler module<select name="module" defaultValue={consumer?.handler.module} required>
      {application.units.map(({ id }) => <option key={id} value={id}>{id}</option>)}
    </select></label>
    <label className={styles.field}>Handler export<input name="handler" defaultValue={consumer?.handler.export ?? "sendConfirmation"}
      pattern={exportPattern} required /><small>The function your module exports to process one message.</small></label>
  </RuntimeFormDialog>;
}

function AdapterFields({ value, pluginDirectory }: { value: ServerWorkersConfig; pluginDirectory: string }): ReactElement {
  const [custom, setCustom] = useState(value.adapter.kind === "custom");
  const [file, setFile] = useState(value.adapter.kind === "custom" ? value.adapter.file : `${pluginDirectory}/queue-adapter.ts`);
  const [exportName, setExportName] = useState(value.adapter.kind === "custom" ? value.adapter.export : "createQueueAdapter");
  return <>
    <label className={styles.field}>Queue adapter<select name="kind" value={custom ? "custom" : "memory"}
      onChange={(event) => setCustom(event.target.value === "custom")}>
      <option value="memory">In-memory example</option><option value="custom">Custom adapter</option>
    </select></label>
    {custom && <>
      <label className={styles.field}>Adapter file<input name="file" placeholder={`${pluginDirectory}/queue-adapter.ts`} value={file}
        onChange={(event) => setFile(event.target.value)} required /></label>
      <label className={styles.field}>Adapter export<input name="export" placeholder="createQueueAdapter" value={exportName}
        onChange={(event) => setExportName(event.target.value)} pattern={exportPattern} required /></label>
    </>}
    <div className={styles.fieldHelp}>
      <label className={styles.field}>Queue libraries<input name="libraries" defaultValue={value.libraries.join(", ")} placeholder="bullmq, ioredis" /><small>Optional packages used by the adapter, separated by commas.</small></label>
      <HelpButton label="Help with queue libraries" heading="Queue libraries">Enter package names separated by commas.</HelpButton>
    </div>
  </>;
}

function updateAdapter(onUpdate: RuntimeUpdate<ServerWorkersConfig>, fields: FormData): string | null {
  return onUpdate((current) => ({
    ...current,
    adapter: fieldText(fields, "kind") === "custom"
      ? { kind: "custom", file: fieldText(fields, "file"), export: fieldText(fields, "export") }
      : { kind: "memory" },
    libraries: fieldText(fields, "libraries").split(/[\n,]/).map((name) => name.trim()).filter(Boolean),
  }));
}

export function ServerWorkerSettings({ application, architecture, value, onUpdate }: RuntimeSettings<ServerWorkersConfig>): ReactElement {
  const [error, setError] = useState<string | null>(null);
  const { root, units } = application;
  const { adapter, bootstrap, entry, libraries, queues, consumers } = value;
  return <>
    <section className={styles.section} aria-label="Queues">
      <div className={styles.sectionHeading}><Inbox size={17} /><h3>Queues</h3></div>
      <p className={styles.hint}>A queue holds messages until a worker picks them up. For example, each new order can request an email receipt.</p>
      {queues.length ? <ul className={styles.rows}>{queues.map((queue) => {
        const usedBy = consumers.filter((consumer) => consumer.queue === queue).length;
        return <li key={queue} className={styles.item}>
          <div><strong>{queue}</strong><span>{usedBy} {usedBy === 1 ? "consumer" : "consumers"}</span></div>
          <RuntimeRemove label={`Remove queue ${queue}`} unavailable={usedBy ? "Remove or move its consumers first" : undefined}
            onRemove={() => setError(onUpdate((current) => ({ ...current, queues: current.queues.filter((name) => name !== queue) })))} />
        </li>;
      })}</ul> : <p className={styles.empty}>No queues yet.</p>}
      <RuntimeFormDialog title="Add queue" description="Use a name that producers and consumers can share." action={{ label: "Add queue" }}
        submit="Add queue" onSave={(fields) => {
          const name = fieldText(fields, "queue");
          if (queues.includes(name)) return "A queue with this name already exists.";
          return onUpdate((current) => ({ ...current, queues: [...current.queues, name] }));
        }}>
        <label className={styles.field}>Queue name<input name="queue" defaultValue={availableName("order-confirmations", queues)} pattern={identifierPattern} required /><small>Use a unique name with no spaces.</small></label>
      </RuntimeFormDialog>
    </section>
    <section className={styles.section} aria-label="Consumers">
      <div className={styles.sectionHeading}><Workflow size={17} /><h3>Consumers</h3>
        <HelpButton label="Help with consumers" heading="Queue consumers">Each consumer listens to one queue and handles its messages through a function exported by the selected module.</HelpButton>
      </div>
      <p className={styles.hint}>Connect a queue to the module function that will handle each message.</p>
      {consumers.length ? <ul className={styles.rows}>{consumers.map((consumer) => <li key={consumer.id} className={styles.item}>
        <div><strong>{consumer.id}</strong><span>{consumer.queue}</span><code>{consumer.handler.module} · {consumer.handler.export}</code></div>
        <div className={styles.itemActions}><ConsumerDialog consumer={consumer} application={application} value={value} onUpdate={onUpdate} />
          <RuntimeRemove label={`Remove consumer ${consumer.id}`} onRemove={() => setError(onUpdate((current) => ({
            ...current, consumers: current.consumers.filter(({ id }) => id !== consumer.id),
          })))} />
        </div>
      </li>)}</ul> : <p className={styles.empty}>{!queues.length ? "Add a queue first." : !units.length ? "Add a module in Project first." : "No consumers yet."}</p>}
      <ConsumerDialog application={application} value={value} onUpdate={onUpdate} />
      <RuntimeError message={error} />
    </section>
    <section className={styles.section} aria-label="Queue adapter">
      <div className={styles.sectionHeading}><Plug size={17} /><h3>Queue adapter</h3>
        <HelpButton label="Help with queue adapters" heading="Queue adapter">Use a custom adapter to connect a real queue backend such as Redis. The in-memory example keeps messages inside one process.</HelpButton>
      </div>
      <p className={styles.hint}>{adapter.kind === "memory" ? "The example keeps messages in one process. They disappear on restart." : "This adapter connects the worker to your queue service."}</p>
      <dl className={styles.details}>
        <div><dt>Adapter</dt><dd>{adapter.kind === "memory" ? "In-memory example" : "Custom adapter"}</dd></div>
        {adapter.kind === "custom" && <>
          <div><dt>File</dt><dd><PathCode path={workspaceFile(root, adapter.file)} /></dd></div>
          <div><dt>Export</dt><dd><code>{adapter.export}</code></dd></div>
        </>}
        {libraries.length > 0 && <div><dt>Libraries</dt><dd>{libraries.join(", ")}</dd></div>}
      </dl>
      <RuntimeFormDialog title="Edit queue adapter" description={`For a custom adapter, use a path relative to ${root === "." ? "the repository root" : root} within assembly or plugins.`}
        action={{ label: "Edit adapter", edit: true }} onSave={(fields) => updateAdapter(onUpdate, fields)}>
        <AdapterFields value={value} pluginDirectory={architecture.directories.plugins} />
      </RuntimeFormDialog>
    </section>
    <ServerBackgroundStartup root={root} bootstrap={bootstrap} entry={entry} onSave={(nextBootstrap, entryExport) => onUpdate((current) => ({
      ...current, bootstrap: nextBootstrap, entry: { ...current.entry, export: entryExport },
    }))} />
  </>;
}
