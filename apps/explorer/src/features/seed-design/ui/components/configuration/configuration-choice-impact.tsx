import styles from "@explorer/features/seed-design/ui/components/configuration/configuration-policy-effects.module.css";
import { decisionChangeLabel, decisionChangeValue } from "@explorer/features/seed-design/ui/model/policy-check-presentation.js";

import type { ArchitectureDecisionPreview } from "@monoatlas/analyzer/architecture";
import type { ReactElement } from "react";

/** Accompanying changes from the most recent configuration edit. */
export function ConfigurationChoiceImpact({ comparison }: { comparison: Pick<ArchitectureDecisionPreview, "configurationChanges" | "consequences"> }): ReactElement | null {
  const related = comparison.configurationChanges.filter((change) => !change.requested);
  const structure = comparison.consequences?.structure ?? [];
  const dependencies = comparison.consequences?.dependencies ?? [];
  const reviews = comparison.consequences?.reviews ?? [];
  if (!related.length && !structure.length && !dependencies.length && !reviews.length) return null;
  const location = (value: unknown): string => value && typeof value === "object" && "path" in value ? String(value.path) : "Absent";
  const reviewDescription = (value: unknown): string => value && typeof value === "object" && "description" in value && typeof value.description === "string" ? value.description : "Review the affected responsibilities.";
  return <details data-testid="configuration-choice-impact" className={`${styles["configuration-policy-disclosure"]} ${styles["configuration-choice-impact"]}`}>
    <summary>Also changed {related.length ? `${related.length} related ${related.length === 1 ? "choice" : "choices"}` : structure.length ? "structure" : "review or dependencies"}{structure.length ? ` · ${structure.length} locations` : ""}{dependencies.length ? ` · ${dependencies.length} packages` : ""}{reviews.length ? ` · ${reviews.length} reviews` : ""}</summary>
    <div className={`${styles["configuration-policy-disclosure-body"]}`}>
      {related.length > 0 && <section aria-label="Related choices"><h4>Related choices</h4><dl>{related.map((change) => <div key={change.path}>
        <dt>{decisionChangeLabel(change.path)}</dt><dd>{decisionChangeValue(change.path, change.before)} → {decisionChangeValue(change.path, change.after)}</dd>
      </div>)}</dl></section>}
      {structure.length > 0 && <section aria-label="Structure changes"><h4>Structure</h4><ul>{structure.map((change) => <li key={change.id}><code>{location(change.before)}</code> → <code>{location(change.after)}</code></li>)}</ul></section>}
      {dependencies.length > 0 && <section aria-label="Package changes"><h4>Packages</h4><ul>{dependencies.map((change) => <li key={change.id}><code>{change.id}</code>: {change.before === null ? "Added" : change.after === null ? "Removed" : "Version changed"}</li>)}</ul></section>}
      {reviews.length > 0 && <section aria-label="Review changes"><h4>Architecture review</h4><ul>{reviews.map((change) => <li key={change.id}>{change.after === null ? "No longer needed: " : "Review: "}{reviewDescription(change.after ?? change.before)}</li>)}</ul></section>}
    </div>
  </details>;
}
