import { createServerHttp, createServerSchedule, createServerWorkers } from "@monoatlas/analyzer/architecture";
import { AlertDialog, Button, Switch, Tooltip } from "@radix-ui/themes";
import { useRef, useState } from "react";

import { serverSettings } from "@explorer/shared/ui/architecture/model/workspace-presentation.js";
import { Entity } from "@explorer/shared/ui/components/entity.js";
import { PathCode } from "@explorer/shared/ui/components/fields.js";
import { HelpButton } from "@explorer/shared/ui/components/help-button.js";

import { ConfigurationDetail } from "@explorer/features/seed-design/ui/components/configuration/configuration-detail.js";
import { ConfigurationItem } from "@explorer/features/seed-design/ui/components/configuration/configuration-item.js";
import layout from "@explorer/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import learn from "@explorer/features/seed-design/ui/components/configuration/learn.module.css";
import { RequestLogging } from "@explorer/features/seed-design/ui/components/repository/request-logging.js";
import { ServerHttpSettings } from "@explorer/features/seed-design/ui/components/repository/server-http-settings.js";
import { RuntimeError } from "@explorer/features/seed-design/ui/components/repository/server-runtime-dialog.js";
import { workspaceFile } from "@explorer/features/seed-design/ui/components/repository/server-runtime-fields.js";
import type { RuntimeKind, RuntimeTarget, RuntimeUpdate, ServerRuntimeProps } from "@explorer/features/seed-design/ui/components/repository/server-runtime-options.types.js";
import styles from "@explorer/features/seed-design/ui/components/repository/server-runtime.module.css";
import { ServerScheduleSettings } from "@explorer/features/seed-design/ui/components/repository/server-schedule-settings.js";
import { ServerWorkerSettings } from "@explorer/features/seed-design/ui/components/repository/server-worker-settings.js";

import type { ServerArchitectureConfig } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

const mechanisms = {
  fastify: { label: serverSettings.fastify, summary: "Let clients call your API, for example to place an order.", help: "Each module that exposes routes registers them through its own register-http.ts file. Open HTTP settings to choose participating modules, change route registration and configure plugins.",
    removal: "The HTTP factory, module registrations and local route declarations will be removed from this design." },
  schedule: { label: serverSettings.schedule, summary: "Run a task at a set time, like a nightly stock check.", help: "Configure a repeating interval or a daily time and time zone for each job. Each job calls an exported module function.",
    removal: "All scheduled jobs and their startup settings will be removed from this design." },
  workers: { label: serverSettings.workers, summary: "Process queued work, like sending receipts after checkout.", help: "Workers pass queued messages to module functions. Use Workers settings to declare queues, consumers and the queue adapter.",
    removal: "All queues, consumers, adapter settings and worker startup settings will be removed from this design." },
} satisfies Record<RuntimeKind, { label: string; summary: string; help: string; removal: string }>;

const kinds: readonly RuntimeKind[] = ["fastify", "schedule", "workers"];

function editArchitecture({ application, onEdit }: ServerRuntimeProps, update: (architecture: ServerArchitectureConfig) => ServerArchitectureConfig): string | null {
  return onEdit((config) => {
    const app = config.applications[application.id];
    if (app?.architecture?.profile !== "module-layered") return config;
    return { ...config, applications: { ...config.applications, [application.id]: { ...app, architecture: update(app.architecture) } } };
  });
}

function updateSetting<K extends RuntimeKind>(props: ServerRuntimeProps, kind: K): RuntimeUpdate<NonNullable<ServerArchitectureConfig[K]>> {
  return (update) => editArchitecture(props, (current) => {
    const value = current[kind];
    return value ? { ...current, [kind]: update(value) } : current;
  });
}

function enableMechanism(architecture: ServerArchitectureConfig, kind: RuntimeKind): ServerArchitectureConfig {
  switch (kind) {
    case "fastify": return { ...architecture, fastify: createServerHttp(architecture) };
    case "schedule": return { ...architecture, schedule: createServerSchedule(architecture) };
    case "workers": return { ...architecture, workers: createServerWorkers(architecture) };
  }
}

function runtimeSummary(kind: RuntimeKind, architecture: ServerArchitectureConfig): string {
  if (kind === "fastify" && architecture.fastify) {
    const count = Object.keys(architecture.fastify.modules).length;
    return `${count} ${count === 1 ? "module" : "modules"} · Logging ${architecture.logging?.requests ? "on" : "off"}`;
  }
  if (kind === "schedule" && architecture.schedule) {
    const count = architecture.schedule.jobs.length;
    return `${count} scheduled ${count === 1 ? "job" : "jobs"}`;
  }
  if (kind === "workers" && architecture.workers) {
    const { queues, consumers } = architecture.workers;
    return `${queues.length} ${queues.length === 1 ? "queue" : "queues"} · ${consumers.length} ${consumers.length === 1 ? "consumer" : "consumers"}`;
  }
  return "Off";
}

