import { httpDecisionIdByField } from "#src/features/architecture/domain/architecture-choice-ids.js";
import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";

const object = (properties, required = Object.keys(properties)) => ({ type: "object", additionalProperties: false, required, properties });
const nullable = (schema) => ({ anyOf: [schema, { type: "null" }] });
const positiveInteger = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const boolean = { type: "boolean" };
const envKey = { type: "string", pattern: "^[A-Za-z_][A-Za-z0-9_]*$" };
const corsOrigin = { anyOf: [
  object({ value: { type: "string", pattern: "^https?://[^/\\s?#]+$" } }),
  object({ env: envKey }),
] };
const multipartLimits = ["fileSize", "files", "fields", "parts", "fieldSize", "fieldNameSize"];

const options = {
  cors: {
    label: "CORS", description: "Allow browser requests from a declared origin.", package: "@fastify/cors",
    schema: nullable(object({ origin: corsOrigin, credentials: boolean, rejectInvalidOrigin: boolean })),
    suggested: { origin: { env: "CORS_ORIGIN" }, credentials: false, rejectInvalidOrigin: true },
    checks: { "HTTP-016": [], "HTTP-017": ["origin"], "HTTP-018": ["credentials"], "HTTP-019": ["rejectInvalidOrigin"] },
    requiresTrue: { "HTTP-019": "rejectInvalidOrigin" },
  },
  rateLimit: {
    label: "Rate limit", description: "Limit the number of requests within a window measured in milliseconds.", package: "@fastify/rate-limit",
    schema: nullable(object({ max: positiveInteger, timeWindowMs: positiveInteger })),
    suggested: { max: 100, timeWindowMs: 60_000 },
    checks: { "HTTP-013": [], "HTTP-014": ["max"], "HTTP-015": ["timeWindowMs"] },
  },
  helmet: {
    label: "Security headers", description: "Register the supported default Helmet headers.", package: "@fastify/helmet",
    schema: boolean, suggested: true, checks: { "HTTP-020": [], "HTTP-029": [] },
  },
  multipart: {
    label: "Multipart", description: "Accept multipart requests using explicit limits.", package: "@fastify/multipart",
    schema: nullable(object({ ...Object.fromEntries(multipartLimits.map((name) => [name, positiveInteger])), throwFileSizeLimit: boolean })),
    suggested: { fileSize: 1_048_576, files: 1, fields: 10, parts: 11, fieldSize: 16_384, fieldNameSize: 100, throwFileSizeLimit: true },
    checks: {
      "HTTP-021": [], "HTTP-022": ["fileSize"], "HTTP-023": ["files"], "HTTP-024": ["fields"], "HTTP-025": ["parts"],
      "HTTP-026": ["fieldSize"], "HTTP-027": ["fieldNameSize"], "HTTP-028": ["throwFileSizeLimit"],
    },
  },
  jwt: {
    label: "JWT verification", description: "Verify JWTs using a named environment setting.", package: "@fastify/jwt",
    schema: nullable(object({ secretEnv: envKey })), suggested: { secretEnv: "JWT_SECRET" },
    checks: { "HTTP-030": [], "HTTP-031": ["secretEnv"] },
  },
  openapiExport: {
    label: "OpenAPI export", description: "Write an OpenAPI JSON artifact from the registered routes.", package: "@fastify/swagger",
    schema: nullable(object({
      artifact: { type: "string", pattern: "^(?:openapi\\.json|dist/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\\.json)$" },
      entry: object({
        file: { type: "string", minLength: 1 },
        export: { type: "string", pattern: "^[A-Za-z_$][\\w$]*$" },
      }),
    }, ["artifact"])),
    suggested: { artifact: "dist/openapi.json" }, checks: { "HTTP-032": ["artifact"] },
  },
  openapiPublication: {
    label: "OpenAPI publication", description: "Serve the generated OpenAPI document on an explicit route.",
    schema: nullable(object({ route: { type: "string", pattern: "^/(?:[A-Za-z0-9_-][A-Za-z0-9_.~-]*(?:/[A-Za-z0-9_-][A-Za-z0-9_.~-]*)*)?$" } })),
    suggested: { route: "/openapi.json" }, requires: ["openapiExport"], checks: { "HTTP-033": ["route"] },
  },
};

