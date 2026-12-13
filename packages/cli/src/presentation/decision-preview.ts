import { isRecord } from "#cli/presentation/json-view.js";

import type { previewRepositoryDecision } from "@monoatlas/analyzer";
import type { planRepositoryChange } from "@monoatlas/analyzer/workspace";


type PlanComparison = NonNullable<ReturnType<typeof planRepositoryChange>["comparison"]>;
type DecisionPreview = ReturnType<typeof previewRepositoryDecision>;
type Comparison = Pick<DecisionPreview, "outcome" | "comparedOwners" | "requirements" | "validations" |
  "configurationChanges" | "conflicts" | "consequences" | "limitations">;

export interface RuleApplicationTextInput {
  ruleId: string;
  summary?: string;
  scope?: string;
  owner?: string | null;
  applicability?: string;
  execution?: { status: string };
  target?: unknown;
  parameters?: unknown;
  conditions?: unknown;
  origins?: unknown;
  controls?: { enabled: boolean };
  unresolvedInputs?: readonly unknown[];
}

export function applicationText(application: RuleApplicationTextInput, prefix = "  "): string[] {
  return [
    `${prefix}${application.ruleId}: ${application.summary ?? "requirement"}`,
    `${prefix}Scope: ${application.scope ?? "unknown"}; owner: ${application.owner ?? "unknown"}; applicability: ${application.applicability ?? "unknown"}; execution: ${application.execution?.status ?? "not-run"}`,
    `${prefix}Target: ${JSON.stringify(application.target ?? null)}`,
    `${prefix}Parameters: ${JSON.stringify(application.parameters ?? null)}`,
    `${prefix}Conditions: ${JSON.stringify(application.conditions ?? null)}`,
    `${prefix}Origins: ${JSON.stringify(application.origins ?? null)}`,
    `${prefix}Controls: ${JSON.stringify(application.controls ?? null)}${application.controls?.enabled === false ? "; execution disabled by user" : ""}`,
    ...(application.unresolvedInputs?.length ? [`${prefix}Unresolved inputs: ${JSON.stringify(application.unresolvedInputs)}`] : []),
  ];
}

function isDetailedApplication(value: unknown): value is RuleApplicationTextInput & {
  summary: string; controls: { enabled: boolean }; execution: { status: string }; unresolvedInputs: unknown[];
} {
  return isRecord(value) && typeof value.ruleId === "string" && typeof value.summary === "string" &&
    isRecord(value.controls) && typeof value.controls.enabled === "boolean" &&
    isRecord(value.execution) && typeof value.execution.status === "string" &&
    Array.isArray(value.unresolvedInputs);
}

export function comparisonText(preview: Comparison | PlanComparison): string {
  const lines = [`Outcome: ${preview.outcome}`, `Compared owners: ${preview.comparedOwners.join(", ") || "unresolved"}`, "Checks: not run. Configuration: not written."];
  const details = [];
  for (const [comparison, labels] of [
    [preview.requirements, ["Enables requirements", "Disables requirements", "Changes parameters/scope", "Changes requirement origins", "Unresolved requirements"]],
    [preview.validations, ["Enables project validations", "Disables project validations", "Changes project validations", "Changes project validation origins", "Unresolved project validations"]],
  ] as const) {
    for (const [index, key] of (["enable", "disable", "change", "originsOnly", "unresolved"] as const).entries()) {
      const entries = comparison?.[key] ?? [];
      if (!entries.length) continue;
      lines.push(`${labels[index]}:`);
      for (const entry of entries) {
        const application = "before" in entry ? entry.after ?? entry.before : entry;
        if (!application) throw new Error(`Empty requirement change: ${entry.ruleId}`);
        if (!isDetailedApplication(application)) {
          lines.push(`  ${application.ruleId} — owner: ${application.owner ?? "unresolved"}`);
          continue;
        }
        lines.push(`  ${application.ruleId}: ${application.summary} — owner: ${application.owner}; scope: ${application.scope}${application.controls.enabled ? "" : "; execution disabled by user"}`);
        if ("before" in entry) {
          details.push(`  ${entry.ruleId}:`, "  Before:", ...(isDetailedApplication(entry.before) ? applicationText(entry.before, "    ") : ["    absent"]),
            "  After:", ...(isDetailedApplication(entry.after) ? applicationText(entry.after, "    ") : ["    absent"]));
        } else details.push(...applicationText(application));
      }
    }
  }
  if (preview.configurationChanges.length) lines.push("Changes configuration:", ...preview.configurationChanges.map((change) =>
    `  ${change.path}: ${JSON.stringify(change.before)} → ${JSON.stringify(change.after)} (${change.requested ? "requested" : "accompanying"}; ${change.reason})`));
  for (const conflict of "conflicts" in preview ? preview.conflicts : []) lines.push(`Conflict ${conflict.code}: ${conflict.message}${conflict.choices ? ` Choices: ${conflict.choices.join(", ")}.` : ""}`);
  for (const [kind, entries] of Object.entries(preview.consequences ?? {})) {
    if (entries.length) lines.push(`Changes ${kind}:`, ...entries.map((entry) => `  ${entry.id}: ${JSON.stringify(entry.before)} → ${JSON.stringify(entry.after)}`));
  }
  if (details.length) lines.push("Application details:", ...details);
  for (const limitation of preview.limitations) lines.push(`Limitation: ${limitation}`);
  if (preview.outcome === "unchanged") lines.push("No configuration or requirement changes.");
  if (preview.outcome === "origins-only") lines.push("Requirements are unchanged; their origins change.");
  if (preview.outcome === "config-only") lines.push("Requirements are unchanged; configuration changes.");
  if (preview.outcome === "unresolved") lines.push("The candidate is unresolved; a complete requirement difference is unavailable.");
  return lines.join("\n");
}

export function decisionPreviewText(preview: DecisionPreview): string {
  return [`MonoAtlas decision preview — ${preview.status}`, `Owner: ${preview.request.owner ?? "unresolved"}`,
    `Scope: ${preview.request.scope ?? "unresolved"}; module: ${preview.request.module ?? "unresolved"}`,
    `Decision: ${preview.request.decision}=${preview.request.value} (${JSON.stringify(preview.request.before)} → ${JSON.stringify(preview.request.after)})`,
    comparisonText(preview)].join("\n");
}
