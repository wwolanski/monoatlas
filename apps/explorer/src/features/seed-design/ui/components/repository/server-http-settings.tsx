import { getHttpRuntimeOptionsDefinition, previewHttpRuntimeOptions, previewRepositoryHttpRuntimeOptions } from "@monoatlas/analyzer/architecture";
import { Button, Checkbox, Switch } from "@radix-ui/themes";
import { FileJson, Gauge, Globe, KeyRound, Network, Radio, ShieldCheck, SlidersHorizontal, Upload } from "lucide-react";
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

const guidance = {
  rateLimit: [Gauge, "Cap requests in a time window. For example, 60,000 ms is one minute."],
  cors: [Globe, "Let a browser call this API directly from another origin, such as a local React app."],
  helmet: [ShieldCheck, "Add response headers that tell browsers how to handle your content."],
  multipart: [Upload, "Accept forms with file uploads. Set limits for each request."],
  jwt: [KeyRound, "Verify signed access tokens. Enter the variable name that holds the key. Keep the key itself out of this project."],
  openapiExport: [FileJson, "Write a JSON description of your routes for API tools and documentation."],
  openapiPublication: [Radio, "Expose that document at a URL. Enable OpenAPI export first."],
} as const;

const limits = {
  fileSize: "Bytes per file", files: "Files", fields: "Text fields", parts: "Total parts", fieldSize: "Bytes per field", fieldNameSize: "Bytes per name",
};

function RuntimeOption({ id, enabled, summary, children, onToggle }: {
  id: HttpRuntimeOptionId;
  enabled: boolean;
  summary: string;
  children?: ReactNode;
  onToggle: (enabled: boolean) => void;
}): ReactElement {
  const definition = optionsDefinition.options[id];
  const [Icon, why] = guidance[id];
  return <section className={styles.option} aria-label={definition.label} data-option-id={canonicalOptionIds[id]} data-enabled={enabled}>
    <div className={styles.optionHeading}>
      <h4><Icon size={16} aria-hidden="true" />{definition.label}</h4>
      <Switch size="1" type="button" checked={enabled} aria-label={`Enable ${definition.label}`} onCheckedChange={onToggle} />
    </div>
    <p className={styles.hint}>{why}</p>
    {enabled && <div className={styles.optionBody}>{children}<p className={styles.optionSummary}>{summary}</p>
      <details className={styles.advanced}><summary>Rules and dependencies</summary>
      <p className={styles.optionRules}>Generator {definition.support.generation} · Plan {definition.support.planning} · Evidence {definition.support.evidence}</p>
      <p className={styles.optionRules}>{definition.package && <>Dependency <code>{definition.package}</code></>}
        {definition.requires?.length ? <>Requires {definition.requires.map((required) => <code key={required}>{optionsDefinition.options[required].label}</code>)}</> : null}
        {definition.ruleIds.length ? <>Requirements {definition.ruleIds.map((ruleId) => <RuleBadge key={ruleId} code={ruleId} />)}</> : null}
      </p></details>
    </div>}
  </section>;
}

