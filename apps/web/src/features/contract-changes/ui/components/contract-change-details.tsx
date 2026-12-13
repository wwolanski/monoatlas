import { getArchitecturePolicyInspection } from "@monoatlas/analyzer/architecture";

import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { policyOriginLabel, policyOriginTitle, readableValue } from "@web/shared/ui/architecture/model/policy-effect-presentation.js";
import { RuleBadge } from "@web/shared/ui/components/rule-badge.js";

import styles from "@web/features/contract-changes/ui/components/contract-changes.module.css";
import { changedLocations, changedParameters } from "@web/features/contract-changes/ui/model/contract-change-presentation.js";
import type { ContractHistoryEntry } from "@web/features/contract-changes/ui/model/contract-history.types.js";

import type { ArchitectureOrigin, PolicyEffectComparisonEntry, PolicyEffectLocation, ResolvedPolicyEffect } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

type ContractEffectChange = Pick<ContractHistoryEntry, "beforeModel" | "afterModel"> & { change: PolicyEffectComparisonEntry };

function Conditions({ location }: { location?: PolicyEffectLocation }): ReactElement {
  return location ? <><p>{location.reason}</p>{location.conditions.length > 0 && <ul>{location.conditions.map((condition) => <li key={condition.id}>{condition.description}</li>)}</ul>}</> : <p>Outside this contract.</p>;
}

function sourceLabel(origin: ArchitectureOrigin): string {
  if (origin.kind === "example") return `${catalog.examples[origin.id]?.label ?? origin.id} · ${origin.source}`;
  const label = origin.kind === "decision" ? catalog.decisions[origin.id]?.label
    : origin.kind === "extension" ? catalog.extensions[origin.id]?.label : catalog.blueprints[origin.id]?.label;
  const value = typeof origin.value === "string" ? readableValue("", origin.value, origin.kind === "decision" ? origin.id : undefined) : String(origin.value ?? "");
  const preset = origin.kind === "decision" && origin.preset ? ` · ${origin.preset.preset}@${origin.preset.version}` : "";
  return `${label ?? origin.id}${value ? `: ${value}` : ""} · ${origin.source ?? origin.kind}${preset}`;
}

function ValueSources({ entry, side }: { entry: ContractEffectChange; side: "before" | "after" }): ReactElement {
  const effect = entry.change[side];
  const model = side === "before" ? entry.beforeModel : entry.afterModel;
  if (!effect) return <p>Contract absent.</p>;
  const declared = [...new Map(effect.origins.map((origin) => [JSON.stringify(origin), {
    label: origin.decision ? sourceLabel(origin.decision) : policyOriginLabel(origin),
    title: policyOriginTitle(origin),
  }])).values()];
  const contextual = new Map<string, string[]>();
  for (const location of effect.locations) {
    if (location.permission === "out-of-scope" && location.presence === "out-of-scope") continue;
    const inspection = getArchitecturePolicyInspection({ ...model, effects: [effect] }, { path: location.path });
    for (const input of inspection.effects[0]?.context.inputs ?? []) {
      if (input.status !== "resolved" || !input.origins.length) continue;
      const key = [...new Set(input.origins.map(sourceLabel))].join("; ");
      const paths = contextual.get(key) ?? [];
      if (!paths.includes(location.path)) paths.push(location.path);
      contextual.set(key, paths);
    }
  }
  return <>
    <ul>{declared.map((source) => <li key={source.label} title={source.title}>{source.label}</li>)}</ul>
    {[...contextual].map(([source, paths]) => <div className={styles["contract-context-source"]} key={source}>
      <p>{source}</p>
      <ul>{paths.map((path) => <li key={path}><code>{path}</code></li>)}</ul>
    </div>)}
    {!declared.length && !contextual.size && <p>No value sources declared.</p>}
  </>;
}

function Permission({ location }: { location?: PolicyEffectLocation }): ReactElement {
  return location ? <><span>Permission: <strong>{location.permission}</strong></span><span>Presence: <strong>{location.presence}</strong></span></> : <span>Contract absent</span>;
}

export function ContractChangeDetails({ entry }: { entry: ContractEffectChange }): ReactElement {
  const { change } = entry;
  const effect = (change.after ?? change.before) as ResolvedPolicyEffect;
  const parameters = changedParameters(change);
  const locations = changedLocations(change);
  const checks = [...new Map([...(change.before?.checks ?? []), ...(change.after?.checks ?? [])].map((check) => [check.rule, check])).values()];
  return <div className={styles["contract-change-details"]}>
    <p className={styles["contract-change-description"]}>{effect.description}</p>
    {!change.semanticChange && <p className={styles["contract-source-note"]}>The contract is unchanged. Only the source of its values changed.</p>}
    {parameters.length > 0 && <dl className={styles["contract-parameter-changes"]}>{parameters.map((parameter) => <div key={parameter.key}><dt title={parameter.title}>{parameter.label}</dt><dd><span>{parameter.before}</span><span aria-hidden="true"> → </span><strong>{parameter.after}</strong></dd></div>)}</dl>}
    <div className={styles["contract-change-disclosures"]}>
      <details><summary>Conditions by location</summary>
        {locations.length > 0 ? locations.map((location) => <section className={styles["contract-location-change"]} key={location.path}><code>{location.path}</code><div className={styles["contract-comparison"]}><div><h5>Before</h5><Conditions location={location.before} /></div><div><h5>After</h5><Conditions location={location.after} /></div></div></section>) : <p>No location conditions changed.</p>}
        {(change.status === "added" || change.status === "removed") && effect.conditions.length > 0 && <ul>{effect.conditions.map((condition) => <li key={condition.id}>{condition.description}</li>)}</ul>}
      </details>
      <details><summary>Locations and permissions</summary>
        <div className={styles["contract-comparison"]}>{(["before", "after"] as const).map((side) => <div key={side}><h5>{side === "before" ? "Before" : "After"}</h5><p>{change[side] ? `${change[side].scope} · ${change[side].owner} · ${change[side].applicability}` : "Contract absent"}</p></div>)}</div>
        {locations.length > 0 ? <table className={styles["contract-location-table"]}><caption className={styles.visuallyHidden}>Changed locations</caption><thead><tr><th>Location</th><th>Before</th><th>After</th></tr></thead><tbody>{locations.map((location) => <tr key={location.path}><th scope="row"><code>{location.path}</code></th><td><Permission location={location.before} /></td><td><Permission location={location.after} /></td></tr>)}</tbody></table> : <p>No location permissions changed.</p>}
      </details>
      <details><summary>Value sources</summary><div className={styles["contract-comparison"]}><div><h5>Before</h5><ValueSources entry={entry} side="before" /></div><div><h5>After</h5><ValueSources entry={entry} side="after" /></div></div></details>
      <details><summary>Related checks</summary><ul className={styles["contract-related-checks"]}>{checks.map((check) => <li key={check.rule}><RuleBadge code={check.rule} /><p>{check.evidence}</p><p className={"muted"}>{check.limitations}</p></li>)}</ul><p className={"muted"}>These checks describe coverage. This history does not represent a check run.</p></details>
    </div>
  </div>;
}
