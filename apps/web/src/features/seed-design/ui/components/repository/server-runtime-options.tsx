import { AlertDialog, Button, IconButton, Switch, Tooltip } from "@radix-ui/themes";
import { createServerHttp, createServerSchedule, createServerWorkers } from "@repoatlas/analyzer/architecture";
import { CalendarClock, ChevronRight, Globe, ListTodo, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

import { PanelHeading, PathCode } from "@web/shared/ui/components/fields.js";
import { HelpButton } from "@web/shared/ui/components/help-button.js";

import layout from "@web/features/seed-design/ui/components/configuration/configuration-layout.module.css";
import { ServerHttpSettings } from "@web/features/seed-design/ui/components/repository/server-http-settings.js";
import { RuntimeError } from "@web/features/seed-design/ui/components/repository/server-runtime-dialog.js";
import { workspaceFile } from "@web/features/seed-design/ui/components/repository/server-runtime-fields.js";
import type { RuntimeKind, RuntimeTarget, RuntimeUpdate, ServerRuntimeProps } from "@web/features/seed-design/ui/components/repository/server-runtime-options.types.js";
import styles from "@web/features/seed-design/ui/components/repository/server-runtime.module.css";
import { ServerScheduleSettings } from "@web/features/seed-design/ui/components/repository/server-schedule-settings.js";
import { ServerWorkerSettings } from "@web/features/seed-design/ui/components/repository/server-worker-settings.js";

import type { ServerArchitectureConfig } from "@repoatlas/analyzer/architecture";
import type { ReactElement } from "react";

const mechanisms = {
  fastify: { label: "HTTP", icon: Globe, help: "Fastify serves HTTP requests. Each module that exposes routes registers them through its own register-http.ts file.",
    removal: "The HTTP factory, module registrations and local route declarations will be removed from this design." },
  schedule: { label: "Schedule", icon: CalendarClock, help: "Run a module function on a repeating interval or at a specific time each day.",
    removal: "All scheduled jobs and their startup settings will be removed from this design." },
  workers: { label: "Workers", icon: ListTodo, help: "Workers take messages from queues and pass them to module functions.",
    removal: "All queues, consumers, adapter settings and worker startup settings will be removed from this design." },
} satisfies Record<RuntimeKind, { label: string; icon: typeof Globe; help: string; removal: string }>;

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
    return `Fastify · ${count} ${count === 1 ? "module" : "modules"}`;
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
  target: RuntimeTarget | null; onOpen: (target: RuntimeTarget) => void; onClose: () => void;
}): ReactElement | null {
  const architecture = props.application.server?.architecture;
  const [disabling, setDisabling] = useState<RuntimeKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const switchRef = useRef<HTMLButtonElement>(null);
  if (!architecture) return null;
  return <div className={styles.overview}>
    {kinds.map((kind) => {
      const { label, icon: Icon, help } = mechanisms[kind];
      const enabled = Boolean(architecture[kind]);
      return <section className={styles.card} key={kind} aria-label={label} data-open={target?.kind === kind}>
        <div className={styles.cardHeader}>
          <span className={styles.mechanismIcon} data-kind={kind}><Icon size={16} aria-hidden="true" /></span>
          <h4>{label}</h4>
          <HelpButton label={`About ${label}`} heading={label}>{help}</HelpButton>
          <Switch className={styles.toggle} size="1" type="button" checked={enabled} aria-label={kind === "fastify" ? "HTTP (Fastify)" : label} onClick={(event) => { switchRef.current = event.currentTarget; }} onCheckedChange={(checked) => {
            setError(null);
            if (checked) setError(editArchitecture(props, (current) => enableMechanism(current, kind)));
            else {
              const disabledChoice = kind === "fastify"
                ? props.options?.decisions.find(({ id }) => id === "http")?.options.find(({ value }) => !value)
                : undefined;
              const reasons = disabledChoice?.available === false ? disabledChoice.reasons.map(({ message }) => message) : [];
              if (reasons.length) setError(reasons.join(" "));
              else setDisabling(kind);
            }
          }} />
        </div>
        <div className={styles.cardFooter}>
          <span>{runtimeSummary(kind, architecture)}</span>
          {enabled && <Button type="button" size="1" variant="ghost" aria-label={`Configure ${label}`} aria-expanded={target?.kind === kind}
            onClick={(event) => onOpen({ kind, trigger: event.currentTarget })}>Configure <ChevronRight size={14} /></Button>}
        </div>
      </section>;
    })}
    {disabling === null && <RuntimeError message={error} />}
    <AlertDialog.Root open={disabling !== null} onOpenChange={(open) => {
      if (!open) { setDisabling(null); setError(null); }
    }}>
      <AlertDialog.Content maxWidth="420px" onCloseAutoFocus={(event) => {
        event.preventDefault();
        switchRef.current?.focus();
      }}>
        <AlertDialog.Title>Turn off {disabling && mechanisms[disabling].label}?</AlertDialog.Title>
        <AlertDialog.Description size="2" color="gray">{disabling && mechanisms[disabling].removal}</AlertDialog.Description>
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
  </div>;
}

export function ServerRuntimeDetails({ target, onClose, ...props }: ServerRuntimeProps & {
  target: RuntimeTarget; onClose: () => void;
}): ReactElement | null {
  const architecture = props.application.server?.architecture;
  const panel = useRef<HTMLElement>(null);
  const { kind } = target;
  useLayoutEffect(() => { panel.current?.focus({ preventScroll: true }); }, [kind]);
  if (!architecture?.[kind]) return null;
  const { label } = mechanisms[kind];
  const shared = { application: props.application, architecture, config: props.config, options: props.options };
  return <aside ref={panel} tabIndex={-1} className={`${layout["configuration-detail"]} ${styles.panel}`} aria-label={`${label} settings`} onKeyDown={(event) => {
    if (event.key === "Escape" && !event.defaultPrevented && event.currentTarget.contains(event.target as Node)) {
      event.stopPropagation();
      onClose();
    }
  }}>
    <PanelHeading className={layout["configuration-panel-heading"]} title={`${label} settings`}>
      <Tooltip content={`Close ${label} settings`}><IconButton type="button" size="1" variant="ghost" color="gray"
        data-panel-back="" aria-label={`Close ${label} settings`} onClick={onClose}><X size={15} /></IconButton></Tooltip>
    </PanelHeading>
    <div className={styles.detail}>
      <PathCode className={styles.workspace} path={workspaceFile(props.application.root, architecture[kind].entry.file)} />
      {kind === "fastify" && architecture.fastify && <ServerHttpSettings {...shared} value={architecture.fastify} onUpdate={updateSetting(props, "fastify")} />}
      {kind === "schedule" && architecture.schedule && <ServerScheduleSettings {...shared} value={architecture.schedule} onUpdate={updateSetting(props, "schedule")} />}
      {kind === "workers" && architecture.workers && <ServerWorkerSettings {...shared} value={architecture.workers} onUpdate={updateSetting(props, "workers")} />}
    </div>
  </aside>;
}
