import { Checkbox } from "@radix-ui/themes";
import { useState } from "react";

import { PathCode } from "@web/shared/ui/components/fields.js";
import { HelpButton } from "@web/shared/ui/components/help-button.js";

import { RuntimeError, RuntimeFormDialog } from "@web/features/seed-design/ui/components/repository/server-runtime-dialog.js";
import { exportPattern, fieldText, workspaceFile } from "@web/features/seed-design/ui/components/repository/server-runtime-fields.js";
import type { RuntimeSettings } from "@web/features/seed-design/ui/components/repository/server-runtime-options.types.js";
import styles from "@web/features/seed-design/ui/components/repository/server-runtime.module.css";

import type { FastifyArchitectureConfig } from "@repoatlas/analyzer/architecture";
import type { ReactElement } from "react";

type Http = FastifyArchitectureConfig;

function HttpFields({ value, defaultGlob }: { value: Http; defaultGlob: string }): ReactElement {
  const [registration, setRegistration] = useState(value.registration);
  const [entries, setEntries] = useState(value.autoloadEntries.join("\n") || defaultGlob);
  return <>
    <label className={styles.field}>Factory file<input name="file" defaultValue={value.entry.file} required /></label>
    <label className={styles.field}>Factory export<input name="export" defaultValue={value.entry.export} pattern={exportPattern} required /></label>
    <label className={styles.field}>Route registration<select name="registration" value={registration}
      onChange={(event) => setRegistration(event.target.value === "autoload" ? "autoload" : "explicit")}>
      <option value="explicit">Explicit imports</option><option value="autoload">Autoload</option>
    </select></label>
    {registration === "autoload" && <div className={styles.fieldHelp}>
      <label className={styles.field}>Autoload entries<textarea name="entries" value={entries} rows={3} required onChange={(event) => setEntries(event.target.value)} /></label>
      <HelpButton label="Help with autoload entries" heading="Autoload entries">Enter one file or glob per line, relative to this server’s workspace.</HelpButton>
    </div>}
  </>;
}

export function ServerHttpSettings({ application, architecture, value, onUpdate }: RuntimeSettings<Http>): ReactElement {
  const [error, setError] = useState<string | null>(null);
  const { directories } = architecture;
  return <>
    <section className={styles.section} aria-label="Fastify setup">
      <div className={styles.sectionHeading}><h3>Fastify setup</h3></div>
      <dl className={styles.details}>
        <div><dt>Factory export</dt><dd><code>{value.entry.export}</code></dd></div>
        <div><dt>Route registration</dt><dd>{value.registration === "explicit" ? "Explicit imports" : "Autoload"}</dd></div>
      </dl>
      <RuntimeFormDialog title="Edit Fastify setup" description={`Use a file path relative to ${application.root === "." ? "the repository root" : application.root}.`}
        action={{ label: "Edit setup", edit: true }} onSave={(fields) => onUpdate((current) => {
          const registration = fieldText(fields, "registration") === "autoload" ? "autoload" : "explicit";
          return { ...current, registration, entry: { file: fieldText(fields, "file"), export: fieldText(fields, "export") },
            autoloadEntries: registration === "autoload" ? fieldText(fields, "entries").split("\n").map((line) => line.trim()).filter(Boolean) : [] };
        })}>
        <HttpFields value={value} defaultGlob={`${directories.units}/*/register-http.ts`} />
      </RuntimeFormDialog>
    </section>
    <section className={styles.section} aria-label="Modules exposing routes">
      <div className={styles.sectionHeading}><h3>Modules exposing routes</h3>
        <HelpButton label="Help with HTTP modules" heading="Module route registration">Select the modules that expose routes through their register-http.ts entry.</HelpButton>
      </div>
      {application.units.length ? <ul className={styles.rows}>{application.units.map(({ id }) => {
        const file = `${directories.units}/${id}/register-http.ts`;
        const checked = Object.hasOwn(value.modules, id);
        return <li key={id}><label className={styles.module}>
          <Checkbox checked={checked} aria-label={`HTTP module ${id}`} onCheckedChange={(enabled) => setError(onUpdate((current) => {
            const modules = { ...current.modules };
            if (enabled === true) modules[id] = file;
            else delete modules[id];
            return { ...current, modules };
          }))} />
          <span><strong>{id}</strong>{checked && <PathCode path={workspaceFile(application.root, file)} />}</span>
        </label></li>;
      })}</ul> : <p className={styles.empty}>Add a module in Project to register its routes.</p>}
      <RuntimeError message={error} />
    </section>
  </>;
}
