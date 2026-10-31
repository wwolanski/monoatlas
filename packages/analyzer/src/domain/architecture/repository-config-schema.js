import repositoryCatalog from "#src/domain/architecture/repository-config-catalog.json" with { type: "json" };
import clientTestingCatalog from "#src/domain/architecture/client-testing-catalog.json" with { type: "json" };
import { applicationsConfigSchema } from "#src/domain/architecture/applications.js";
import { architectureConfigSchema } from "#src/domain/architecture/schema.js";

const objectSchema = (defaults, properties) => ({
  type: "object", additionalProperties: false, required: Object.keys(defaults), properties,
});
const stringArray = { type: "array", items: { type: "string", minLength: 1 } };
const nullableString = { type: ["string", "null"], minLength: 1 };
const pathField = { anyOf: [{ type: "string", minLength: 1 }, { type: "null" }] };
const ruleControlSchema = {
  anyOf: [
    { type: "boolean" },
    { type: "object", additionalProperties: false, required: ["enabled", "severity", "options", "exceptions"], properties: {
      enabled: { type: "boolean" }, severity: { enum: [null, "info", "warning", "error", "warn"] },
      options: { type: "object" }, exceptions: { type: "array", items: { type: "string", minLength: 1 } },
    } },
  ],
};

const pathsByApplication = {
  type: "object", additionalProperties: false, required: ["packages", "tsconfig"], properties: {
    packages: pathField, tsconfig: pathField,
  },
};
const pathsWithoutApplication = {
  type: "object", additionalProperties: false, required: Object.keys(repositoryCatalog.defaults.paths), properties: {
    source: { type: "string", minLength: 1 }, features: pathField, packages: pathField,
    tests: pathField, tsconfig: pathField,
  },
};

const clientTestingOptions = clientTestingCatalog.options;
const packageTestingSchema = {
  type: "object", additionalProperties: false, required: ["path", "source", "tests", "environment", "coverage"], properties: {
    path: { type: "string", minLength: 1 }, source: { type: "string", minLength: 1 }, tests: { type: "string", minLength: 1 },
    environment: { enum: clientTestingCatalog.packageEnvironments }, coverage: { enum: clientTestingOptions.coverage },
  },
};
const testingSchema = objectSchema(repositoryCatalog.defaults.testing, {
  packages: { anyOf: [{ type: "null" }, { type: "array", items: packageTestingSchema }] },
  roots: { type: "array", items: { type: "object", additionalProperties: false, required: ["path", "ownership"], properties: {
    path: { type: "string", minLength: 1 }, ownership: { enum: ["mirrored", "external"] },
  } } },
  filePatterns: stringArray, externalPatterns: stringArray, supportPatterns: stringArray,
});

const typecheckToolSchema = objectSchema(repositoryCatalog.defaults.tools.typecheck, {
  enabled: { type: "boolean" }, projects: stringArray,
});
typecheckToolSchema.allOf = [{
  if: { properties: { enabled: { const: true } }, required: ["enabled"] },
  then: { properties: { projects: { type: "array", minItems: 1 } } },
}];

const knipToolSchema = objectSchema(repositoryCatalog.defaults.tools.knip, {
  enabled: { type: "boolean" }, config: nullableString, directory: nullableString,
  project: nullableString,
  analysis: {
    ...objectSchema({ production: false, strict: false }, {
      production: { type: "boolean" }, strict: { type: "boolean" },
    }),
    allOf: [{
      if: { properties: { strict: { const: true } }, required: ["strict"] },
      then: { properties: { production: { const: true } } },
    }],
  },
});
knipToolSchema.allOf = [{
  if: { properties: { enabled: { const: true } }, required: ["enabled"] },
  then: { properties: { config: { type: "string", minLength: 1 } } },
}];

