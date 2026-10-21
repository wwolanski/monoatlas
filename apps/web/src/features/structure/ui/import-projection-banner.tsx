import { Cross2Icon } from "@radix-ui/react-icons";

import type { ArchitectureImportProjection } from "@repoatlas/analyzer/architecture";
import type { ReactElement } from "react";

const statuses = ["allowed", "forbidden", "conditional", "partial", "unavailable"] as const;

export function ImportProjectionBanner({ projection, onClear }: { projection: ArchitectureImportProjection; onClear: () => void }): ReactElement {
  return <section className="import-projection-banner" aria-label="Import direction highlights" aria-live="polite">
    <div className="import-projection-summary">
      <span>Imports from <code>{projection.sourcePath}</code></span>
      <button type="button" className="import-projection-clear" aria-label="Clear import direction highlights" onClick={onClear}><Cross2Icon /></button>
    </div>
    <div className="import-projection-legend" aria-label="Import status legend">
      {statuses.map((status) => <span key={status} className={`import-status-chip status-${status}`}>{status}</span>)}
    </div>
    <p className="import-projection-hint">{projection.available ? "Conditional and partial results need review; unavailable means the analyzer cannot determine the direction." : "The analyzer cannot determine import directions from this folder."}</p>
    {projection.limitations.length > 0 && <ul className="import-projection-limitations">{projection.limitations.map((limitation) => <li key={limitation}>{limitation}</li>)}</ul>}
  </section>;
}
