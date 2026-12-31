import { defineMessage, withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";

export const trackedArchitectureMarkerRule = withConfigurationInputs(defineMessage({
  code: "STRUCTURE-014",
  family: "STRUCTURE",
  subject: "directory-layout",
  summary: "Tracked architecture markers must preserve only declared empty directories.",
  reason: "A tracked marker is redundant when the declared directory is optional or already has tracked contents that preserve it.",
  fix: "Remove the marker after confirming the path is declared and its tracked contents preserve any required directory.",
  capability: "repository.structure.reference",
  certainty: "deterministic",
  defaultSeverity: "warning",
  configuration: { architecture: { status: "unmapped", effects: [],
    reason: "The check audits exact tracked markers against resolved directory roles and path presence; it does not evaluate an architecture effect." } },
  tags: ["repository-structure", "architecture", "seed"],
  executors: [{ provider: "monoatlas", integration: "native", rule: "reference-structure",
    file: "src/features/analysis/infrastructure/checks/reference-structure.js" }],
}), [
  { path: "architecture", role: "resolved-architecture", description: "Resolved architecture nodes provide the declared directory and its responsibility role." },
  { path: "repository-selection.trackedPaths", role: "tracked-inventory", description: "Only exact tracked entries in selected architecture paths can produce a marker warning." },
]);
