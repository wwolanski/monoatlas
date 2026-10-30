import { repositoryConfigSchema } from "#src/domain/architecture/repository-config-schema.js";
import { architectureConfigSchema } from "#src/domain/architecture/schema.js";
import catalog from "#src/domain/architecture/repository-model-catalog.json" with { type: "json" };

const object = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const text = { type: "string", minLength: 1 };
const id = { type: "string", pattern: "^[a-z][a-z0-9-]*$", not: { enum: ["__proto__", "constructor", "prototype", "repository"] } };
const record = (entry) => ({ type: "object", propertyNames: id, additionalProperties: entry });
const rules = repositoryConfigSchema.properties.rules;
export const repositoryToolingFields = ["paths", "alias", "ignores", "typescript", "typeLocality", "testing", "tools", "rulePolicy", "rules"];
const tooling = object(Object.fromEntries(repositoryToolingFields.map((key) => [key, repositoryConfigSchema.properties[key]])));
// Tool paths describe executor inputs, never architecture ownership.
tooling.properties.paths = repositoryConfigSchema.properties.paths.oneOf[1];
const policy = repositoryConfigSchema.properties.packagePolicy.properties.packages.additionalProperties;

export const repositoryModelConfigSchema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  title: "RepoAtlas explicit repository model configuration v2",
  ...object({
    configVersion: { const: 2 }, catalogVersion: { const: catalog.version },
    workspaces: record(object({ root: text, manifest: text })),
    applications: record(object({
      workspaceId: id, profile: object({ id: { enum: Object.keys(catalog.profiles) }, version: { const: 1 } }),
      units: { type: "array", uniqueItems: true, items: { type: "string", pattern: "^[a-zA-Z][a-zA-Z0-9_-]*$", not: { enum: ["__proto__", "constructor", "prototype", "repository", "feature-template"] } } },
      architecture: { anyOf: [{ type: "null" }, architectureConfigSchema] },
      testing: repositoryConfigSchema.properties.applications.anyOf[1].additionalProperties.properties.testing,
      scaffolding: repositoryConfigSchema.properties.scaffolding,
      rules,
    })),
    packages: record(object({ workspaceId: id, name: { type: "string", pattern: "^(?:@[a-z0-9._-]+/)?[a-z0-9][a-z0-9._-]*$" },
      capabilities: { type: "array", minItems: 1, uniqueItems: true, items: { enum: ["browser", "node", "tooling"] } }, policy })),
    unmanaged: record(object({ workspaceId: id, reason: text })),
    tooling,
  }),
};
