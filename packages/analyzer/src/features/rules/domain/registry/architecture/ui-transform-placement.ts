import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { decisionParameters } from "#src/features/rules/domain/registry/parameter-schemas.js";

const mapper = {
  parametersSchema: decisionParameters("placement", "mappers", "formatters"),
  subject: "responsibility-location",
  certainty: "heuristic" as const,
  tags: ["architecture", "ui", "heuristic"],
};

export const uiViewMapperResponsibility = defineMessage({
  ...mapper,
  code: "PLACEMENT-006",
  defaultSeverity: "warning",
  configuration: { architecture: { status: "declared", effects: ["ui-model-placement"], reason: "The resolved mapper convention selects a dedicated presentation boundary." }, inputs: [
    { path: "architecture.features.<feature>.decisions.ui-model", role: "presentation-layout-choice", description: "Selects the model boundary that owns dedicated mapper directories." },
    { path: "architecture.features.<feature>.decisions.ui-model-mappers", role: "mapper-location-choice", description: "Selects whether recognized view mappers are colocated with models or in ui/model/mappers/." },
    { path: "recognized local map/find callbacks and JSX call sites", role: "checker-facts", description: "A direct keyed collection join creates a record with fallback values and the helper call is observed in a JSX expression." },
  ] },
  summary: "Keyed transformations that build view records belong in the selected UI mapper directory.",
  diagnosticSummary: "{{function}} joins collections by key and builds records outside the selected mapper directory {{target}}.",
  reason: "A keyed join that creates view records is an independently reusable data transformation and should not remain private to a rendering file when the selected mapper directory is active.",
  details: ["Recognizes a direct named local function, an Array.map callback over one collection, an Array.find callback over a second collection, static property access on both sides of a strict key comparison, record construction and a fallback expression. The call must appear in a JSX expression in the same file."],
  fix: "Move the helper to the selected UI mapper directory. Pass the input collections as plain data and keep rendering in the component.",
  templateDataSchema: { type: "object", additionalProperties: false, properties: { function: { type: "string" }, target: { type: "string" } }, required: ["function", "target"] },
  capability: "architecture.ui.view-mapper-responsibility",
  executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/ui-view-mapper-responsibility", file: "src/features/analysis/infrastructure/eslint/rules/architecture/ui-transform-placement.js" }],
});

export const uiViewFormatterResponsibility = defineMessage({
  ...mapper,
  code: "PLACEMENT-007",
  defaultSeverity: "warning",
  configuration: { architecture: { status: "declared", effects: ["ui-model-placement"], reason: "The resolved formatter convention selects a dedicated presentation boundary." }, inputs: [
    { path: "architecture.features.<feature>.decisions.ui-model", role: "presentation-layout-choice", description: "Selects the model boundary that owns dedicated formatter directories." },
    { path: "architecture.features.<feature>.decisions.ui-model-formatters", role: "formatter-location-choice", description: "Selects whether recognized view formatters are colocated with models or in ui/model/formatters/." },
    { path: "recognized local Intl formatter calls and JSX call sites", role: "checker-facts", description: "A direct Intl number or date formatter produces text in a helper whose call is observed in a JSX expression." },
  ] },
  summary: "Standalone Intl formatters used by a view belong in the selected UI formatter directory.",
  diagnosticSummary: "{{function}} formats presentation text outside the selected formatter directory {{target}}.",
  reason: "A standalone number or date formatter produces presentation text that can be shared by views and should live in the selected formatter boundary.",
  details: ["Recognizes a direct named local function calling .format() on Intl.NumberFormat or Intl.DateTimeFormat (including a simple local constructor variable) when the function is called in a JSX expression in the same file."],
  fix: "Move the helper to the selected UI formatter directory. Pass the value and formatting inputs as plain data.",
  templateDataSchema: { type: "object", additionalProperties: false, properties: { function: { type: "string" }, target: { type: "string" } }, required: ["function", "target"] },
  capability: "architecture.ui.view-formatter-responsibility",
  executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/ui-view-formatter-responsibility", file: "src/features/analysis/infrastructure/eslint/rules/architecture/ui-transform-placement.js" }],
});