function HttpOptions({ value, onUpdate, applicationId, config }: Pick<RuntimeSettings<Http>, "value" | "onUpdate" | "config"> & { applicationId: string }): ReactElement {
  const [draft, setDraft] = useState<FastifyRuntimeOptions>(value.options);
  const [message, setMessage] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const preview = config
    ? previewRepositoryHttpRuntimeOptions(config, applicationId, draft)
    : { ...previewHttpRuntimeOptions(value.options, draft), target: null, ruleApplications: null };
  const { target, ruleApplications: ruleChanges } = preview;
  const update = (patch: Partial<FastifyRuntimeOptions>): void => {
    setDraft((current) => ({ ...current, ...patch }));
    setMessage(null);
    setSaved(false);
  };
  const save = (): void => {
    if (preview.issues.length) {
      setMessage(preview.issues.map(({ field, message: issue }) => `${field}: ${issue}`).join(" "));
      return;
    }
    const error = onUpdate((current) => ({ ...current, options: draft }));
    setMessage(error);
    setSaved(!error);
  };
  const rateLimit = draft.rateLimit;
  const cors = draft.cors;
  const multipart = draft.multipart;
  const jwt = draft.jwt;
  return <section className={styles.section} aria-label="HTTP options" data-owner={`application:${applicationId}`}>
    <div className={styles.sectionHeading}><h3>HTTP options</h3></div>
    <p className={styles.hint}>Choose how the API handles requests. Review the suggested values, then save your changes together.</p>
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
        <p className={styles.hint}>Use a fixed browser address for one client, or read it from the server environment at startup.</p>
        <label className={styles.checkField}><Checkbox checked={cors.credentials} onCheckedChange={(checked) => update({ cors: { ...cors, credentials: checked === true } })} />Allow credentials such as cookies</label>
        <label className={styles.checkField}><Checkbox checked={cors.rejectInvalidOrigin} onCheckedChange={(checked) => update({ cors: { ...cors, rejectInvalidOrigin: checked === true } })} />Reject other origins</label>
      </>}
    </RuntimeOption>
    <RuntimeOption id="helmet" enabled={draft.helmet} summary={draft.helmet ? "The supported security header set will be registered." : "Disabled"}
      onToggle={(helmet) => update({ helmet })} />
    <RuntimeOption id="multipart" enabled={multipart !== null} summary={multipart ? `${multipart.files} files · ${multipart.fileSize} byte file limit` : "Disabled"}
      onToggle={(enabled) => update({ multipart: enabled ? optionsDefinition.options.multipart.suggested : null })}>
      {multipart && <div className={styles.optionGrid}>
        {(["fileSize", "files", "fields", "parts", "fieldSize", "fieldNameSize"] as const).map((field) => <label className={styles.field} key={field}>{limits[field]}<input type="number" min="1" step="1" value={multipart[field]}
          onChange={(event) => update({ multipart: { ...multipart, [field]: Number(event.target.value) } })} /></label>)}
        <label className={styles.checkField}><Checkbox checked={multipart.throwFileSizeLimit} onCheckedChange={(checked) => update({ multipart: { ...multipart, throwFileSizeLimit: checked === true } })} />Reject files over the size limit</label>
      </div>}
    </RuntimeOption>
    <RuntimeOption id="jwt" enabled={jwt !== null} summary={jwt ? `Signing key from ${jwt.secretEnv}` : "Disabled"}
      onToggle={(enabled) => update({ jwt: enabled ? optionsDefinition.options.jwt.suggested : null })}>
      {jwt && <label className={styles.field}>Variable name<input value={jwt.secretEnv} onChange={(event) => update({ jwt: { secretEnv: event.target.value } })} /></label>}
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
    {saved && <p role="status" className={styles.success}>HTTP options saved.</p>}
    {preview.changes.length > 0 && <div className={styles.preview} role="region" aria-label="HTTP option effects">
      <strong>What will change</strong>
      {preview.changes.map(({ id, before, after, definition }) => <p key={id}>{!after ? "Disable" : before ? "Update" : "Enable"} {definition.label}</p>)}
      <details className={styles.advanced}><summary>Files and rule changes</summary>
        {target !== null && <p>Factory <code>{target.entry}</code>{target.manifest && <> · Manifest <code>{target.manifest}</code></>}</p>}
        {ruleChanges && <>
          <p>Rule applications · {ruleChanges.enable.length} added · {ruleChanges.disable.length} removed · {ruleChanges.change.length} changed</p>
          {[...ruleChanges.enable, ...ruleChanges.disable, ...ruleChanges.change].map((application) => <details key={application.id}><summary><RuleBadge code={application.ruleId} /></summary><code>{application.id}</code></details>)}
        </>}
      </details>
    </div>}
    {(preview.changes.length > 0 || preview.issues.length > 0) && <div className={styles.saveOptions}>
      <RuntimeError message={message ?? (preview.issues.length ? preview.issues.map(({ message: issue }) => issue).join(" ") : null)} />
      <div className={styles.dialogActions}>
        <Button size="2" variant="soft" color="gray" onClick={() => { setDraft(value.options); setMessage(null); setSaved(false); }}>Reset</Button>
        <Button size="2" disabled={preview.issues.length > 0} onClick={save}>Save HTTP options</Button>
      </div>
    </div>}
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
    <p className={styles.hint}>{registration === "autoload" ? "Find route files by matching the patterns below." : "Import each module’s route file directly from the factory."}</p>
    {registration === "autoload" && <div className={styles.fieldHelp}>
      <label className={styles.field}>Autoload entries<textarea name="entries" value={entries} rows={3} required onChange={(event) => setEntries(event.target.value)} /></label>
      <HelpButton label="Help with autoload entries" heading="Autoload entries">Enter one file or glob per line, relative to this server’s workspace.</HelpButton>
    </div>}
  </>;
}

export function ServerHttpSettings({ application, architecture, config, value, onUpdate, logging }: RuntimeSettings<Http> & { logging?: ReactNode }): ReactElement {
  const [error, setError] = useState<string | null>(null);
  const { directories } = architecture;
  return <>
    <section className={styles.section} aria-label="Modules exposing routes">
      <div className={styles.sectionHeading}><Network size={17} /><h3>Modules exposing routes</h3>
        <HelpButton label="Help with HTTP modules" heading="Module route registration">Select the modules that expose routes through their register-http.ts entry.</HelpButton>
      </div>
      <p className={styles.hint}>Choose which modules can answer HTTP requests. Each selected module gets a file to register its routes.</p>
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
          <span><strong>{id}</strong>{checked && <PathCode path={workspaceFile(application.root, value.modules[id] ?? file)} />}</span>
        </label></li>;
      })}</ul> : <p className={styles.empty}>Add a module in Project to register its routes.</p>}
      <RuntimeError message={error} />
    </section>
    {logging}
    <HttpOptions applicationId={application.id} config={config} value={value} onUpdate={onUpdate} />
    <section className={styles.section} aria-label="Fastify setup">
      <div className={styles.sectionHeading}><SlidersHorizontal size={17} /><h3>Fastify setup</h3></div>
      <p className={styles.hint}>The factory creates the HTTP server and connects its routes. Change this when adapting an existing server.</p>
      <PathCode className={styles.workspace} path={workspaceFile(application.root, value.entry.file)} />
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
  </>;
}
