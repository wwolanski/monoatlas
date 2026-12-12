import type { PolicyTarget, ProjectionStatus } from "@explorer/features/architecture-explorer/ui/model/inspection-projection.types.js";

import type { ArchitecturePolicyProjection } from "@monoatlas/analyzer/architecture";

export const projectionStatuses: Record<ProjectionStatus, { label: string; description: string }> = {
  allowed: { label: "Allowed", description: "The selected activity is permitted by this architecture contract." },
  forbidden: { label: "Forbidden", description: "The selected activity is prohibited here by this architecture contract." },
  conditional: { label: "Conditional", description: "Permission depends on facts from code. Each location's tooltip lists its conditions; the folder alone cannot establish that they are met." },
  mixed: { label: "Mixed", description: "This folder summarizes different permissions in its child responsibilities. Inspect the children for their individual constraints." },
  "out-of-scope": { label: "Out of scope", description: "The selected policy does not govern this location." },
  unknown: { label: "Unknown", description: "The available architecture context cannot determine permission here." },
  unsupported: { label: "Unsupported", description: "This policy has no spatial evaluation for this location." },
  partial: { label: "Partial", description: "Import permissions differ between responsibilities inside this folder. Inspect individual destinations." },
  unavailable: { label: "Unavailable", description: "The analyzer cannot determine this import direction from the available context." },
};

/** A visual summary only; individual subjects retain their own domain assessments. */
export function policyTargetStatus(target: PolicyTarget): ProjectionStatus {
  const permissions = [...new Set(target.subjects.map((subject) => subject.permission))];
  return permissions.length > 1 ? "mixed" : permissions[0] ?? "out-of-scope";
}

export function policyTargetExplanation(target: PolicyTarget, effects: ArchitecturePolicyProjection["effects"]): { reasons: string[]; conditions: string[]; differences: string[] } {
  const reasons = target.effects.map(({ evaluation }) => evaluation.reason);
  const conditions = target.effects.flatMap(({ evaluation }) => evaluation.conditions.map(({ description }) => description));
  const differences = target.effects.filter(({ relation }) => relation === "descendant-summary").flatMap((entry) => {
    const effect = effects.find(({ instanceId }) => instanceId === entry.instanceId);
    const groups = new Map<ProjectionStatus, string[]>();
    for (const location of effect?.locations ?? []) {
      if (location.path !== target.path && !location.path.startsWith(`${target.path}/`)) continue;
      const paths = groups.get(location.permission) ?? [];
      paths.push(location.path === target.path ? "This folder" : location.path.slice(target.path.length + 1));
      groups.set(location.permission, paths);
    }
    return [...groups].map(([status, paths]) => `${projectionStatuses[status].label}: ${paths.slice(0, 3).join(", ")}${paths.length > 3 ? ` and ${paths.length - 3} more locations` : ""}.`);
  });
  return { reasons: [...new Set(reasons)], conditions: [...new Set(conditions)], differences: [...new Set(differences)] };
}
