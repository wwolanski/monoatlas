import clientTestingCatalog from "#src/features/architecture/domain/client-testing-catalog.json" with { type: "json" };
import { portableArchitectureSchema } from "#src/features/architecture/domain/portable-architecture.js";
import repositoryCatalog from "#src/features/architecture/domain/repository-config-catalog.json" with { type: "json" };

const objectSchema = <T extends object>(defaults: object, properties: T): { type: string; additionalProperties: false; required: string[]; properties: T; allOf?: object[] } => ({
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

const reviewedDynamicLoadSchema = {
  type: "object", additionalProperties: false, required: ["path", "line", "column", "code", "reason"],
  properties: {
    path: { type: "string", minLength: 1 },
    line: { type: "integer", minimum: 1 },
    column: { type: "integer", minimum: 1 },
    code: { type: "string", minLength: 1 },
    reason: { type: "string", minLength: 1 },
  },
};

const toolingPaths = {
  type: "object", additionalProperties: false, required: Object.keys(repositoryCatalog.defaults.paths), properties: {
    source: { type: "string", minLength: 1 }, features: pathField, packages: pathField,
    tests: pathField, tsconfig: pathField,
  },
};

const clientTestingOptions = clientTestingCatalog.options;
export const clientTestingSchema = {
  type: ["object", "null"], additionalProperties: false,
  required: Object.keys(clientTestingOptions),
  properties: Object.fromEntries(Object.entries(clientTestingOptions).map(([key, choices]) =>
    [key, { enum: choices }])),
};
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
  treatConfigHintsAsErrors: { type: "boolean" },
  includeUnmappedIssues: { type: "boolean" },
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
const portLayout = { anyOf: [{ enum: ["flat", "directional"] }, { type: "null" }] };
const facade = { type: "object", additionalProperties: false, required: ["explicitExports", "stableNames", "directEntries"], properties: {
  explicitExports: { type: "boolean" }, stableNames: { type: "boolean" }, directEntries: { type: "boolean" },
} };
const nullableFacade = { anyOf: [facade, { type: "null" }] };
const publicProducts = { type: "array", uniqueItems: true, items: { type: "object", additionalProperties: false,
  required: ["path", "symbol"], properties: { path: { type: "string", minLength: 1 }, symbol: { type: "string", minLength: 1 } } } };
const nullablePublicProducts = { anyOf: [publicProducts, { type: "null" }] };
const portable = { anyOf: [portableArchitectureSchema, { type: "null" }] };
const sharedLayers = { type: "object", additionalProperties: false, required: ["shared", "ui", "transport", "composition"], properties: {
  shared: pathField, ui: pathField, transport: pathField, composition: pathField,
} };
const nullableSharedLayers = { anyOf: [sharedLayers, { type: "null" }] };
const publicEntries = {
  type: "array", uniqueItems: true,
  items: { type: "string", pattern: "^[a-zA-Z0-9][a-zA-Z0-9._-]*[.]ts$", not: { pattern: "^(?:index|.*[.]d)[.]ts$" } },
};
const packageFeatureSchema = {
  type: "object", additionalProperties: false, required: ["portsAndAdapters", "portsAndAdaptersLayout"],
  properties: { publicEntries, portable, portsAndAdapters: { type: "boolean" }, portsAndAdaptersLayout: portLayout },
  if: { properties: { portsAndAdapters: { const: true } } },
  then: { properties: { portsAndAdaptersLayout: { enum: ["flat", "directional"] } } },
  else: { properties: { portsAndAdaptersLayout: { type: "null" } } },
};
export const packageFeaturesSchema = {
  type: "object", propertyNames: { pattern: "^[a-zA-Z0-9][a-zA-Z0-9_-]*$" },
  additionalProperties: packageFeatureSchema,
};
export const repeatedPackageLayers = {
  properties: Object.fromEntries(Object.keys(repositoryCatalog.packageLayers)
    .map((role) => [role, { pattern: "^.+/[{]feature[}]/.+$" }])),
};
export const packageEntrySchema = {
  type: "object", additionalProperties: false,
  required: ["enabled", "layout", "layers", "sourceEntrypoints", "allowedDependencies", "enforcePublicImports", "typeLocality"],
  properties: {
    enabled: { type: "boolean" }, layout: { enum: ["auto", "flat", "layered", "feature-layered"] }, layers: packageLayerSchema,
    sourceEntrypoints: stringArray, allowedDependencies: { anyOf: [{ type: "null" }, stringArray] },
    enforcePublicImports: { type: "boolean" }, typeLocality: { type: "boolean" },
    portsAndAdapters: { type: "boolean" }, portsAndAdaptersLayout: portLayout,
    sourceLint: { type: "boolean" }, facade: nullableFacade, publicProducts: nullablePublicProducts, portable,
    sharedLayers: nullableSharedLayers,
    features: packageFeaturesSchema,
  },
  allOf: [{
    if: { properties: { layout: { const: "feature-layered" } }, required: ["layout"] },
    then: { required: ["features"], properties: { enabled: { const: true }, layers: repeatedPackageLayers, features: { minProperties: 1 } } },
    else: { properties: { features: { additionalProperties: { not: { required: ["publicEntries"] } } } } },
  }],
  if: { properties: { portsAndAdapters: { const: true } }, required: ["portsAndAdapters"] },
  then: { properties: { enabled: { const: true }, layout: { const: "layered" }, portsAndAdaptersLayout: { enum: ["flat", "directional"] } },
    required: ["portsAndAdaptersLayout"] },
  else: { properties: { portsAndAdaptersLayout: { type: "null" } } },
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

/** Shared contracts for individual configuration fields. */
export const repositoryConfigFields = {
    paths: toolingPaths,
    alias: { type: "string", minLength: 1 }, ignores: stringArray,
    reviewedDynamicLoads: { type: "array", items: reviewedDynamicLoadSchema },
    typescript: typescriptSchema, typeLocality: typeLocalitySchema, packagePolicy: packagePolicySchema,
    testing: testingSchema, tools: toolsSchema,
    rulePolicy: { const: "registry" },
    rules: { type: "object", additionalProperties: ruleControlSchema },
    scaffolding: { anyOf: [{ type: "null" }, scaffoldingSchema] },
};
