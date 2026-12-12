import { useEffect, useState } from "react";

import { CHANGE_HIGHLIGHT_DURATION_MS } from "@explorer/shared/ui/change-highlight.js";

import type { policyCheckRows } from "@explorer/features/seed-design/ui/model/policy-check-presentation.js";

import type { SeedProject } from "@monoatlas/analyzer/architecture";

/** Keep feedback alive across detail-tab switches, with one timer per applied edit. */
export function usePolicyCheckFeedback(project: SeedProject, rows: ReturnType<typeof policyCheckRows>): ReadonlyMap<string, number> {
  const [snapshot, setSnapshot] = useState(() => ({ project, flashes: new Map<string, number>(), revision: 0 }));
  if (snapshot.project !== project) {
    const revision = snapshot.revision + 1;
    const activeRows = rows.filter((row) => row.state === "active");
    const activeRules = new Set(activeRows.map((row) => `${row.owner}:${row.rule}`));
    const flashes = new Map([...snapshot.flashes].filter(([key]) => activeRules.has(key)));
    for (const row of activeRows) {
      const previouslyActive = row.applications.some(({ before }) => before?.applicability === "applicable" && before.controls.enabled);
      if (!previouslyActive) flashes.set(`${row.owner}:${row.rule}`, revision);
    }
    setSnapshot({ project, flashes, revision });
  }
  const revisions = [...new Set(snapshot.flashes.values())].sort().join(",");
  const [timers] = useState(() => new Map<number, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    for (const revision of revisions.split(",").filter(Boolean).map(Number)) {
      if (timers.has(revision)) continue;
      timers.set(revision, setTimeout(() => {
        timers.delete(revision);
        setSnapshot((current) => ({ ...current, flashes: new Map([...current.flashes].filter(([, batch]) => batch !== revision)) }));
      }, CHANGE_HIGHLIGHT_DURATION_MS));
    }
  }, [revisions, timers]);
  useEffect(() => () => {
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
  }, [timers]);
  return snapshot.flashes;
}
