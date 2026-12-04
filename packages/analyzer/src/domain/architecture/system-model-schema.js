import { systemRuntimePluginIds } from "#src/domain/architecture/system-seed.js";

const object = (properties, extra = {}) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
  ...extra,
});

const text = { type: "string", minLength: 1 };
const id = { type: "string", pattern: "^[a-z][a-z0-9-]*$" };
const jsIdentifier = { type: "string", pattern: "^[$A-Z_a-z][$A-Z_a-z0-9]*$" };
const repoPath = { type: "string", pattern: "^(?!/)(?!.*(?:^|/)\\.\\.(?:/|$))[A-Za-z0-9._/-]+$" };
const semver = { type: "string", pattern: "^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?$" };
const record = (value, propertyNames = id) => ({ type: "object", propertyNames, additionalProperties: value });
const idList = { type: "array", uniqueItems: true, items: id };

const contractSchema = object({
  owner: id,
  publicEntry: { type: "string", pattern: "^\\.(?:/[A-Za-z0-9._/-]+)?$" },
  version: semver,
  schemas: { ...record(object({ export: jsIdentifier, source: repoPath }), jsIdentifier), minProperties: 1 },
}, { minProperties: 1 });

const operationSchema = object({
  owner: id,
  method: { enum: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"] },
  path: { type: "string", pattern: "^/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*$" },
  source: repoPath,
  routeExport: text,
  contract: object({
    id: id,
    responseStatuses: {
      type: "array", uniqueItems: true,
      items: { type: "integer", minimum: 100, maximum: 599 },
    },
    schemas: {
      type: "object",
      additionalProperties: false,
      minProperties: 1,
      properties: { body: jsIdentifier, response: jsIdentifier },
    },
  }),
});

const consumerSchema = object({ owner: id, contract: id, publicEntry: text, version: semver });
const artifactSchema = object({
  owner: id,
  path: repoPath,
  sources: { type: "array", minItems: 1, uniqueItems: true, items: repoPath },
  sourceFingerprint: { type: "string", pattern: "^sha256:[a-f0-9]{64}$" },
});

const environmentSchema = object({
  keys: {
    type: "object",
    propertyNames: { type: "string", pattern: "^[A-Za-z_][A-Za-z0-9_]*$" },
    additionalProperties: object({
      classification: { enum: ["public", "private", "secret"] },
      browserExports: idList,
      browserUses: idList,
    }),
  },
});

const authenticationSchema = object({
  applications: record(object({ active: { type: "boolean" } })),
  routes: record(object({ access: { enum: ["public", "authenticated", "role-based"] } })),
});

/** Explicit system-level contracts. This declaration is optional at repository-model v2. */
export const repositorySystemSchema = object({
  version: { const: 1 },
  contracts: record(contractSchema),
  operations: record(operationSchema),
  consumers: record(consumerSchema),
  artifacts: record(artifactSchema),
  environment: environmentSchema,
  authentication: authenticationSchema,
});

const runtimePlugins = Object.fromEntries(systemRuntimePluginIds.map((id) => [id, { type: "boolean" }]));

repositorySystemSchema.properties.scaffolding = object({
  http: { enum: ["proxy", "cors"] },
  persistence: { enum: ["memory", "postgres"] },
  plugins: object(runtimePlugins, { required: systemRuntimePluginIds.filter((id) => id !== "openapi") }),
});
