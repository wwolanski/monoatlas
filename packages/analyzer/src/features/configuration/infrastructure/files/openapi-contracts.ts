import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import schemas from "@apidevtools/openapi-schemas";
import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";
import AjvDraft4 from "ajv-draft-04";
import addFormats from "ajv-formats";
import { parseDocument } from "yaml";

import { joinFastifyUrl } from "#src/features/architecture/index.js";

const MAX_SPECIFICATION_BYTES = 2 * 1024 * 1024;
const METHODS = new Set(["get", "head", "post", "put", "delete", "options", "patch", "trace"]);
const FASTIFY_METHODS = new Set([...METHODS].map((method) => method.toUpperCase()));
const validators = new Map<string, ValidateFunction>();

type Mapping = Record<string, unknown>;
const isList: (value: unknown) => value is unknown[] = Array.isArray;
type Limitation = { method: string; url: string; reason: string };
type ResponseRequirement = { status: number; contentType: string };
interface OperationMapping {
  method: string;
  url: string;
  file: string;
  kind: "business" | "technical";
}
interface OpenApiMapping {
  file: string;
  prefix?: string;
  operations: OperationMapping[];
}
function ownValue(value: unknown, key: string): unknown {
  if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
  return (value as Mapping)[key];
}


const record = (value: unknown): value is Mapping => value !== null && typeof value === "object" && !Array.isArray(value);

function invalid(file: string, message: string): never {
  throw new Error(`${file}: ${message}`);
}

