import { Button, Checkbox, Switch } from "@radix-ui/themes";
import { useState, type ReactElement } from "react";

import { Entity } from "@explorer/shared/ui/components/entity.js";

import { RuntimeError } from "@explorer/features/seed-design/ui/components/repository/server-runtime-dialog.js";
import type { ServerRuntimeProps } from "@explorer/features/seed-design/ui/components/repository/server-runtime-options.types.js";
import styles from "@explorer/features/seed-design/ui/components/repository/server-runtime.module.css";
import { TestingListField } from "@explorer/features/seed-design/ui/components/repository/testing-list-field.js";

const fields = [
  { path: "req.headers.authorization", name: "Authorization header", reason: "May contain an access token." },
  { path: "req.headers.cookie", name: "Cookies", reason: "May contain a session ID." },
];

function customFields(paths: readonly string[]): string[] {
  return paths.filter((path) => !fields.some((field) => field.path === path));
}

export function RequestLogging({ application, onEdit }: ServerRuntimeProps): ReactElement | null {
  const architecture = application.server?.architecture;
  const logging = architecture?.logging;
  const [error, setError] = useState<string | null>(null);
  if (!architecture?.fastify) return null;
  const enabled = Boolean(logging?.requests);
  const paths = logging?.redact ?? [];
  const save = (requests: boolean, redact: readonly string[]): string | null => {
    const problem = onEdit((config) => {
      const app = config.applications[application.id];
      if (app?.architecture?.profile !== "module-layered" || !app.architecture.fastify) return config;
      return { ...config, applications: { ...config.applications, [application.id]: { ...app, architecture: {
        ...app.architecture, logging: { ...app.architecture.logging, requests, redact: [...redact] },
      } } } };
    });
    setError(problem);
    return problem;
  };
  return <section className={styles.section} aria-label="Request logging policy">
    <div className={styles.sectionHeading}><Entity kind="logging" size={26} /><h3>Request logging</h3>
      <Switch size="1" checked={enabled} aria-label="Log HTTP requests"
        onCheckedChange={(checked) => save(checked, logging ? paths : fields.map(({ path }) => path))} />
    </div>
    <p className={styles.hint}>Record incoming requests to trace failed API calls. {enabled
      ? "Choose which fields to hide in the logs." : logging ? "Your field choices are kept while logging is off." : "On first use, authorization headers and cookies are hidden."}</p>
    {enabled && <>
      {fields.map(({ name, path, reason }) => <label className={styles.checkField} key={path}>
        <Checkbox aria-label={`Hide ${name}`} checked={paths.includes(path)}
          onCheckedChange={(checked) => save(true, checked ? [...paths, path] : paths.filter((item) => item !== path))} />
        <span>{name}<small>{reason}</small></span>
      </label>)}
      <CustomFields key={JSON.stringify(customFields(paths))} paths={paths} save={(next) => save(true, next)} />
    </>}
    <RuntimeError message={error} />
  </section>;
}

function CustomFields({ paths, save }: { paths: readonly string[]; save: (next: string[]) => string | null }): ReactElement {
  const initial = customFields(paths);
  const [draft, setDraft] = useState(initial);
  const custom = draft.map((value) => value.trim());
  const next = [...paths.filter((path) => !initial.includes(path)), ...custom];
  const duplicate = new Set(next).size !== next.length;
  return <details className={styles.advanced}>
    <summary>Other fields to hide{initial.length > 0 && ` (${initial.length})`}</summary>
    <p className={styles.hint}>Use the field’s path in a log entry, such as <code>req.body.password</code>. Enter names only.</p>
    <TestingListField label="Field path" value={draft} onChange={setDraft} placeholder="req.body.password" />
    {duplicate && <RuntimeError message="Each field needs a unique path." />}
    {JSON.stringify(draft) !== JSON.stringify(initial) && <div className={styles.dialogActions}>
      <Button size="1" variant="soft" color="gray" onClick={() => setDraft(initial)}>Reset</Button>
      <Button size="1" disabled={duplicate || custom.includes("")} onClick={() => save(next)}>Save fields</Button>
    </div>}
  </details>;
}
