import { repositoryConfigFields, clientTestingSchema } from "#src/features/architecture/domain/repository-config-schema.js";
import catalog from "#src/features/architecture/domain/repository-model-catalog.json" with { type: "json" };
import { architectureConfigSchema } from "#src/features/architecture/domain/schema.js";
import { serverArchitectureSchema } from "#src/features/architecture/domain/server-architecture.js";
import { repositorySystemSchema } from "#src/features/architecture/domain/system-model-schema.js";
import { testingSystemConfigSchema } from "#src/features/architecture/domain/testing-system-schema.js";

const object = <T extends object>(properties: T) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties: properties as T & Record<string, object> });
const text = { type: "string", minLength: 1 };
const id = { type: "string", pattern: "^[a-z][a-z0-9-]*$", not: { enum: ["__proto__", "constructor", "prototype", "repository"] } };
const record = <T>(entry: T) => ({ type: "object", propertyNames: id, additionalProperties: entry });
const rules = repositoryConfigFields.rules;
export const repositoryToolingFields = ["paths", "alias", "ignores", "typescript", "typeLocality", "testing", "tools", "rulePolicy", "rules"];
export const optionalRepositoryToolingFields = ["respectGitignore", "reviewedDynamicLoads"];
const allRepositoryToolingFields = [...repositoryToolingFields, ...optionalRepositoryToolingFields];
const tooling = {
  type: "object", additionalProperties: false, required: repositoryToolingFields,
  properties: Object.fromEntries(allRepositoryToolingFields.map((key) => [key, repositoryConfigFields[key as keyof typeof repositoryConfigFields]])),
};
// Tool paths describe executor inputs, never architecture ownership.
const policy = repositoryConfigFields.packagePolicy.properties.packages.additionalProperties;
const capabilities = { type: "array", minItems: 1, uniqueItems: true, items: { enum: ["browser", "node", "tooling"] } };
const packageContract = object({
  kind: { enum: ["contracts", "pure", "browser", "node", "tooling"] },
  distribution: { enum: ["source", "publishable"] },
  entries: { type: "object", minProperties: 1,
    propertyNames: { type: "string", pattern: "^(\\.|\\./[a-zA-Z0-9_./-]+)$" },
    additionalProperties: object({ source: text, capabilities,
      kind: { enum: ["runtime", "types", "asset", "test-support", "tooling"] } }) },
});
const packageDeclaration = object({ workspaceId: id,
  name: { type: "string", pattern: "^(?:@[a-z0-9._-]+/)?[a-z0-9][a-z0-9._-]*$" }, capabilities, policy });
const workspaceDeclaration = object({ root: text, manifest: { anyOf: [text, { type: "null" }] } });
workspaceDeclaration.properties.toolingEntries = { type: "array", minItems: 1, uniqueItems: true, items: text };
packageDeclaration.properties.scaffolding = object({ examples: { type: "boolean" } });
// A contract is explicit when present; readers never synthesize a blueprint.
packageDeclaration.properties.contract = packageContract;

export const architectureConfigSchemas = Object.freeze({
  "react-client": architectureConfigSchema,
  "node-server": serverArchitectureSchema,
  package: packageDeclaration,
});

export const repositoryModelConfigSchema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  title: "MonoAtlas explicit repository configuration",
  ...object({
    catalogVersion: { const: catalog.version },
    workspaces: record(workspaceDeclaration),
    applications: record(object({
      workspaceId: id, profile: object({ id: { enum: Object.keys(catalog.profiles) }, version: { const: 1 } }),
      units: { type: "array", uniqueItems: true, items: { type: "string", pattern: "^[a-zA-Z][a-zA-Z0-9_-]*$", not: { enum: ["__proto__", "constructor", "prototype", "repository", "feature-template"] } } },
      architecture: { anyOf: [{ type: "null" }, architectureConfigSchema, serverArchitectureSchema] },
      testing: { anyOf: [clientTestingSchema,
        object({ runner: { const: "node-test" }, environment: { const: "node" },
          files: { type: "array", minItems: 1, uniqueItems: true, items: text } })] },
      scaffolding: repositoryConfigFields.scaffolding,
      rules,
    })),
    packages: record(packageDeclaration),
    unmanaged: record(object({ workspaceId: id, reason: text })),
    tooling,
  }),
};
repositoryModelConfigSchema.properties.system = repositorySystemSchema;
repositoryModelConfigSchema.properties.applications.additionalProperties.properties.namedExports = { type: "boolean" };
repositoryModelConfigSchema.properties.applications.additionalProperties.properties.transport = object({ api: id, mode: { enum: ["proxy", "cors"] } });
// Technical owners use the same workspace boundaries without inventing npm manifests.
repositoryModelConfigSchema.properties.technical = record(object({ workspaceId: id, language: text, reason: text }));
repositoryModelConfigSchema.properties.testingSystem = testingSystemConfigSchema;
// Optional catalog: an absent declaration never supplies capability evidence.
// Every present package and selected entry remains complete and version-specific.
repositoryModelConfigSchema.properties.externalPackages = {
  type: "object",
  propertyNames: { type: "string", pattern: "^(?:@[a-z0-9._-]+/)?[a-z0-9][a-z0-9._-]*$" },
  additionalProperties: object({
    version: { type: "string", pattern: "^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?$" },
    entries: { type: "object", minProperties: 1,
      propertyNames: { type: "string", pattern: "^(\\.|\\./[a-zA-Z0-9_./-]+)$" },
      additionalProperties: object({ capabilities, kind: { enum: ["runtime", "types", "asset", "test-support", "tooling"] } }),
    },
  }),
};
