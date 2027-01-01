import { httpRuntimeOptionsSchema, validateHttpRuntimeOptions } from "#src/features/architecture/domain/http-runtime-options.js";
import type { FastifyArchitectureConfig, ServerArchitectureConfig } from "#src/features/architecture/domain/repository-model.types.js";
import type { RepositoryModelIssue } from "#src/features/architecture/domain/repository-model.types.js";

interface JsonSchema {
  properties?: Record<string, object>;
  required?: string[];
  [keyword: string]: unknown;
}

const object = (properties: Record<string, object>): JsonSchema & { properties: Record<string, object>; required: string[] } => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const text = { type: "string", minLength: 1 };
export const responseContentTypeSchema = { type: ["string", "null"], pattern: "^(?:\\*/\\*|[a-zA-Z0-9!#$&^_.+-]+/[a-zA-Z0-9!#$&^_.+-]+)$" };
const responses = (minimum: number, maximum: number): JsonSchema => ({ type: "array", uniqueItems: true, items: object({
  status: { type: "integer", minimum, maximum }, contentType: responseContentTypeSchema,
}) });

/** Local transport policy. No API contract identity or reader defaults. */
export const fastifyConfigSchema = object({
  version: { const: 1 }, registration: { enum: ["explicit", "autoload"] },
  entry: object({ file: text, export: text }),
  options: httpRuntimeOptionsSchema,
  modules: { type: "object", additionalProperties: text },
  autoloadEntries: { type: "array", uniqueItems: true, items: text },
  routes: { type: "array", items: object({ file: text, kind: { enum: ["technical", "business"] },
    method: { enum: ["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS", "PATCH", "TRACE", "ALL"] },
    url: { type: "string", pattern: "^/" }, body: { type: "boolean" }, query: { type: "boolean" },
    success: responses(200, 399), errors: responses(400, 599),
  }) },
});
fastifyConfigSchema.properties.routeCoverage = object({
  paths: { type: "array", minItems: 1, uniqueItems: true, items: text },
});
fastifyConfigSchema.properties.openapi = object({
  file: text,
  prefix: { type: "string", pattern: "^(?:/(?:[^/:*{}]+(?:/[^/:*{}]+)*)?)?$" },
  operations: { type: "array", minItems: 1, uniqueItems: true, items: object({
    method: { enum: ["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS", "PATCH", "TRACE"] },
    url: { type: "string", pattern: "^/" },
    file: text,
    kind: { enum: ["technical", "business"] },
  }) },
});
fastifyConfigSchema.properties.openapiEvidence = object({
  file: text,
  fingerprint: text,
  limitations: { type: "array", items: object({
    method: { enum: ["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS", "PATCH", "TRACE"] },
    url: { type: "string", pattern: "^/" },
    reason: text,
  }) },
  importedRoutes: { type: "array", items: object({
    method: { enum: ["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS", "PATCH", "TRACE"] },
    url: { type: "string", pattern: "^/" },
    file: text,
    kind: { enum: ["technical", "business"] },
  }) },
});

/** Recover authored routes without saving the checker's OpenAPI projection. */
interface ProjectedFastify {
  routes?: readonly unknown[];
  openapiEvidence?: { importedRoutes?: readonly unknown[] };
}

export function authoredFastifyDeclaration<T extends ProjectedFastify>({ openapiEvidence, ...declaration }: T): Omit<T, "openapiEvidence"> {
  if (!Array.isArray(openapiEvidence?.importedRoutes)) return declaration;
  const identity = (route: unknown) => {
    const { method, url, file, kind } = route as Record<string, unknown>;
    return JSON.stringify([method, url, file, kind]);
  };
  if (!Array.isArray(declaration.routes)) throw new TypeError("Expected projected Fastify routes.");
  const imported = new Set(openapiEvidence.importedRoutes.map(identity));
  return { ...declaration, routes: declaration.routes.filter((route) => !imported.has(identity(route))) };
}

const relative = (value: string, glob = false) => typeof value === "string" && value.length > 0 &&
  !/[\\:]/.test(value) && (glob || !/[*?{}\u005B\u005D]/.test(value)) &&
  value.split("/").every((part) => part && part !== "." && part !== ".." && !part.startsWith(".") && !["node_modules", "dist", "coverage"].includes(part));

