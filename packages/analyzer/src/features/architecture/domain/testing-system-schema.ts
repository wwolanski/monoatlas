import type { DeclarationSchema } from "#src/features/architecture/domain/declaration-validation.types.js";

const object = (properties: Record<string, DeclarationSchema>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const text = { type: "string", minLength: 1 };
const pathValue = { type: "string", minLength: 1 };
const stringList = { type: "array", uniqueItems: true, items: text };
const ownerRef = { type: "string", pattern: "^(repository|(?:application|package|technical):[a-z][a-z0-9-]*)$" };
const relativePath = { type: "string", minLength: 1, pattern: "^(?:\\.|[A-Za-z0-9_@.-][A-Za-z0-9_@./-]*)$" };
const nullableText = { anyOf: [text, { type: "null" }] };

const ownerSchema = object({ owner: ownerRef, sourceRoots: { type: "array", uniqueItems: true, items: relativePath },
  testRoot: relativePath, management: { enum: ["managed", "unmanaged", "no-executable"] }, reason: nullableText });
ownerSchema.properties.sourceRootKinds = { type: "object", propertyNames: relativePath, additionalProperties: { enum: ["file", "directory"] } };
ownerSchema.properties.generatedSourceRoots = { type: "array", uniqueItems: true, items: relativePath };
ownerSchema.properties.sourceRootVariants = { type: "object", propertyNames: relativePath,
  additionalProperties: { type: "array", minItems: 1, uniqueItems: true, items: text } };

const commandSchema = object({ executable: text, args: { type: "array", items: text } });
const environmentVariableSchema = object({ classification: { enum: ["public", "private", "secret"] }, required: { type: "boolean" } });
const readinessSchema = object({ kind: { enum: ["command", "http", "tcp"] }, target: nullableText,
  command: { anyOf: [commandSchema, { type: "null" }] }, timeoutMs: { type: "integer", minimum: 1 }, intervalMs: { type: "integer", minimum: 1 } });
const lifecycleSchema = object({ start: { anyOf: [commandSchema, { type: "null" }] },
  readiness: { anyOf: [readinessSchema, { type: "null" }] }, cleanup: { anyOf: [commandSchema, { type: "null" }] } });
const participantSchema = object({ owner: { anyOf: [ownerRef, { type: "null" }] }, kind: { enum: ["real", "mock", "resource"] },
  resource: nullableText, deployment: { anyOf: [object({ id: nullableText, immutable: { type: "boolean" }, reason: nullableText }), { type: "null" }] },
  lifecycle: lifecycleSchema });
const variantSchema = object({ id: text, required: { type: "boolean" }, project: nullableText,
  platform: { enum: ["any", "linux", "macos", "windows"] }, shards: stringList });
const prerequisiteSchema = object({ argv: { type: "array", minItems: 1, items: text }, cwd: relativePath, timeoutMs: { type: "integer", minimum: 1 } });
const coverageSchema = object({ mode: { enum: ["none", "report", "enforce"] },
  metrics: { type: "array", uniqueItems: true, items: { enum: ["lines", "branches", "functions", "statements"] } },
  thresholds: { type: "object", propertyNames: { enum: ["lines", "branches", "functions", "statements"] }, additionalProperties: { type: "number", minimum: 0, maximum: 100 } },
  include: stringList, exclude: { type: "array", items: object({ path: pathValue, reason: text }) } });
const suiteSchema = object({ id: { type: "string", pattern: "^[a-z][a-z0-9-]*$" }, owner: ownerRef,
  kind: { enum: ["unit", "integration", "e2e"] }, runner: { enum: ["vitest", "node-test", "playwright", "external"] },
  runnerVersion: text, cwd: relativePath, config: nullableText, bridgeVersion: nullableText,
  command: { anyOf: [commandSchema, { type: "null" }] }, retryPolicy: object({ retries: { type: "integer", minimum: 0 } }),
  requiredCapabilities: { type: "array", uniqueItems: true, items: { enum: ["inventory", "imports", "quality", "discovery", "results", "coverage"] } },
  files: object({ include: { type: "array", minItems: 1, items: text }, exclude: stringList }),
  timeoutMs: { type: "integer", minimum: 1 }, environment: { enum: ["node", "jsdom", "browser"] },
  participants: { type: "array", items: participantSchema }, variants: { type: "array", minItems: 1, items: variantSchema },
  prerequisites: { type: "array", items: prerequisiteSchema }, coverage: coverageSchema }) as ReturnType<typeof object> & { allOf?: DeclarationSchema[] };
suiteSchema.properties.environmentVariables = { type: "object", propertyNames: { type: "string", pattern: "^[A-Z_][A-Z0-9_]*$" }, additionalProperties: environmentVariableSchema };
suiteSchema.properties.crossOwnerPlacement = { enum: ["repository", "suite-owner"] };
suiteSchema.required = suiteSchema.required.filter((field) => field !== "environmentVariables");
const gateSuiteSchema = object({ suite: text, variants: stringList });
const gateSchema = object({ id: { type: "string", pattern: "^[a-z][a-z0-9-]*$" },
  scopeOwners: { type: "array", minItems: 1, uniqueItems: true, items: ownerRef },
  requiredSuites: { type: "array", minItems: 1, items: gateSuiteSchema },
  requiredCapabilities: { type: "array", uniqueItems: true, items: { enum: ["inventory", "imports", "quality", "discovery", "results", "coverage"] } },
  policy: object({ allowSkip: { type: "boolean" }, allowFlaky: { type: "boolean" }, allowQuarantine: { type: "boolean" } }) });
const reviewSchema = object({ required: { type: "boolean" }, reviewer: nullableText, reviewedAt: { anyOf: [text, { type: "null" }] }, scope: nullableText });
const requirementSchema = {
  ...object({ id: { type: "string", pattern: "^[A-Z][A-Z0-9._-]*$" }, owner: ownerRef,
    description: text, critical: { type: "boolean" }, variants: stringList, review: reviewSchema }),
  allOf: [{ if: { properties: { critical: { const: true } }, required: ["critical"] },
    then: { properties: { variants: { type: "array", minItems: 1 } } } }],
};
const quarantineSchema = object({ suite: text, caseId: nullableText, variant: text, reason: text,
  maintainer: text, issue: text, expiresAt: { type: "string", format: "date-time" } });
const deviationSchema = object({ ruleId: { type: "string", pattern: "^[A-Z][A-Z0-9-]*-[0-9]{3}$" }, path: text,
  reason: text, maintainer: text, issue: text, expiresAt: { type: "string", format: "date-time" } });
const vitestPolicySchema = object({ scope: { const: "all-managed-vitest" },
  execution: object({ pool: { const: "forks" }, isolate: { const: true }, fileParallelism: { const: true }, sequenceConcurrent: { const: false } }),
  nestedAnalysis: object({ matlasCheckMaxWorkers: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER } }) });