function pathIsWithin(parent: string, child: string) {
  const relative = path.relative(parent, child);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function safeRelativePath(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !path.posix.isAbsolute(value) &&
    !value.includes("\\") && value.split("/").every((part) => part && part !== "." && part !== ".." &&
      !part.startsWith(".") && !["node_modules", "dist", "coverage"].includes(part));
}

function readSpecification(root: string, workspaceRoot: string, file: string) {
  if (!safeRelativePath(file) || !/\.(?:yaml|yml|json)$/i.test(file)) {
    invalid(file, "OpenAPI file must be a normalized application-relative .yaml, .yml, or .json path.");
  }
  let realRepository;
  let applicationDirectory;
  let absolute;
  try {
    realRepository = fs.realpathSync(root);
    applicationDirectory = path.resolve(realRepository, workspaceRoot);
    absolute = path.resolve(applicationDirectory, file);
    const applicationInsideRepository = applicationDirectory === realRepository || pathIsWithin(realRepository, applicationDirectory);
    if (!pathIsWithin(applicationDirectory, absolute) || !applicationInsideRepository) {
      invalid(file, "OpenAPI file must remain inside the declared application's repository workspace.");
    }
    if (fs.realpathSync(applicationDirectory) !== applicationDirectory || fs.realpathSync(absolute) !== absolute) {
      invalid(file, "OpenAPI file path must not contain symbolic links.");
    }
    const descriptor = fs.openSync(absolute, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK |
      (fs.constants.O_NOFOLLOW ?? 0));
    try {
      const stat = fs.fstatSync(descriptor);
      if (!stat.isFile()) invalid(file, "OpenAPI path must name a regular file.");
      if (stat.size > MAX_SPECIFICATION_BYTES) invalid(file, `OpenAPI file exceeds the ${MAX_SPECIFICATION_BYTES}-byte limit.`);
      const bytes = fs.readFileSync(descriptor);
      if (bytes.length > MAX_SPECIFICATION_BYTES) invalid(file, `OpenAPI file exceeds the ${MAX_SPECIFICATION_BYTES}-byte limit.`);
      return { bytes, fingerprint: `sha256:${createHash("sha256").update(bytes).digest("hex")}` };
    } finally {
      fs.closeSync(descriptor);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") invalid(file, "OpenAPI file does not exist.");
    throw error;
  }
}

function parseSpecification(source: string, file: string) {
  let document;
  let specification: unknown;
  try {
    document = parseDocument(source, { uniqueKeys: true });
    const issue = document.errors[0] ?? document.warnings[0];
    if (issue) invalid(file, `contains invalid YAML or JSON: ${issue.message}`);
    specification = document.toJS({ maxAliasCount: 1000 });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(`${file}:`)) throw error;
    invalid(file, `could not be parsed: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!record(specification)) invalid(file, "OpenAPI document must be a mapping.");
  assertSafeDocumentGraph(specification, file);
  return specification;
}

function assertSafeDocumentGraph(document: Mapping, file: string) {
  const active = new Set();
  const visited = new WeakSet();
  let nodeCount = 0;
  function visit(value: unknown, depth: number) {
    if (!record(value) && !Array.isArray(value)) return;
    if (depth > 80) invalid(file, "OpenAPI YAML nesting exceeds the 80-level limit.");
    if (active.has(value)) invalid(file, "OpenAPI YAML aliases cannot form a cycle.");
    if (visited.has(value)) return;
    if (++nodeCount > 100_000) invalid(file, "OpenAPI document exceeds the 100,000-node limit.");
    active.add(value);
    for (const [key, child] of Object.entries(value)) {
      if (key === "$dynamicRef") invalid(file, "OpenAPI $dynamicRef is unsupported; use a local JSON Pointer $ref.");
      visit(child, depth + 1);
    }
    active.delete(value);
    visited.add(value);
  }
  visit(document, 0);
}

function validatorFor(version: unknown) {
  if (typeof version !== "string") return null;
  const major = version.startsWith("3.0.") ? "3.0" : version.startsWith("3.1.") ? "3.1" : null;
  if (!major) return null;
  if (validators.has(major)) return validators.get(major);
  const Ajv = major === "3.0" ? AjvDraft4.default : Ajv2020;
  const ajv = new Ajv({ allErrors: true, strict: false, validateFormats: true });
  addFormats.default(ajv, { mode: "full" });
  const schema = major === "3.0" ? schemas.openapiV3 : structuredClone(schemas.openapiV31);
  if (major === "3.1") {
    const defs = (schema as { $defs: {
      schema: Mapping;
      components: { properties: { schemas: Mapping } };
      header: { dependentSchemas: { schema: { properties: Mapping } } };
      "media-type": { properties: Mapping };
      parameter: { properties: Mapping };
    } }).$defs;
    const schemaObject = defs.schema;
    delete schemaObject.$dynamicAnchor;
    defs.components.properties.schemas.additionalProperties = schemaObject;
    defs.header.dependentSchemas.schema.properties.schema = schemaObject;
    defs["media-type"].properties.schema = schemaObject;
    defs.parameter.properties.schema = schemaObject;
    ajv.addFormat("media-range", /^(?:\*\/\*|[A-Za-z0-9!#$&^_.+-]+\/(?:\*|[A-Za-z0-9!#$&^_.+-]+))$/);
    ajv.addFormat("uri", {
      type: "string",
      validate(value: string) {
        if (value.startsWith("#/")) return true;
        try { new URL(value); return true; } catch { return false; }
      },
    });
  }
  const validate = ajv.compile(schema);
  validators.set(major, validate);
  return validate;
}

function jsonPointerValue(document: Mapping, reference: unknown, file: string) {
  if (typeof reference !== "string" || !reference.startsWith("#/")) {
    invalid(file, `external OpenAPI reference is unsupported: ${String(reference)}`);
  }
  let pointer;
  try {
    pointer = decodeURIComponent(reference.slice(1));
  } catch {
    invalid(file, `OpenAPI reference has an invalid URI escape: ${String(reference)}`);
  }
  return pointer.slice(1).split("/").reduce<unknown>((value, segment) => {
    const key = segment.replaceAll("~1", "/").replaceAll("~0", "~");
    return ownValue(value, key);
  }, document);
}

function validateReferences(value: unknown, document: Mapping, file: string, visited = new WeakSet<object>()) {
  if (!record(value) && !Array.isArray(value)) return;
  if (visited.has(value)) return;
  visited.add(value);
  if (record(value) && Object.hasOwn(value, "$ref")) {
    const target = jsonPointerValue(document, value.$ref, file);
    if (target === undefined) invalid(file, `OpenAPI reference does not resolve: ${String(value.$ref)}`);
  }
  if (Object.hasOwn(value, "$dynamicRef")) invalid(file, "OpenAPI $dynamicRef is unsupported; use a local JSON Pointer $ref.");
  for (const item of Object.values(value)) validateReferences(item, document, file, visited);
}

function dereference(document: Mapping, value: unknown, file: string, label: string) {
  const seen = new Set();
  let resolved = value;
  while (record(resolved) && Object.hasOwn(resolved, "$ref")) {
    const reference = resolved.$ref;
    if (seen.has(reference)) invalid(file, `${label} uses a circular OpenAPI reference: ${String(reference)}`);
    seen.add(reference);
    resolved = jsonPointerValue(document, reference, file);
    if (!record(resolved)) invalid(file, `${label} reference must resolve to an object: ${String(reference)}`);
  }
  if (!record(resolved)) invalid(file, `${label} must be a mapping.`);
  return resolved;
}

function toFastifyPath(openApiPath: string, file: string) {
  if (typeof openApiPath !== "string" || !openApiPath.startsWith("/")) invalid(file, "OpenAPI paths must begin with '/'.");
  const converted = openApiPath.replace(/\{([A-Za-z_$][A-Za-z0-9_$]*)\}/g, ":$1");
  if (converted.includes("{") || converted.includes("}") || converted.includes("*")) {
    invalid(file, `OpenAPI path cannot be represented as a supported Fastify route: ${openApiPath}`);
  }
  return converted;
}

function responseRequirements(document: Mapping, operation: Mapping, method: string, url: string, file: string, limitations: Limitation[]) {
  const result: { success: ResponseRequirement[]; errors: ResponseRequirement[] } = { success: [], errors: [] };
  for (const [statusKey, rawResponse] of Object.entries(operation.responses ?? {})) {
    const group = /^[23]\d\d$/.test(statusKey) ? "success"
      : /^[45]\d\d$/.test(statusKey) ? "errors" : null;
    if (!group) {
      limitations.push({ method, url, reason: `Response status '${statusKey}' cannot be represented as an exact MonoAtlas response requirement.` });
      continue;
    }
    if (statusKey === "204" || statusKey === "304") {
      limitations.push({ method, url, reason: `Response ${statusKey} is defined as bodyless by HTTP and is not an exact content-schema requirement.` });
      continue;
    }
    const response = dereference(document, rawResponse, file, `Response ${statusKey}`);
    if (!record(response.content) || Object.keys(response.content).length === 0) {
      limitations.push({ method, url, reason: `Response ${statusKey} has no content schema declaration.` });
      continue;
    }
    for (const contentType of Object.keys(response.content)) {
      if (!/^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/.test(contentType)) {
        limitations.push({ method, url, reason: `Response ${statusKey} content type '${contentType}' is outside the exact MIME types supported by MonoAtlas.` });
        continue;
      }
      result[group].push({ status: Number(statusKey), contentType });
    }
  }
  return result;
}

function operationRequirements(document: Mapping, pathItem: Mapping, operation: Mapping, method: string, url: string, file: string, limitations: Limitation[]) {
  const pathParameters = dereference(document, pathItem, file, "Path item").parameters ?? [];
  const operationParameters = operation.parameters ?? [];
  if (!isList(pathParameters) || !isList(operationParameters)) invalid(file, "Parameters must be arrays.");
  const parameters = new Map<string, Mapping>();
  for (const rawParameter of [...pathParameters, ...operationParameters]) {
    const parameter = dereference(document, rawParameter, file, "Parameter");
    parameters.set(`${String(parameter.in)}:${String(parameter.name)}`, parameter);
  }
  const pathNames = [...url.matchAll(/:([A-Za-z_$][A-Za-z0-9_$]*)/g)].map((match) => match[1]);
  const declaredPathNames = new Set([...parameters.values()].filter(({ in: location }) => location === "path")
    .map(({ name }) => name));
  if (pathNames.some((name) => !declaredPathNames.has(name))) {
    invalid(file, `${method} ${url} has a path parameter that is not declared in OpenAPI parameters.`);
  }
  const responses = responseRequirements(document, operation, method, url, file, limitations);
  return {
    body: Object.hasOwn(operation, "requestBody"),
    query: [...parameters.values()].some(({ in: location }) => location === "query"),
    ...responses,
  };
}

function operationKey(method: string, url: string) {
  return `${method}:${url}`;
}

function importOpenApiRoutes({ openapi, manualRoutes, root, workspaceRoot }: {
  openapi: OpenApiMapping;
  manualRoutes: readonly unknown[];
  root: string;
  workspaceRoot: string;
}) {
  const { file, prefix = "", operations: mappings } = openapi;
  const source = readSpecification(root, workspaceRoot, file);
  const document = parseSpecification(source.bytes.toString("utf8"), file);
  const version = document.openapi;
  const validate = validatorFor(version);
  if (!validate || typeof version !== "string") invalid(file, "OpenAPI versions 3.0.x and 3.1.x are supported.");
  if (!validate(document)) {
    const first = validate.errors?.slice(0, 4).map(({ instancePath, message }) => `${instancePath || "/"} ${message}`).join("; ");
    invalid(file, `does not satisfy the official OpenAPI ${version.startsWith("3.0.") ? "3.0" : "3.1"} schema${first ? `: ${first}` : "."}`);
  }
  validateReferences(document, document, file);
  if (!record(document.paths)) invalid(file, "OpenAPI document must declare a paths mapping.");

  const mappingByKey = new Map<string, OperationMapping>();
  for (const mapping of mappings) {
    const key = operationKey(mapping.method, mapping.url);
    if (mappingByKey.has(key)) invalid(file, `operation mapping is duplicated for ${key}.`);
    mappingByKey.set(key, mapping);
  }

  const routes = [];
  const limitations: Limitation[] = [];
  const observed = new Set();
  for (const [openApiPath, rawPathItem] of Object.entries(document.paths)) {
    const pathItem = dereference(document, rawPathItem, file, `Path ${openApiPath}`);
    const url = joinFastifyUrl(prefix, toFastifyPath(openApiPath, file));
    for (const [openApiMethod, operation] of Object.entries(pathItem)) {
      if (!METHODS.has(openApiMethod)) continue;
      if (!record(operation)) invalid(file, "Operation must be a mapping.");
      const method = openApiMethod.toUpperCase();
      if (!FASTIFY_METHODS.has(method)) invalid(file, `OpenAPI method '${method}' is unsupported by MonoAtlas Fastify contracts.`);
      const key = operationKey(method, url);
      const mapping = mappingByKey.get(key);
      if (!mapping) invalid(file, `add an explicit source mapping for OpenAPI operation ${method} ${openApiPath}.`);
      observed.add(key);
      const requirements = operationRequirements(document, pathItem, operation, method, url, file, limitations);
      routes.push({ file: mapping.file, kind: mapping.kind, method, url, ...requirements });
    }
  }
  for (const key of mappingByKey.keys()) if (!observed.has(key)) invalid(file, `source mapping does not match an OpenAPI operation: ${key}.`);

  const manualKeys = new Set(manualRoutes.filter(record).map(({ method, url }) => operationKey(String(method), String(url))));
  for (const route of routes) {
    const key = operationKey(route.method, route.url);
    if (manualKeys.has(key)) invalid(file, `OpenAPI operation ${key} is also declared in architecture.fastify.routes.`);
  }
  return {
    routes,
    evidence: {
      file,
      fingerprint: source.fingerprint,
      limitations,
      importedRoutes: routes.map(({ method, url, file: sourceFile, kind }) => ({ method, url, file: sourceFile, kind })),
    },
  };
}

/** Load OpenAPI-derived route policy from local application files without network access. */
export function resolveOpenApiContracts<T>(parsed: T, root: string): T {
  if (!record(parsed) || !record(parsed.applications)) return parsed;
  for (const [applicationId, application] of Object.entries(parsed.applications)) {
    if (!record(application) || !record(application.architecture)) continue;
    const fastify = application.architecture.fastify;
    if (!record(fastify)) continue;
    if (Object.hasOwn(fastify, "openapiEvidence")) {
      invalid(record(fastify.openapi) && typeof fastify.openapi.file === "string" ? fastify.openapi.file : "architecture.fastify", "openapiEvidence is read-only and cannot be authored in repository configuration.");
    }
    if (!fastify?.openapi) continue;
    const openapi = fastify.openapi;
    if (!record(openapi)) invalid("architecture.fastify.openapi", "must be a complete mapping with file, prefix, and operations.");
    if (typeof openapi.file !== "string" || openapi.file.length === 0) invalid("architecture.fastify.openapi.file", "declare an application-relative OpenAPI file.");
    if (typeof root !== "string" || root.length === 0) invalid(openapi.file, "repository root is required to load the local OpenAPI file.");
    const workspace = ownValue(parsed.workspaces, String(application.workspaceId));
    const workspaceRoot = ownValue(workspace, "root");
    if (typeof workspaceRoot !== "string") invalid(openapi.file, `application '${applicationId}' workspace root is missing from MonoAtlas configuration.`);
    if (!isList(openapi.operations)) invalid(openapi.file, "declare explicit file and kind mappings for OpenAPI operations.");
    if (openapi.prefix !== undefined && (typeof openapi.prefix !== "string" ||
        openapi.prefix !== "" && (!openapi.prefix.startsWith("/") || openapi.prefix.endsWith("/") || /[:*{}]/.test(openapi.prefix)))) {
      invalid(openapi.file, "OpenAPI prefix must be an explicit absolute route prefix without a trailing slash or dynamic segments.");
    }
    const source = ownValue(application.architecture.directories, "source");
    const operations: OperationMapping[] = [];
    for (const [index, mapping] of openapi.operations.entries()) {
      if (!record(mapping)) invalid(openapi.file, `operations.${index} must be a complete source mapping.`);
      if (typeof mapping.method !== "string" || !FASTIFY_METHODS.has(mapping.method)) invalid(openapi.file, `operations.${index}.method must be a supported uppercase HTTP method.`);
      if (!safeRelativePath(mapping.file) || !mapping.file.startsWith(`${String(source)}/`)) {
        invalid(openapi.file, `operations.${index}.file must name a normalized file under ${String(source)}/.`);
      }
      if (mapping.kind !== "business" && mapping.kind !== "technical") {
        invalid(openapi.file, `operations.${index}.kind must be business or technical.`);
      }
      operations.push({ method: mapping.method, url: String(mapping.url), file: mapping.file, kind: mapping.kind });
    }
    const manualRoutes = fastify.routes ?? [];
    if (!isList(manualRoutes)) invalid(openapi.file, "Fastify routes must be an array.");
    const imported = importOpenApiRoutes({
      openapi: { file: openapi.file, prefix: openapi.prefix, operations }, manualRoutes, root, workspaceRoot,
    });
    fastify.routes = [...manualRoutes, ...imported.routes];
    fastify.openapiEvidence = imported.evidence;
  }
  return parsed;
}
