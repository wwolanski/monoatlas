import { httpDecisionIdByField } from "#src/features/architecture/domain/architecture-choice-ids.js";
import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import type { ArchitectureJsonSchema } from "#src/features/architecture/domain/model.js";
import type { FastifyRuntimeOptions, RepositoryModelIssue } from "#src/features/architecture/domain/repository-model.js";

const object = (properties: Record<string, object>, required = Object.keys(properties)) => ({ type: "object", additionalProperties: false, required, properties });
const nullable = (schema: object) => ({ anyOf: [schema, { type: "null" }] });
const positiveInteger = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const boolean = { type: "boolean" };
const envKey = { type: "string", pattern: "^[A-Za-z_][A-Za-z0-9_]*$" };
const corsOrigin = { anyOf: [
  object({ value: { type: "string", pattern: "^https?://[^/\\s?#]+$" } }),
  object({ env: envKey }),
] };
const multipartLimits = ["fileSize", "files", "fields", "parts", "fieldSize", "fieldNameSize"];

type OptionSource<K extends HttpRuntimeOptionId = HttpRuntimeOptionId> =
  Omit<HttpRuntimeOptionDefinition<K>, "checks" | "ruleIds" | "support"> & {
    checks: Record<string, string[]>;
    requiresTrue?: Record<string, string>;
  };
const options: { [K in HttpRuntimeOptionId]: OptionSource<K> } = {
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

const optionIds = Object.keys(options) as HttpRuntimeOptionId[];
export const httpRuntimeOptionsSchema = object(Object.fromEntries(Object.entries(options).map(([id, definition]) => [id, definition.schema])));
export const httpRuntimeOptionRuleIds = Object.freeze(Object.values(options).flatMap(({ checks }) => Object.keys(checks)));

function describeOption(id: HttpRuntimeOptionId, { checks, requiresTrue, ...definition }: OptionSource): HttpRuntimeOptionDefinition {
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

export function getHttpRuntimeOptionChecks(
  selected: FastifyRuntimeOptions | undefined,
): { ruleId: string; activation: string; parameters: { [k: string]: unknown; }; }[] {
  return optionIds.flatMap((option) => {
    const { checks, requiresTrue } = options[option];
    const value = selected?.[option];
    if (!value) return [];
    const values = typeof value === "boolean" ? {} : value as Record<string, unknown>;
    const activation = option === "rateLimit" ? "rate-limit" : `http-option:${httpDecisionIdByField[option]}`;
    return Object.entries(checks).filter(([rule]) => !requiresTrue?.[rule] || values[requiresTrue[rule]] === true)
      .map(([ruleId, fields]) => ({ ruleId, activation, parameters: Object.fromEntries(fields.map((field) => [field, values[field]])) }));
  });
}

export function getHttpRuntimeOptionsDefinition(): HttpRuntimeOptionsDefinition {
  return structuredClone({ version: 1, module: "http", scope: "application",
    options: Object.fromEntries(optionIds.map((id) => [id, describeOption(id, options[id])])) as HttpRuntimeOptionsDefinition["options"] });
}

/** Proposal used to enable HTTP with every nested runtime option explicitly off. */
export function getDisabledHttpRuntimeOptions(): FastifyRuntimeOptions {
  return { cors: null, rateLimit: null, helmet: false, multipart: null, jwt: null, openapiExport: null, openapiPublication: null };
}

function validOrigin(origin: string) {
  try {
    const url = new URL(origin);
    return ["http:", "https:"].includes(url.protocol) && url.origin === origin;
  } catch {
    return false;
  }
}

export function validateHttpRuntimeOptions(value: unknown, field = "architecture.fastify.options"): RepositoryModelIssue[] {
  const issues: RepositoryModelIssue[] = validateDeclarations(httpRuntimeOptionsSchema, value, field);
  if (issues.length) return issues;
  const input = value as FastifyRuntimeOptions;
  const issue = (name: string, message: string) => issues.push({ field: `${field}.${name}`, code: "invalid-http-option", message });
  for (const id of optionIds) {
    const definition = options[id];
    if (!input[id]) continue;
    for (const dependency of definition.requires ?? []) {
      if (!input[dependency]) issue(id, `Enable ${options[dependency].label} to configure ${definition.label}.`);
    }
  }
  const configured = input.cors?.origin;
  const origin = configured && "value" in configured ? configured.value : undefined;
  if (origin && !validOrigin(origin)) issue("cors.origin.value", "Use one canonical HTTP or HTTPS origin, without a path, credentials or trailing slash.");
  if (input.jwt && configured && "env" in configured && input.jwt.secretEnv === configured.env) {
    issue("jwt.secretEnv", "Use different environment keys for the JWT secret and CORS origin.");
  }
  return issues;
}

function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  return Object.keys(left).length === Object.keys(right).length &&
    Object.keys(left).every((key) => Object.hasOwn(right, key) && sameValue(Reflect.get(left, key), Reflect.get(right, key)));
}

/** Compare declarations without filesystem access or executor observations. */
export function previewHttpRuntimeOptions(before: unknown, after: unknown): HttpRuntimeOptionPreview {
  const previous = (before ?? getDisabledHttpRuntimeOptions()) as FastifyRuntimeOptions;
  const next = (after ?? getDisabledHttpRuntimeOptions()) as FastifyRuntimeOptions;
  const issues = [...validateHttpRuntimeOptions(previous, "before"), ...validateHttpRuntimeOptions(next, "after")];
  const changes: HttpRuntimeOptionPreview["changes"] = issues.length ? [] : optionIds.filter((id) => !sameValue(previous[id], next[id]))
    .map((id) => ({ id, before: previous[id], after: next[id],
      source: next[id] ? "application-declaration" : "explicitly-disabled", definition: describeOption(id, options[id]) }));
  return structuredClone({ version: 1, changes, issues });
}

export type HttpRuntimeOptionId = keyof FastifyRuntimeOptions;
export interface HttpRuntimeOptionDefinition<K extends HttpRuntimeOptionId = HttpRuntimeOptionId> {
  readonly label: string;
  readonly description: string;
  readonly schema: ArchitectureJsonSchema;
  readonly suggested: NonNullable<FastifyRuntimeOptions[K]>;
  readonly package?: string;
  readonly requires?: readonly HttpRuntimeOptionId[];
  readonly ruleIds: readonly string[];
  readonly checks: readonly { readonly rule: string; readonly parameters: readonly string[]; readonly when?: Readonly<Record<string, true>> }[];
  readonly support: {
    readonly generation: "managed" | "manual";
    readonly planning: "managed" | "manual";
    readonly evidence: "static" | "manual";
  };
}
export interface HttpRuntimeOptionsDefinition {
  readonly version: 1;
  readonly module: "http";
  readonly scope: "application";
  readonly options: { readonly [K in HttpRuntimeOptionId]: HttpRuntimeOptionDefinition<K> };
}
export interface HttpRuntimeOptionPreview {
  readonly version: 1;
  readonly changes: readonly {
    readonly id: HttpRuntimeOptionId;
    readonly before: FastifyRuntimeOptions[HttpRuntimeOptionId];
    readonly after: FastifyRuntimeOptions[HttpRuntimeOptionId];
    readonly source: "application-declaration" | "explicitly-disabled";
    readonly definition: HttpRuntimeOptionDefinition;
  }[];
  readonly issues: readonly RepositoryModelIssue[];
}
