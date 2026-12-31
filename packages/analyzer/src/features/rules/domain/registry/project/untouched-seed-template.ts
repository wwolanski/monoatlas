import { defineMessage, withConfigurationInputs } from "#src/features/rules/domain/registry/define-message.js";

export const untouchedSeedTemplateRule = withConfigurationInputs(defineMessage({
  code: "DEAD-006",
  family: "DEAD",
  subject: "file-presence",
  summary: "Tracked optional starter files must contain work beyond an unchanged comment template.",
  reason: "An exact optional comment-only template does not implement the role declared for that file; this check recognizes only current versioned seed templates.",
  fix: "Replace the template with the intended role implementation, or remove the optional file after review.",
  capability: "project.dead-code.seed-templates",
  certainty: "deterministic",
  defaultSeverity: "warning",
  configuration: { architecture: { status: "unmapped", effects: [],
    reason: "The check compares exact tracked bytes with the current versioned comment template for the resolved optional role; it does not evaluate an architecture effect." } },
  tags: ["repository-structure", "architecture", "seed", "dead-code"],
  executors: [{ provider: "monoatlas", integration: "native", rule: "reference-structure",
    file: "src/features/analysis/infrastructure/checks/reference-structure.js" }],
}), [
  { path: "architecture.referenceNodes[]", role: "resolved-template", description: "Effective optional file nodes supply the precise starter template ID, version, path, and responsibility role." },
  { path: "repository-selection.trackedPaths", role: "tracked-inventory", description: "Only selected tracked files are compared with the exact current comment-only template bytes." },
]);
