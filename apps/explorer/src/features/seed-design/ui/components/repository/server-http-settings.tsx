import { getHttpRuntimeOptionsDefinition, previewHttpRuntimeOptions, previewRepositoryHttpRuntimeOptions } from "@monoatlas/analyzer/architecture";
import { Checkbox, Switch } from "@radix-ui/themes";
import { useState } from "react";

import { PathCode } from "@explorer/shared/ui/components/fields.js";
import { HelpButton } from "@explorer/shared/ui/components/help-button.js";
import { RuleBadge } from "@explorer/shared/ui/components/rule-badge.js";

import { RuntimeError, RuntimeFormDialog } from "@explorer/features/seed-design/ui/components/repository/server-runtime-dialog.js";
import { exportPattern, fieldText, workspaceFile } from "@explorer/features/seed-design/ui/components/repository/server-runtime-fields.js";
import type { RuntimeSettings } from "@explorer/features/seed-design/ui/components/repository/server-runtime-options.types.js";
import styles from "@explorer/features/seed-design/ui/components/repository/server-runtime.module.css";

import type { FastifyArchitectureConfig, FastifyRuntimeOptions, HttpRuntimeOptionId } from "@monoatlas/analyzer/architecture";
import type { ReactElement, ReactNode } from "react";

type Http = FastifyArchitectureConfig;

const optionsDefinition = getHttpRuntimeOptionsDefinition();
const canonicalOptionIds: Record<string, string> = {
  rateLimit: "rate-limit",
  "rate-limit": "rate-limit",
  cors: "cors",
  helmet: "helmet",
  multipart: "multipart",
  jwt: "jwt",
  openapiExport: "openapi-export",
  "openapi-export": "openapi-export",
  openapiPublication: "openapi-publication",
  "openapi-publication": "openapi-publication",
};

function RuntimeOption({ id, enabled, summary, children, onToggle }: {
  id: HttpRuntimeOptionId;
  enabled: boolean;
  summary: string;
  children?: ReactNode;
  onToggle: (enabled: boolean) => void;
}): ReactElement {
  const definition = optionsDefinition.options[id];
  return <section className={styles.option} aria-label={definition.label} data-option-id={canonicalOptionIds[id]} data-muted={!enabled || undefined}>
    <div className={styles.optionHeading}>
      <div><h4>{definition.label}</h4><p>{definition.description}</p></div>
      <Switch type="button" checked={enabled} aria-label={`Enable ${definition.label}`} onCheckedChange={onToggle} />
    </div>
    {enabled && <div className={styles.optionBody}>{children}<p className={styles.optionSummary}>{summary}</p>
      <p className={styles.optionRules}>Generator {definition.support.generation} · Plan {definition.support.planning} · Evidence {definition.support.evidence}</p>
      <p className={styles.optionRules}>{definition.package && <>Dependency <code>{definition.package}</code></>}
        {definition.requires?.length ? <>Requires {definition.requires.map((required) => <code key={required}>{optionsDefinition.options[required].label}</code>)}</> : null}
        {definition.ruleIds.length ? <>Requirements {definition.ruleIds.map((ruleId) => <RuleBadge key={ruleId} code={ruleId} />)}</> : null}
      </p>
    </div>}
  </section>;
}

