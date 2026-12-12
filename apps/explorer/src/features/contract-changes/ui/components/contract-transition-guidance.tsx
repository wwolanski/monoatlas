import styles from "@explorer/features/contract-changes/ui/components/contract-changes.module.css";

import type { ArchitectureChangeComparison, ArchitectureTransitionLocation } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

type TransitionComparison = Pick<ArchitectureChangeComparison, "scope" | "requirements" | "contractTransition">;

const labels = { "ports-and-adapters": "Ports and adapters", "global-styles": "Global styles" } as const;

function Locations({ title, locations }: { title: string; locations: readonly ArchitectureTransitionLocation[] }): ReactElement {
  return <div className={styles["transition-location-group"]}>
    <h5>{title}</h5>
    {locations.length ? <ul>{locations.map(({ nodeId, path, role, responsibility, presence }) => <li key={`${nodeId}:${path}`}>
      <code>{path}</code><span>{role}{responsibility ? ` · ${responsibility}` : ""} · {presence}</span>
    </li>)}</ul> : <p>No declared location for this side of the transition.</p>}
  </div>;
}

export function ContractTransitionGuidance({ transitions }: { transitions: readonly TransitionComparison[] }): ReactElement | null {
  const items = transitions.flatMap((comparison) => comparison.contractTransition
    ? [{ comparison, transition: comparison.contractTransition }]
    : []);
  if (!items.length) return null;

  return <section className={styles["transition-guidance"]} aria-label="Architecture transition guidance" data-testid="contract-transition-guidance">
    <header className={styles["transition-guidance-heading"]}>
      <div><span>DESIGN PREVIEW</span><h3>Architecture transition guidance</h3></div>
      <p>Repository analysis has not run. This guidance does not report files or imports found in the repository.</p>
    </header>
    <div className={styles["transition-guidance-list"]}>
      {items.map(({ comparison, transition }) => <article className={styles["transition-guidance-item"]} key={`${transition.id}:${comparison.scope.module}:${comparison.scope.path}`}>
        <header><h4>{labels[transition.id]}</h4><span>{comparison.scope.kind} · {comparison.scope.feature ? `${comparison.scope.feature} · ` : ""}{comparison.scope.module}</span></header>
        <p className={styles["transition-guidance-scope"]}>Design scope <code>{comparison.scope.path}</code></p>
        <div className={styles["transition-locations"]}>
          <Locations title="Before" locations={transition.before} />
          <Locations title="After" locations={transition.after} />
        </div>
        {comparison.requirements.length > 0 && <details className={styles["transition-requirements"]}>
          <summary>Required design locations ({comparison.requirements.length})</summary>
          <ul>{comparison.requirements.map((entry) => <li key={`${entry.nodeId}:${entry.path}`}>
            <code>{entry.path}</code><span>{entry.reason.message}</span>
          </li>)}</ul>
        </details>}
        <ol className={styles["transition-tasks"]}>
          {transition.tasks.map((task) => <li key={task.code}>
            <div><strong>{task.code}</strong><span>{task.path && <>Target location <code>{task.path}</code></>}</span></div>
            <p>{task.message}</p>
            {task.locations && task.locations.length > 0 && <ul className={styles["transition-task-locations"]}>
              {task.locations.map((location) => <li key={`${location.phase}:${location.nodeId}:${location.path}`}>
                <span>{location.phase}</span><code>{location.path}</code><span>{location.responsibility ?? location.role}</span>
              </li>)}
            </ul>}
          </li>)}
        </ol>
        <p className={styles["transition-guidance-note"]}>Manual review required · no files were moved or changed by this preview.</p>
      </article>)}
    </div>
  </section>;
}