export const httpRuntimeOptionsSchema = object(Object.fromEntries(Object.entries(options).map(([id, definition]) => [id, definition.schema])));
export const httpRuntimeOptionRuleIds = Object.freeze(Object.values(options).flatMap(({ checks }) => Object.keys(checks)));

function describeOption(id, { checks, requiresTrue, ...definition }) {
  return {
    ...definition,
    ruleIds: Object.keys(checks),
    checks: Object.entries(checks).map(([rule, parameters]) => ({ rule, parameters,
      ...(requiresTrue?.[rule] ? { when: { [requiresTrue[rule]]: true } } : {}),
    })),
    support: {
      generation: "managed",
      planning: id === "openapiExport" ? "manual" : "managed",
      evidence: Object.keys(checks).length ? "static" : "manual",
    },
  };
}

export function getHttpRuntimeOptionChecks(selected) {
  return Object.entries(options).flatMap(([option, { checks, requiresTrue }]) => {
    const value = selected?.[option];
    if (!value) return [];
    const activation = option === "rateLimit" ? "rate-limit" : `http-option:${httpDecisionIdByField[option]}`;
    return Object.entries(checks).filter(([rule]) => !requiresTrue?.[rule] || value[requiresTrue[rule]] === true)
      .map(([ruleId, fields]) => ({ ruleId, activation, parameters: Object.fromEntries(fields.map((field) => [field, value[field]])) }));
  });
}

export function getHttpRuntimeOptionsDefinition() {
  return structuredClone({ version: 1, module: "http", scope: "application",
    options: Object.fromEntries(Object.entries(options).map(([id, definition]) => [id, describeOption(id, definition)])) });
}

/** Proposal used to enable HTTP with every nested runtime option explicitly off. */
export function getDisabledHttpRuntimeOptions() {
  return Object.fromEntries(Object.entries(options).map(([id, definition]) => [id, definition.schema.type === "boolean" ? false : null]));
}

function validOrigin(origin) {
  try {
    const url = new URL(origin);
    return ["http:", "https:"].includes(url.protocol) && url.origin === origin;
  } catch {
    return false;
  }
}

export function validateHttpRuntimeOptions(input, field = "architecture.fastify.options") {
  const issues = validateDeclarations(httpRuntimeOptionsSchema, input, field);
  if (issues.length) return issues;
  const issue = (name, message) => issues.push({ field: `${field}.${name}`, code: "invalid-http-option", message });
  for (const [id, definition] of Object.entries(options)) {
    if (!input[id]) continue;
    for (const dependency of definition.requires ?? []) {
      if (!input[dependency]) issue(id, `Enable ${options[dependency].label} to configure ${definition.label}.`);
    }
  }
  const origin = input.cors?.origin.value;
  if (origin && !validOrigin(origin)) issue("cors.origin.value", "Use one canonical HTTP or HTTPS origin, without a path, credentials or trailing slash.");
  if (input.jwt && input.jwt.secretEnv === input.cors?.origin.env) {
    issue("jwt.secretEnv", "Use different environment keys for the JWT secret and CORS origin.");
  }
  return issues;
}

function sameValue(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  return Object.keys(left).length === Object.keys(right).length &&
    Object.keys(left).every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
}

/** Compare declarations without filesystem access or executor observations. */
export function previewHttpRuntimeOptions(before, after) {
  const previous = before ?? getDisabledHttpRuntimeOptions();
  const next = after ?? getDisabledHttpRuntimeOptions();
  const issues = [...validateHttpRuntimeOptions(previous, "before"), ...validateHttpRuntimeOptions(next, "after")];
  const changes = issues.length ? [] : Object.entries(options).filter(([id]) => !sameValue(previous[id], next[id]))
    .map(([id, definition]) => ({ id, before: previous[id], after: next[id],
      source: next[id] ? "application-declaration" : "explicitly-disabled", definition: describeOption(id, definition) }));
  return structuredClone({ version: 1, changes, issues });
}
