import { architectureDecisionCatalog } from "#src/features/architecture/domain/decisions.js";
import { FEATURE_NAME_PATTERN, RESERVED_FEATURE_NAMES } from "#src/features/architecture/domain/feature-name.js";
import { uiPresentationDecisionSchemas } from "#src/features/architecture/domain/ui-presentation-policy.js";

function decisionSchema(feature = false) {
  const definitions = Object.entries(architectureDecisionCatalog.decisions)
    .filter(([id]) => !feature || architectureDecisionCatalog.blueprints["feature-layered"].featureOverrides.includes(id));
  return { type: "object", additionalProperties: false, required: definitions.map(([id]) => id), properties: { ...Object.fromEntries<{ type: string[]; enum: (string | null)[]; description: string }>(
    definitions.map(([id, definition]) => [id, { type: ["string", "null"], enum: [...Object.keys(definition.options), null], description: definition.description }]),
  ), ...uiPresentationDecisionSchemas } };
}

function extensionSchema(feature = false) {
  const definitions = Object.entries(architectureDecisionCatalog.extensions).filter(([id]) => !feature || architectureDecisionCatalog.blueprints["feature-layered"].extensionOverrides.includes(id));
  return { type: "object", additionalProperties: false, required: definitions.map(([id]) => id), properties: Object.fromEntries<{ type: string; description: string }>(
    definitions.map(([id, definition]) => [id, { type: "boolean", description: definition.description }]),
  ) };
}

const presetSchema = { type: "object", additionalProperties: false, properties: Object.fromEntries(
  Object.entries(architectureDecisionCatalog.presets).map(([module, definition]) => [module, {
    type: "object", additionalProperties: false, required: ["preset", "version"], properties: {
      preset: { type: "string", enum: Object.keys(definition.options) }, version: { const: definition.version },
    },
  }]),
) };

const layerIds = ["domain", "application", "infrastructure", "ui", "composition"];
// Completeness is structural; extension prerequisites are checked by the explicit validator.
export const architectureConfigSchema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  title: "MonoAtlas feature-layered decision configuration v2",
  type: "object", additionalProperties: false,
  required: ["profile", "version", "blueprint", "layers", "decisions", "extensions", "features"],
  properties: {
    profile: { const: "feature-layered" }, version: { const: 2 },
    blueprint: { type: "string", enum: Object.keys(architectureDecisionCatalog.blueprints) },
    layers: { type: "object", additionalProperties: false, required: layerIds, properties: Object.fromEntries(
      layerIds.map((role) => [role, role === "ui" ? { const: "ui" } : { type: "string", pattern: "^[a-zA-Z][a-zA-Z0-9_-]*$" }]),
    ) },
    decisions: decisionSchema(), extensions: extensionSchema(),
    features: { type: "object", additionalProperties: false,
      propertyNames: { allOf: [
        { pattern: FEATURE_NAME_PATTERN },
        { not: { enum: RESERVED_FEATURE_NAMES } },
      ] },
      patternProperties: {
      [FEATURE_NAME_PATTERN]: { type: "object", additionalProperties: false, required: ["decisions", "extensions", "presets"], properties: {
        decisions: decisionSchema(true), extensions: extensionSchema(true), presets: presetSchema,
      } },
    } },
  },
};