export function validateFastifyConfig(architecture: ServerArchitectureConfig, units: readonly string[]): RepositoryModelIssue[] {
  const config = architecture.fastify;
  if (!config) return [];
  const issues = validateHttpRuntimeOptions(config.options);
  const issue = (field: string, message: string) => issues.push({ field: `architecture.fastify.${field}`, code: "invalid-fastify-policy", message, hint: "Update the Fastify declaration to satisfy the server architecture contract." });
  const validateRoutePolicies = () => {
    const keys = new Set();
    for (const [index, route] of config.routes.entries()) {
      if (!relative(route.file)) issue(`routes.${index}.file`, "Route files must be normalized application-relative source paths.");
      if (!route.file.startsWith(`${architecture.directories.source}/`)) issue(`routes.${index}.file`, "A route declaration must belong to this application's source tree.");
      const key = `${route.method}:${route.url}`;
      if (keys.has(key)) issue(`routes.${index}`, "Declare each method/full URL policy once; duplicate implementation routes are checked separately.");
      keys.add(key);
      for (const group of ["success", "errors"] as const) {
        const responses = new Set();
        for (const response of route[group]) {
          const responseKey = `${response.status}:${response.contentType}`;
          if (responses.has(responseKey)) issue(`routes.${index}.${group}`, "Response status and content type must be unique within this route policy.");
          responses.add(responseKey);
        }
      }
    }
  };
  if (!relative(config.entry.file) || !config.entry.file.startsWith(`${architecture.directories.source}/`) || !/\.[cm]?[jt]s$/.test(config.entry.file)) issue("entry.file", "Declare a concrete application-relative source file for the app factory.");
  if (!/^(?:default|[A-Za-z_$][\w$]*)$/.test(config.entry.export)) issue("entry.export", "Declare the exported app factory name.");
  const exportEntry = config.options.openapiExport?.entry;
  if (exportEntry && (!relative(exportEntry.file) || !exportEntry.file.startsWith(`${architecture.directories.source}/`) ||
      !/\.[cm]?[jt]s$/.test(exportEntry.file) || /\.d\.[cm]?ts$/.test(exportEntry.file))) {
    issue("options.openapiExport.entry.file", "Declare a concrete application-relative source file for the OpenAPI exporter.");
  }
  for (const [unit, file] of Object.entries(config.modules)) {
    if (!units.includes(unit)) issue(`modules.${unit}`, "Registration must belong to a declared business module.");
    if (!relative(file)) issue(`modules.${unit}`, "Use a normalized application-relative registration file.");
    if (units.includes(unit) && file !== `${architecture.directories.units}/${unit}/register-http.ts`) {
      issue(`modules.${unit}`, "Register the module through its reserved register-http.ts entry.");
    }
  }
  for (const [index, file] of config.autoloadEntries.entries()) if (!relative(file, true)) issue(`autoloadEntries.${index}`, "Discovery entries must stay inside the application.");
  if (config.registration === "explicit" && config.autoloadEntries.length) issue("autoloadEntries", "Explicit registration does not declare autoload entries.");
  if (config.registration === "autoload" && !config.autoloadEntries.length) issue("autoloadEntries", "Autoload requires explicit discovery entries for the tool graph.");
  for (const [index, scopePath] of (config.routeCoverage?.paths ?? []).entries()) {
    const source = architecture.directories.source;
    if (!relative(scopePath) || scopePath !== source && !scopePath.startsWith(`${source}/`)) {
      issue(`routeCoverage.paths.${index}`, "Use an application-relative file or directory within the source tree.");
    }
  }
  const mappedOperations = new Set();
  for (const [index, operation] of (config.openapi?.operations ?? []).entries()) {
    const key = `${operation.method}:${operation.url}`;
    if (mappedOperations.has(key)) issue(`openapi.operations.${index}`, "Map each OpenAPI operation exactly once.");
    mappedOperations.add(key);
    if (!relative(operation.file) || !operation.file.startsWith(`${architecture.directories.source}/`)) {
      issue(`openapi.operations.${index}.file`, `Declare a normalized application-relative source file under ${architecture.directories.source}/.`);
    }
    if (typeof operation.url !== "string" || !operation.url.startsWith("/") || operation.url.includes("*")) {
      issue(`openapi.operations.${index}.url`, "Use the complete normalized Fastify route URL for this OpenAPI operation.");
    }
  }
  if (config.openapi && (typeof config.openapi.prefix !== "string" || config.openapi.prefix !== "" &&
      (!config.openapi.prefix.startsWith("/") || config.openapi.prefix.endsWith("/") || /[:*{}]/.test(config.openapi.prefix)))) {
    issue("openapi.prefix", "Declare an explicit absolute route prefix without a trailing slash or dynamic segments.");
  }
  validateRoutePolicies();
  const publication = config.options?.openapiPublication;
  if (publication && config.routes.some(({ method, url, kind, file }) =>
    method === "GET" && url === publication.route && (kind !== "technical" || file !== config.entry.file))) {
    issue("options.openapiPublication.route", "Choose a URL distinct from other GET routes. The publication route policy belongs to the declared factory.");
  }
  return issues;
}

/** Fastify exposes HEAD for each generated GET unless the seed explicitly disables it. */
export function fastifySeedRoutes(routes: FastifyArchitectureConfig["routes"], exposeHeadRoutes = true): FastifyArchitectureConfig["routes"] {
  if (!exposeHeadRoutes) return routes;
  return [...routes, ...routes.filter(({ method }) => method === "GET").map((route) => ({
    ...route, method: "HEAD" as const, body: false, success: [], errors: [],
  }))];
}