function HttpOptions({ value, onUpdate, applicationId, config }: Pick<RuntimeSettings<Http>, "value" | "onUpdate" | "config"> & { applicationId: string }): ReactElement {
  const [draft, setDraft] = useState<FastifyRuntimeOptions>(value.options);
  const [message, setMessage] = useState<string | null>(null);
  const preview = config
    ? previewRepositoryHttpRuntimeOptions(config, applicationId, draft)
    : { ...previewHttpRuntimeOptions(value.options, draft), target: null, ruleApplications: null };
  const { target, ruleApplications: ruleChanges } = preview;
  const update = (patch: Partial<FastifyRuntimeOptions>): void => {
    setDraft((current) => ({ ...current, ...patch }));
    setMessage(null);
  };
  const save = (): void => {
    if (preview.issues.length) {
      setMessage(preview.issues.map(({ field, message: issue }) => `${field}: ${issue}`).join(" "));
      return;
    }
    const error = onUpdate((current) => ({ ...current, options: draft }));
    setMessage(error ?? "HTTP options saved.");
  };
  const rateLimit = draft.rateLimit;
  const cors = draft.cors;
  const multipart = draft.multipart;
  const jwt = draft.jwt;
  return <section className={styles.section} aria-label="HTTP options" data-owner={`application:${applicationId}`}>
    <div className={styles.sectionHeading}><h3>HTTP options</h3></div>
    <p className={styles.fieldHelp}>Application {applicationId}. Configure HTTP behavior for this server. Suggested values come from the HTTP contract.</p>
    <RuntimeOption id="rateLimit" enabled={rateLimit !== null} summary={rateLimit ? `${rateLimit.max} requests per ${rateLimit.timeWindowMs} ms` : "Disabled"}
      onToggle={(enabled) => update({ rateLimit: enabled ? optionsDefinition.options.rateLimit.suggested : null })}>
      {rateLimit && <div className={styles.fieldPair}>
        <label className={styles.field}>Maximum requests<input type="number" min="1" step="1" value={rateLimit.max} onChange={(event) => update({ rateLimit: { ...rateLimit, max: Number(event.target.value) } })} /></label>
        <label className={styles.field}>Window in milliseconds<input type="number" min="1" step="1" value={rateLimit.timeWindowMs} onChange={(event) => update({ rateLimit: { ...rateLimit, timeWindowMs: Number(event.target.value) } })} /></label>
      </div>}
    </RuntimeOption>
    <RuntimeOption id="cors" enabled={cors !== null} summary={cors ? `Origin ${"value" in cors.origin ? cors.origin.value : `from ${cors.origin.env}`}${cors.credentials ? " · credentials" : ""}` : "Disabled"}
      onToggle={(enabled) => update({ cors: enabled ? optionsDefinition.options.cors.suggested : null })}>
      {cors && <>
        <label className={styles.field}>Origin source<select value={"value" in cors.origin ? "value" : "env"} onChange={(event) => update({ cors: { ...cors, origin: event.target.value === "env" ? { env: "CORS_ORIGIN" } : { value: "http://localhost:5173" } } })}>
          <option value="value">Explicit origin</option><option value="env">Environment variable</option></select></label>
        <label className={styles.field}>{"value" in cors.origin ? "Allowed origin" : "Environment variable name"}<input value={"value" in cors.origin ? cors.origin.value : cors.origin.env}
          onChange={(event) => update({ cors: { ...cors, origin: "value" in cors.origin ? { value: event.target.value } : { env: event.target.value } } })} /></label>
        <label className={styles.checkField}><Checkbox checked={cors.credentials} onCheckedChange={(checked) => update({ cors: { ...cors, credentials: checked === true } })} />Allow credentials</label>
        <label className={styles.checkField}><Checkbox checked={cors.rejectInvalidOrigin} onCheckedChange={(checked) => update({ cors: { ...cors, rejectInvalidOrigin: checked === true } })} />Reject other origins</label>
      </>}
    </RuntimeOption>
    <RuntimeOption id="helmet" enabled={draft.helmet} summary={draft.helmet ? "The supported security header set will be registered." : "Disabled"}
      onToggle={(helmet) => update({ helmet })} />
    <RuntimeOption id="multipart" enabled={multipart !== null} summary={multipart ? `${multipart.files} files · ${multipart.fileSize} byte file limit` : "Disabled"}
      onToggle={(enabled) => update({ multipart: enabled ? optionsDefinition.options.multipart.suggested : null })}>
      {multipart && <div className={styles.optionGrid}>
        {(["fileSize", "files", "fields", "parts", "fieldSize", "fieldNameSize"] as const).map((field) => <label className={styles.field} key={field}>{field}<input type="number" min="1" step="1" value={multipart[field]}
          onChange={(event) => update({ multipart: { ...multipart, [field]: Number(event.target.value) } })} /></label>)}
        <label className={styles.checkField}><Checkbox checked={multipart.throwFileSizeLimit} onCheckedChange={(checked) => update({ multipart: { ...multipart, throwFileSizeLimit: checked === true } })} />Reject files over the size limit</label>
      </div>}
    </RuntimeOption>
    <RuntimeOption id="jwt" enabled={jwt !== null} summary={jwt ? `Signing key from ${jwt.secretEnv}` : "Disabled"}
      onToggle={(enabled) => update({ jwt: enabled ? optionsDefinition.options.jwt.suggested : null })}>
      {jwt && <label className={styles.field}>Secret environment variable<input value={jwt.secretEnv} onChange={(event) => update({ jwt: { secretEnv: event.target.value } })} /></label>}
    </RuntimeOption>
    <RuntimeOption id="openapiExport" enabled={draft.openapiExport !== null} summary={draft.openapiExport ? `Artifact ${draft.openapiExport.artifact}` : "Disabled"}
      onToggle={(enabled) => update({ openapiExport: enabled ? optionsDefinition.options.openapiExport.suggested : null })}>
      {draft.openapiExport && <label className={styles.field}>Export artifact<input value={draft.openapiExport.artifact}
        onChange={(event) => update({ openapiExport: { ...draft.openapiExport, artifact: event.target.value } })} /></label>}
    </RuntimeOption>
    <RuntimeOption id="openapiPublication" enabled={draft.openapiPublication !== null} summary={draft.openapiPublication ? `Published at ${draft.openapiPublication.route}` : "Disabled"}
      onToggle={(enabled) => update({ openapiPublication: enabled ? optionsDefinition.options.openapiPublication.suggested : null })}>
      {draft.openapiPublication && <label className={styles.field}>OpenAPI route<input value={draft.openapiPublication.route} onChange={(event) => update({ openapiPublication: { route: event.target.value } })} /></label>}
    </RuntimeOption>
    <RuntimeError message={message ?? (preview.issues.length ? preview.issues.map(({ field, message: issue }) => `${field}: ${issue}`).join(" ") : null)} />
    {preview.changes.length > 0 && <div className={styles.preview} role="region" aria-label="HTTP option effects">
      <strong>Change preview</strong>
      {preview.changes.map(({ id, before, after, definition, source }) => <p key={id}><code>{canonicalOptionIds[id]}</code> {definition.label}: {JSON.stringify(before)} → {JSON.stringify(after)} · Source {source === "application-declaration" ? "application declaration" : "explicitly disabled"}</p>)}
      {target !== null && <p>Owner application:{applicationId} · Factory {target.entry}{target.manifest ? ` · Manifest ${target.manifest}` : ""}</p>}
      {ruleChanges && <>
        <p>Rule applications {ruleChanges.enable.length} added · {ruleChanges.disable.length} removed · {ruleChanges.change.length} changed</p>
        {[...ruleChanges.enable, ...ruleChanges.disable, ...ruleChanges.change].map((application) => <div key={application.id}><RuleBadge code={application.ruleId} /><details><summary>Application ID</summary><code>{application.id}</code></details></div>)}
      </>}
    </div>}
    <button className={styles.saveOptions} type="button" onClick={save}>Save HTTP options</button>
  </section>;
}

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

export function ServerHttpSettings({ application, architecture, config, value, onUpdate }: RuntimeSettings<Http>): ReactElement {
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
    <HttpOptions applicationId={application.id} config={config} value={value} onUpdate={onUpdate} />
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
