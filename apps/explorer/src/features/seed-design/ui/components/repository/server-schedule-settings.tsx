import { CalendarClock } from "lucide-react";
import { useState } from "react";

import { HelpButton } from "@explorer/shared/ui/components/help-button.js";

import { ServerBackgroundStartup } from "@explorer/features/seed-design/ui/components/repository/server-background-startup.js";
import { RuntimeError, RuntimeFormDialog, RuntimeRemove } from "@explorer/features/seed-design/ui/components/repository/server-runtime-dialog.js";
import { availableName, exportPattern, fieldText, identifierPattern, workspaceFile } from "@explorer/features/seed-design/ui/components/repository/server-runtime-fields.js";
import type { RuntimeSettings, RuntimeUpdate, ServerRuntimeProps } from "@explorer/features/seed-design/ui/components/repository/server-runtime-options.types.js";
import styles from "@explorer/features/seed-design/ui/components/repository/server-runtime.module.css";

import type { ServerScheduleConfig } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

type Job = ServerScheduleConfig["jobs"][number];

function ScheduleFields({ job }: { job?: Job }): ReactElement {
  const schedule = job?.schedule;
  const [daily, setDaily] = useState(Boolean(schedule && "time" in schedule));
  const [seconds, setSeconds] = useState(String(schedule && "everyMs" in schedule ? schedule.everyMs / 1000 : 60));
  const [time, setTime] = useState(schedule && "time" in schedule ? schedule.time : "02:00");
  const [zone, setZone] = useState(schedule && "timeZone" in schedule ? schedule.timeZone : "UTC");
  return <>
    <label className={styles.field}>Runs<select value={daily ? "daily" : "interval"} onChange={(event) => setDaily(event.target.value === "daily")}>
      <option value="interval">At a regular interval</option><option value="daily">Daily at a set time</option>
    </select></label>
    {daily ? <div className={styles.fieldPair}>
      <label className={styles.field}>Time<input type="time" name="time" value={time} onChange={(event) => setTime(event.target.value)} required /></label>
      <label className={styles.field}>Time zone<input name="zone" value={zone} onChange={(event) => setZone(event.target.value)} placeholder="Europe/Warsaw" required /><small>UTC or a city like Europe/Warsaw</small></label>
    </div> : <label className={styles.field}>Repeat every (seconds)<input type="number" name="seconds" value={seconds}
      onChange={(event) => setSeconds(event.target.value)} min="0.001" max="2147483.647" step="0.001" required /></label>}
  </>;
}

function JobDialog({ job, application, onUpdate }: {
  job?: Job; application: ServerRuntimeProps["application"]; onUpdate: RuntimeUpdate<ServerScheduleConfig>;
}): ReactElement {
  const title = job ? "Edit scheduled job" : "Add scheduled job";
  return <RuntimeFormDialog title={title} description="Choose the module and public function to run."
    action={job ? { label: `Edit scheduled job ${job.id}`, iconOnly: true } : { label: title, disabled: application.units.length === 0 }}
    submit={job ? "Save changes" : "Add job"}
    onSave={(fields) => onUpdate((current) => {
      const updated: Job = { id: fieldText(fields, "id"), handler: { module: fieldText(fields, "module"), export: fieldText(fields, "handler") },
        schedule: fields.has("time") ? { time: fieldText(fields, "time"), timeZone: fieldText(fields, "zone") }
          : { everyMs: Math.round(Number(fieldText(fields, "seconds")) * 1000) } };
      return { ...current, jobs: job ? current.jobs.map((item) => item.id === job.id ? updated : item) : [...current.jobs, updated] };
    })}>
    <label className={styles.field}>Job ID<input name="id" defaultValue={job?.id ?? availableName("refresh-inventory", application.server?.architecture.schedule?.jobs.map(({ id }) => id) ?? [])} pattern={identifierPattern} required /><small>A unique name for this job, such as refresh-inventory.</small></label>
    <ScheduleFields job={job} />
    <label className={styles.field}>Handler module<select name="module" defaultValue={job?.handler.module} required>
      {application.units.map(({ id }) => <option key={id} value={id}>{id}</option>)}
    </select></label>
    <label className={styles.field}>Handler export<input name="handler" defaultValue={job?.handler.export ?? "refreshInventory"}
      placeholder="refreshInventory" pattern={exportPattern} required /><small>The function the selected module exports for this task.</small></label>
  </RuntimeFormDialog>;
}

export function ServerScheduleSettings({ application, architecture, value, onUpdate }: RuntimeSettings<ServerScheduleConfig>): ReactElement {
  const [error, setError] = useState<string | null>(null);
  return <>
    <section className={styles.section} aria-label="Scheduled jobs">
      <div className={styles.sectionHeading}><CalendarClock size={17} /><h3>Scheduled jobs</h3>
        <HelpButton label="Help with scheduled jobs" heading="Job handlers">A handler is a function exported by the selected module’s public entry file. Use a time zone such as Europe/Warsaw for daily runs.</HelpButton>
      </div>
      <p className={styles.hint}>Each job calls a module function on a timer. Choose a repeating interval or a daily time and time zone.</p>
      {value.jobs.length ? <ul className={styles.rows}>{value.jobs.map((job) => <li key={job.id} className={styles.item}>
        <div><strong>{job.id}</strong>
          <span>{"everyMs" in job.schedule ? `Every ${job.schedule.everyMs / 1000} s` : `Daily at ${job.schedule.time} · ${job.schedule.timeZone}`}</span>
          <code title={workspaceFile(application.root, `${architecture.directories.units}/${job.handler.module}/${architecture.entries.public}`)}>{job.handler.module} · {job.handler.export}</code>
        </div>
        <div className={styles.itemActions}><JobDialog job={job} application={application} onUpdate={onUpdate} />
          <RuntimeRemove label={`Remove scheduled job ${job.id}`} onRemove={() => setError(onUpdate((current) => ({
            ...current, jobs: current.jobs.filter(({ id }) => id !== job.id),
          })))} />
        </div>
      </li>)}</ul> : <p className={styles.empty}>{application.units.length ? "Try a job that refreshes inventory every minute." : "Add a module in Project before creating a job."}</p>}
      <JobDialog application={application} onUpdate={onUpdate} />
      <RuntimeError message={error} />
    </section>
    <ServerBackgroundStartup root={application.root} bootstrap={value.bootstrap} entry={value.entry}
      onSave={(bootstrap, entryExport) => onUpdate((current) => ({ ...current, bootstrap, entry: { ...current.entry, export: entryExport } }))} />
  </>;
}
