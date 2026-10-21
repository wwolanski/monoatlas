import { architectureDecisionCatalog as catalog } from "#src/architecture/decisions.js";
import { FEATURE_NAME_PATTERN, RESERVED_FEATURE_NAMES } from "#src/architecture/feature-name.js";

function decisionSchema(feature = false) {
  return { type: "object", additionalProperties: false, properties: Object.fromEntries(
    Object.entries(catalog.decisions)
      .filter(([, definition]) => !feature || definition.scope === "feature")
      .map(([id, definition]) => [id, { type: "string", enum: Object.keys(definition.options), default: definition.default, description: definition.description }]),
  ) };
}

function extensionSchema(feature = false) {
  return { type: "object", additionalProperties: false, properties: Object.fromEntries(
    Object.entries(catalog.extensions).filter(([, definition]) => !feature || definition.scope === "feature")
      .map(([id, definition]) => [id, { type: "boolean", default: definition.default, description: definition.description }]),
  ) };
}

const presetSchema = { type: "object", additionalProperties: false, properties: Object.fromEntries(
  Object.entries(catalog.presets).map(([module, definition]) => [module, {
    type: "object", additionalProperties: false, required: ["preset", "version"], properties: {
      preset: { type: "string", enum: Object.keys(definition.options) }, version: { const: definition.version },
    },
  }]),
) };

// Shape validation is portable; extension prerequisites and inherited selections
// are checked by the resolver after repository and feature choices are combined.
export const architectureConfigSchema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  title: "RepoAtlas feature-layered decision configuration v2",
  type: "object", additionalProperties: false, required: ["version"],
  properties: {
    profile: { const: "feature-layered" }, version: { const: 2 },
    blueprint: { type: "string", enum: Object.keys(catalog.blueprints) },
    layers: { type: "object", additionalProperties: false, properties: Object.fromEntries(
      ["domain", "application", "infrastructure", "ui", "composition"].map((role) => [role, { type: "string", pattern: "^[a-zA-Z][a-zA-Z0-9_-]*$" }]),
    ) },
    decisions: decisionSchema(), extensions: extensionSchema(),
    features: { type: "object", additionalProperties: false,
      propertyNames: { allOf: [
        { pattern: FEATURE_NAME_PATTERN },
        { not: { enum: RESERVED_FEATURE_NAMES } },
      ] },
      patternProperties: {
      [FEATURE_NAME_PATTERN]: { type: "object", additionalProperties: false, properties: {
        decisions: decisionSchema(true), extensions: extensionSchema(true), presets: presetSchema,
      } },
    } },
  },
};
