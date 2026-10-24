import type { PolicyEffectComparison, ResolvedPolicyEffect } from "@repoatlas/analyzer/architecture";
import type { ReactElement } from "react";

function effectiveConditions(effect: ResolvedPolicyEffect | null): string[] {
  return [...new Set(effect?.locations.filter((location) => (location.permission !== "out-of-scope" || location.presence !== "out-of-scope")).flatMap((location) => [location.reason, ...location.conditions.map((condition) => condition.description)]) ?? [])];
}

export function ConfigurationPolicyChanges({ comparison }: { comparison: PolicyEffectComparison }): ReactElement {
  const changes = comparison.changes.filter((change) => change.status !== "unchanged");
  return <section className="configuration-policy-changes" aria-label="Policy contract changes" aria-live="polite">
    <h4>Contract changes</h4><p>{comparison.description}</p>
    {changes.map((change) => {
      const effect = change.after ?? change.before;
      const parameters = [...new Set([...Object.keys(change.before?.parameters ?? {}), ...Object.keys(change.after?.parameters ?? {})])];
      const checks = [...new Set([...(change.before?.checks ?? []), ...(change.after?.checks ?? [])].map((check) => check.rule))];
      return <div key={change.instanceId} data-effect-change={change.status}>
        <h5>{effect?.label} · {change.owner}</h5><p>{change.description}</p>
        <p>{change.semanticChange ? "Behavior or scope changed." : "Only the value source changed; the contract is unchanged."}</p>
        <ul>{parameters.filter((parameter) => change.before?.parameters[parameter] !== change.after?.parameters[parameter]).map((parameter) => <li key={parameter}>{parameter}: {change.before?.parameters[parameter] ?? "Absent"} → {change.after?.parameters[parameter] ?? "Absent"}</li>)}</ul>
        {change.changed.includes("conditions") && <div className="policy-condition-change"><p>Previous conditions</p><ul>{effectiveConditions(change.before).map((condition) => <li key={condition}>{condition}</li>)}</ul><p>Current conditions</p><ul>{effectiveConditions(change.after).map((condition) => <li key={condition}>{condition}</li>)}</ul></div>}
        {change.changed.includes("scope") && <details><summary>Changed places</summary><p>Before: {change.before?.locations.filter((location) => (location.permission !== "out-of-scope" || location.presence !== "out-of-scope")).map((location) => `${location.path} (permission: ${location.permission}; presence: ${location.presence})`).join(", ") || "None"}</p><p>After: {change.after?.locations.filter((location) => (location.permission !== "out-of-scope" || location.presence !== "out-of-scope")).map((location) => `${location.path} (permission: ${location.permission}; presence: ${location.presence})`).join(", ") || "None"}</p></details>}
        <p>Related checks: {checks.join(", ") || "None declared"}. Their IDs alone do not describe this change.</p>
      </div>;
    })}
  </section>;
}