const testingBudgetSchema = object({ reserveCpu: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
  reserveMiB: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, workerMiB: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER } });
const executionPolicySchema = object({ environmentProof: { enum: ["none", "project", "module"] },
  maxWorkers: { anyOf: [{ type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }, { type: "null" }] },
  maxConcurrency: { anyOf: [{ type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }, { type: "null" }] },
  budget: { anyOf: [testingBudgetSchema, { type: "null" }] } });
suiteSchema.properties.executionPolicy = { anyOf: [executionPolicySchema, { type: "null" }] };
suiteSchema.allOf = [
  { if: { properties: { runner: { const: "external" } }, required: ["runner"] },
    then: { properties: { executionPolicy: { const: null } } } },
  { if: { properties: { runner: { enum: ["node-test", "playwright"] }, executionPolicy: { type: "object" } }, required: ["runner", "executionPolicy"] },
    then: { properties: { executionPolicy: { properties: { environmentProof: { const: "none" }, maxConcurrency: { const: null } } } } } },
];

const testingSystemBaseSchema = object({
  apiVersion: { enum: ["monoatlas.testing-system/v1", "monoatlas.testing-system/v2", "monoatlas.testing-system/v3"] },
  convention: { const: "owner-mirror/v1" }, vitestPolicy: { anyOf: [vitestPolicySchema, { type: "null" }] },
  owners: { type: "array", items: ownerSchema }, suites: { type: "array", items: suiteSchema },
  gates: { type: "array", items: gateSchema }, requirements: { type: "array", items: requirementSchema },
  quarantine: { type: "array", items: quarantineSchema }, deviations: { type: "array", items: deviationSchema },
});
testingSystemBaseSchema.required = testingSystemBaseSchema.required.filter((field) => field !== "vitestPolicy");

/** Complete v1-v3 testing-system schema, including version and runner-specific requirements. */
export const testingSystemConfigSchema: DeclarationSchema = {
  ...testingSystemBaseSchema,
  allOf: [
    { if: { properties: { apiVersion: { const: "monoatlas.testing-system/v1" } }, required: ["apiVersion"] },
      then: { not: { required: ["vitestPolicy"] }, properties: { suites: { items: { not: { required: ["executionPolicy"] } } } } } },
    { if: { properties: { apiVersion: { const: "monoatlas.testing-system/v2" } }, required: ["apiVersion"] },
      then: { required: ["vitestPolicy"], properties: { suites: { items: { not: { required: ["executionPolicy"] } } } } } },
    { if: { properties: { apiVersion: { const: "monoatlas.testing-system/v3" } }, required: ["apiVersion"] },
      then: { required: ["vitestPolicy"], properties: { suites: { items: { required: ["executionPolicy"] } } } } },
    { if: { properties: { apiVersion: { const: "monoatlas.testing-system/v3" }, vitestPolicy: { type: "null" } }, required: ["apiVersion", "vitestPolicy"] },
      then: { properties: { suites: { items: { allOf: [
        { if: { properties: { runner: { const: "vitest" } }, required: ["runner"] }, then: { properties: { executionPolicy: { const: null } } } },
      ] } } } } },
  ],
};