const packageLayerSchema = {
  type: "object", additionalProperties: false, required: Object.keys(repositoryCatalog.packageLayers),
  properties: Object.fromEntries(Object.keys(repositoryCatalog.packageLayers).map((role) => [role, { type: "string", minLength: 1 }])),
};
const packageEntrySchema = {
  type: "object", additionalProperties: false,
  required: ["enabled", "layout", "layers", "sourceEntrypoints", "allowedDependencies", "enforcePublicImports", "typeLocality"],
  properties: {
    enabled: { type: "boolean" }, layout: { enum: ["auto", "flat", "layered"] }, layers: packageLayerSchema,
    sourceEntrypoints: stringArray, allowedDependencies: { anyOf: [{ type: "null" }, stringArray] },
    enforcePublicImports: { type: "boolean" }, typeLocality: { type: "boolean" },
  },
};
const packagePolicySchema = objectSchema(repositoryCatalog.defaults.packagePolicy, {
  enabled: { type: "boolean" }, defaultLayout: { enum: ["auto", "flat", "layered"] }, typeLocality: { type: "boolean" },
  packages: { type: "object", additionalProperties: packageEntrySchema },
});

const toolsSchema = objectSchema(repositoryCatalog.defaults.tools, {
  eslint: objectSchema(repositoryCatalog.defaults.tools.eslint, {
    enabled: { type: "boolean" }, maxOldSpaceSizeMb: { anyOf: [
      { type: "null" }, { type: "integer", minimum: 256, maximum: 16384 },
    ] },
  }),
  typecheck: typecheckToolSchema,
  knip: knipToolSchema,
  output: objectSchema(repositoryCatalog.defaults.tools.output, { format: { type: "string", minLength: 1 } }),
});

const scaffoldingSchema = {
  type: "object", additionalProperties: false, required: ["version", "selection", "runtime"], properties: {
    version: { const: 1 }, runtime: { const: "react-vite" }, selection: {
      type: "object", additionalProperties: false, required: ["excluded", "examples"], properties: {
        starters: { type: "boolean", default: true },
        excluded: { type: "array", items: { type: "object", additionalProperties: false, required: ["nodeId", "owner"], properties: {
          nodeId: { type: "string", pattern: "^[a-z][a-z0-9.-]*$" }, owner: { type: "string", minLength: 1 },
        } } },
        examples: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "owner"], properties: {
          id: { type: "string", pattern: "^[a-z][a-z0-9.-]*$" }, owner: { type: "string", minLength: 1 },
        } } },
      },
    },
  },
};

const typescriptSchema = objectSchema(repositoryCatalog.defaults.typescript, {
  manifest: stringArray, defaultProjectFiles: stringArray, projects: stringArray, lintProject: nullableString,
});
const typeLocalitySchema = objectSchema(repositoryCatalog.defaults.typeLocality, { ignoredPrefixes: stringArray });

/** Complete authored repository config. Cross-field and semantic constraints remain resolver checks. */
export const repositoryConfigSchema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  title: "RepoAtlas complete repository configuration",
  type: "object", additionalProperties: false,
  required: ["configVersion", ...Object.keys(repositoryCatalog.defaults)],
  properties: {
    configVersion: { const: repositoryCatalog.version },
    applications: { anyOf: [{ type: "null" }, applicationsConfigSchema] },
    architecture: { anyOf: [{ type: "null" }, architectureConfigSchema] },
    paths: { oneOf: [pathsByApplication, pathsWithoutApplication] },
    alias: { type: "string", minLength: 1 }, ignores: stringArray,
    typescript: typescriptSchema, typeLocality: typeLocalitySchema, packagePolicy: packagePolicySchema,
    testing: testingSchema, tools: toolsSchema,
    rulePolicy: { const: "registry" },
    rules: { type: "object", additionalProperties: ruleControlSchema },
    scaffolding: { anyOf: [{ type: "null" }, scaffoldingSchema] },
  },
  allOf: [
    { if: { properties: { applications: { type: "object" } }, required: ["applications"] },
      then: { properties: { paths: pathsByApplication } },
      else: { properties: { paths: pathsWithoutApplication } } },
  ],
};
