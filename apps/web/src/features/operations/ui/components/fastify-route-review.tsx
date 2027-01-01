import { keyedEntries } from "@web/shared/ui/keyed-entries.js";

import styles from "@web/features/operations/ui/components/operations-page.module.css";
import { ownerSummary, responseSummary } from "@web/features/operations/ui/model/fastify-route-review.model.js";

import type { BrowserFastifyRouteInspection } from "@monoatlas/cli/operations";
import type { ReactElement } from "react";

function ContractSummary({ title, contract }: { title: string; contract: BrowserFastifyRouteInspection["routes"][number]["proposal"] }): ReactElement {
  return <div>
    <strong>{title}</strong>
    {contract ? <>
      <p className={styles.fieldHelp}>{contract.kind} · {contract.file} · body schema: {contract.body ? "yes" : "no"} · query schema: {contract.query ? "yes" : "no"}</p>
      <p className={styles.fieldHelp}>Success responses: {responseSummary(contract.success)}</p>
      <p className={styles.fieldHelp}>Error responses: {responseSummary(contract.errors)}</p>
    </> : <p className={styles.fieldHelp}>No declaration exists yet.</p>}
  </div>;
}

export function FastifyRouteReview({ data, selected, onToggle, planPath, onPlanPathChange, onCreatePlan, disabled }: {
  data: BrowserFastifyRouteInspection;
  selected: string[];
  onToggle: (key: string) => void;
  planPath: string;
  onPlanPathChange: (path: string) => void;
  onCreatePlan: () => void;
  disabled: boolean;
}): ReactElement {
  const adoptable = data.routes.filter((route) => route.source !== "openapi"
    && ["new", "changed"].includes(route.status) && Boolean(route.proposal));
  return <section className={styles.templatePanel} aria-labelledby="fastify-route-review-title">
    <h2 id="fastify-route-review-title" className={styles.sectionTitle}>Fastify route contract</h2>
    <p className={styles.fieldHelp}>Application {data.applicationId} · inventory {data.fingerprint}</p>
    {keyedEntries(data.errors).map(({ item: error, key }) => <p role="alert" key={key}>{error.message ?? "Route analysis failed."}</p>)}
    {adoptable.length === 0
      ? <p className={styles.fieldHelp}>No complete new or changed route proposals are available.</p>
      : <fieldset className={styles.fields}>
        <legend className={styles.fieldLabel}>Select route changes to include in a review plan</legend>
        {adoptable.map((route) => {
          const key = `${route.method} ${route.url}`;
          const locations = (route.observed ?? []).map(({ file, line, reachable }) =>
            `${file ?? "source unknown"}${line ? `:${line}` : ""}${reachable === false ? " · unreachable" : ""}`).join(", ");
          return <label className={styles.toggleField} key={key}>
            <input type="checkbox" aria-label={route.weakens ? `Select ${key}, accepting weaker requirements` : `Select ${key}`} checked={selected.includes(key)} disabled={disabled}
              onChange={() => onToggle(key)} />
            <div>
              <strong>{key}</strong>
              <p className={styles.fieldHelp}>{route.status} · {route.source ?? "manual ownership"}{locations ? ` · ${locations}` : ""}</p>
              {keyedEntries(route.observed ?? []).map(({ item: observation, key }) => <p className={styles.fieldHelp} key={key}>
                Owner: {ownerSummary(observation.owner)} · observed schemas body {observation.schema.body}, params {observation.schema.params}, query {observation.schema.query}
              </p>)}
              {route.weakens && <p role="note"><strong>This proposal weakens an existing requirement.</strong> Selecting it explicitly accepts that change.</p>}
              <div aria-label={`${key} contract difference`}>
                <ContractSummary title="Before" contract={route.declaration} />
                <ContractSummary title="After" contract={route.proposal} />
              </div>
              {keyedEntries(route.issues).map(({ item: issue, key }) => <p className={styles.fieldHelp} key={key}><strong>Review issue:</strong> {issue}</p>)}
            </div>
          </label>;
        })}
      </fieldset>}
    {data.routes.filter((route) => !adoptable.includes(route)).length > 0 && <details>
      <summary>Other routes ({data.routes.length - adoptable.length})</summary>
      <ul>{data.routes.filter((route) => !adoptable.includes(route)).map((route) => <li key={`${route.method} ${route.url}`}>
        <code>{route.method} {route.url}</code> · {route.status} · {route.source ?? "unclassified"}
        {keyedEntries(route.issues).map(({ item: issue, key }) => <p className={styles.fieldHelp} key={key}>{issue}</p>)}
      </li>)}</ul>
    </details>}
    {keyedEntries(data.unknown).map(({ item, key }) => <p className={styles.fieldHelp} key={key}>{item.path ? `${item.path}${item.line ? `:${item.line}` : ""} · ` : ""}{item.reason}</p>)}
    <label className={styles.field}>
      <span className={styles.fieldLabel}>Plan file</span>
      <input className={styles.textInput} aria-label="Plan file" value={planPath} disabled={disabled}
        onChange={(event) => onPlanPathChange(event.target.value)} />
    </label>
    <button type="button" className={styles.runButton} disabled={disabled || selected.length === 0 || !planPath.trim()} onClick={onCreatePlan}>
      Create review plan for {selected.length} {selected.length === 1 ? "route" : "routes"}
    </button>
  </section>;
}