export function ServerRuntimeOptions({ target, onOpen, onClose, ...props }: ServerRuntimeProps & {
  target: RuntimeTarget | null; onOpen: (target: Required<RuntimeTarget>) => void; onClose: () => void;
}): ReactElement | null {
  const architecture = props.application.server?.architecture;
  const [disabling, setDisabling] = useState<RuntimeKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState<{ kind: RuntimeKind; architecture: ServerArchitectureConfig } | null>(null);
  const switchRef = useRef<HTMLButtonElement>(null);
  if (!architecture) return null;
  return <>
    <h2><Entity kind="runtime" size={23} />Runtime
      <HelpButton label="About runtime" heading="Server runtime">Choose how work reaches your modules. The gear shows what each switch adds. Turn it on, then connect a module to handle the work.</HelpButton>
      <small>{kinds.filter((kind) => architecture[kind]).length} of {kinds.length} on</small>
    </h2>
    {kinds.map((kind) => {
      const { label, summary, removal } = mechanisms[kind];
      const enabled = Boolean(architecture[kind]);
      const action = enabled ? "Review before turning off. " + removal : "Enable " + label + ". " + summary;
      return <section key={kind} aria-label={label}>
        <ConfigurationItem id={kind} label={label} hint={summary} open={target?.kind === kind}
          summary={enabled ? runtimeSummary(kind, architecture) : kind === "fastify" ? "Accept API requests" : kind === "schedule" ? "Run jobs at set times" : "Process queued messages"}
          onConfigure={(trigger) => { setError(null); onOpen({ kind, trigger }); }}>
          <Tooltip content={action}><span className={learn.toggle}>
          <Switch size="1" type="button" checked={enabled} aria-description={action} aria-label={kind === "fastify" ? "HTTP (Fastify)" : label} onClick={(event) => { switchRef.current = event.currentTarget; }} onCheckedChange={(checked) => {
            setAttempt({ kind, architecture });
            setError(null);
            if (checked) setError(editArchitecture(props, (current) => enableMechanism(current, kind)));
            else {
              const disabledChoice = kind === "fastify"
                ? props.options?.decisions.find(({ id }) => id === "http")?.options.find(({ value }) => !value)
                : undefined;
              const reasons = disabledChoice?.available === false ? disabledChoice.reasons.map(({ message }) => message) : [];
              if (reasons.length) setError(reasons.join(" ") + (architecture.logging?.requests ? " Turn off request logging in HTTP settings first." : ""));
              else setDisabling(kind);
            }
          }} />
          </span></Tooltip>
        </ConfigurationItem>
        {disabling === null && attempt?.kind === kind && attempt.architecture === architecture && <RuntimeError message={error} />}
      </section>;
    })}
    <AlertDialog.Root open={disabling !== null} onOpenChange={(open) => {
      if (!open) { setDisabling(null); setError(null); }
    }}>
      <AlertDialog.Content maxWidth="420px" onCloseAutoFocus={(event) => {
        event.preventDefault();
        switchRef.current?.focus();
      }}>
        <AlertDialog.Title>Turn off {disabling && mechanisms[disabling].label}?</AlertDialog.Title>
        <AlertDialog.Description size="2" color="gray">{disabling && runtimeSummary(disabling, architecture)}. {disabling && mechanisms[disabling].removal}</AlertDialog.Description>
        <RuntimeError message={error} />
        <div className={styles.dialogActions}>
          <AlertDialog.Cancel><Button type="button" color="gray" variant="soft">Cancel</Button></AlertDialog.Cancel>
          <Button type="button" color="red" onClick={() => {
            if (!disabling) return;
            const problem = editArchitecture(props, (current) => {
              const next = { ...current };
              delete next[disabling];
              return next;
            });
            setError(problem);
            if (!problem) {
              setDisabling(null);
              if (disabling === target?.kind) onClose();
            }
          }}>Turn off</Button>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Root>
  </>;
}

export function ServerRuntimeDetails({ target, onClose, ...props }: ServerRuntimeProps & {
  target: RuntimeTarget; onClose: () => void;
}): ReactElement | null {
  const architecture = props.application.server?.architecture;
  const { kind } = target;
  const [error, setError] = useState<string | null>(null);
  if (!architecture) return null;
  const { label, summary, help } = mechanisms[kind];
  const shared = { application: props.application, architecture, config: props.config, options: props.options };
  return <ConfigurationDetail title={`${label} settings`} context={`Runtime · ${props.application.id}`} mark={<Entity kind={kind} size={35} />} onClose={onClose}>
    <div className={layout.detailContent} key={kind}>
      <p className={learn.lead}>{summary}</p>
      {!architecture[kind] ? <section className={styles.section}>
        <h3>How {label} works</h3>
        <p className={styles.hint}>{help}</p>
        <p className={styles.hint}>Enable {label} to add its entry file to the design and choose {kind === "fastify" ? "modules, logging and HTTP options" : kind === "workers" ? "queues and handlers" : "which jobs to run"}.</p>
        <Button size="2" onClick={() => setError(editArchitecture(props, (current) => enableMechanism(current, kind)))}>Enable {label}</Button>
        <RuntimeError message={error} />
      </section> : kind !== "fastify" && <p className={styles.workspace}>Entry file<PathCode path={workspaceFile(props.application.root, architecture[kind].entry.file)} /></p>}
      {kind === "fastify" && architecture.fastify && <ServerHttpSettings {...shared} logging={<RequestLogging {...props} />} value={architecture.fastify} onUpdate={updateSetting(props, "fastify")} />}
      {kind === "schedule" && architecture.schedule && <ServerScheduleSettings {...shared} value={architecture.schedule} onUpdate={updateSetting(props, "schedule")} />}
      {kind === "workers" && architecture.workers && <ServerWorkerSettings {...shared} value={architecture.workers} onUpdate={updateSetting(props, "workers")} />}
    </div>
  </ConfigurationDetail>;
}
