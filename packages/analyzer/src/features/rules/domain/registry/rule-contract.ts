import type { RuleContract, RuleDefinitionInput, RuleSchema } from "#src/features/rules/domain/registry/model.types.js";

/** Public identity describes the obligation, independently of its executor. */
export const RULE_ENTRY_KINDS = Object.freeze(["rule", "project-validation"]);
export const RULE_SUBJECTS = Object.freeze([
  "dependency-edge", "export-declaration", "responsibility-location", "state-operation",
  "input-write", "external-effect", "file-presence", "directory-layout", "import-specifier",
  "package-manifest", "api-call", "type-declaration", "source-code", "project",
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

function equalContextValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!isObject(left) || !isObject(right)) return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  if (Array.isArray(left) && Array.isArray(right)) return left.length === right.length && left.every((entry, index) => equalContextValue(entry, right[index]));
  const names = Object.keys(left);
  return names.length === Object.keys(right).length && names.every((name) => Object.hasOwn(right, name) && equalContextValue(left[name], right[name]));
}

/** Small browser-safe validator for resolved context and template data (not provider options). */
export function assertRuleContext<T>(schema: RuleSchema, value: T, path = "context"): T {
  if (schema.anyOf) {
    const matches = schema.anyOf.some((candidate) => { try { assertRuleContext(candidate, value, path); return true; } catch { return false; } });
    if (!matches) throw new TypeError(`${path} does not match any allowed context type`);
  }
  const validType = (type: string) => type === "null" ? value === null : type === "array" ? Array.isArray(value) : type === "object" ? value !== null && typeof value === "object" && !Array.isArray(value) : type === "integer" ? Number.isInteger(value) : type === "number" ? Number.isFinite(value) : typeof value === type;
  if (schema.type && !(Array.isArray(schema.type) ? schema.type : [schema.type]).some(validType)) throw new TypeError(`${path} must be ${String(schema.type)}`);
  if (schema.enum && !schema.enum.some((entry) => equalContextValue(entry, value))) throw new TypeError(`${path} has an invalid value`);
  if (Object.hasOwn(schema, "const") && !equalContextValue(value, schema.const)) throw new TypeError(`${path} must equal ${JSON.stringify(schema.const)}`);
  if (typeof value === "number" && (schema.minimum !== undefined || schema.maximum !== undefined) &&
      (!Number.isFinite(value) || schema.minimum !== undefined && value < schema.minimum || schema.maximum !== undefined && value > schema.maximum)) throw new TypeError(`${path} is outside the allowed range`);
  if (typeof value === "string" && (schema.minLength !== undefined && [...value].length < schema.minLength || schema.pattern && !new RegExp(schema.pattern, "u").test(value))) throw new TypeError(`${path} has an invalid string value`);
  const items = schema.items;
  if (Array.isArray(value) && items) value.forEach((entry: unknown, index) => assertRuleContext(items, entry, `${path}.${index}`));
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const name of schema.required ?? []) if (!Object.hasOwn(value, name)) throw new TypeError(`${path}.${name} is required`);
    for (const [name, entry] of Object.entries(value)) {
      const properties = schema.properties ?? {};
      if (Object.hasOwn(properties, name)) assertRuleContext(properties[name], entry, `${path}.${name}`);
      else if (schema.additionalProperties === false) throw new TypeError(`${path}.${name} is not declared`);
      else if (typeof schema.additionalProperties === "object") assertRuleContext(schema.additionalProperties, entry, `${path}.${name}`);
    }
  }
  return value;
}

const subjects: Record<string, string> = {
  BOUNDARY: "dependency-edge", API: "export-declaration", PLACEMENT: "responsibility-location",
  STATE: "state-operation", PURITY: "input-write", STRUCTURE: "directory-layout",
  IMPORT: "import-specifier", DEPS: "package-manifest", TYPE: "type-declaration",
  TYPECHECK: "project",
  QUERY: "api-call", REACT: "api-call", VITEST: "api-call",
  ZUSTAND: "state-operation", XSTATE: "state-operation",
};

function validateContextSchema(schema: RuleSchema | undefined): void {
  const allowed = new Set(["$schema", "type", "enum", "const", "anyOf", "properties", "required", "additionalProperties", "items", "minimum", "maximum", "minLength", "pattern", "description", "title", "default"]);
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) throw new TypeError("Context schemas must be objects");
  for (const keyword of Object.keys(schema)) if (!allowed.has(keyword)) throw new TypeError(`Unsupported context schema keyword ${keyword}`);
  for (const child of [...Object.values(schema.properties ?? {}), ...(schema.anyOf ?? []), ...(Object.hasOwn(schema, "items") ? [schema.items] : []), ...(typeof schema.additionalProperties === "object" ? [schema.additionalProperties] : [])]) validateContextSchema(child);
}

function defaultFamily(code?: string) {
  return code?.split("-")[0] ?? "CUSTOM";
}

type ContractInput = Partial<Pick<RuleDefinitionInput, "code" | "kind" | "family" | "subject" | "templateDataSchema" | "parametersSchema">>;
export function normalizeRuleContract({ code, kind = code === "TYPECHECK-001" ? "project-validation" : "rule", family = defaultFamily(code), subject = subjects[family] ?? "source-code", templateDataSchema, parametersSchema }: ContractInput = {}, templates: readonly (string | null | undefined)[] = []): RuleContract {
  if (kind !== "rule" && kind !== "project-validation") throw new TypeError("Unknown rule entry kind");
  if (kind === "project-validation" && code !== "TYPECHECK-001") throw new TypeError("Only TYPECHECK-001 may declare project-validation");
  if (code === "TYPECHECK-001" && kind !== "project-validation") throw new TypeError("TYPECHECK-001 must declare project-validation");
  if (typeof family !== "string" || !/^[A-Z][A-Z0-9]*$/.test(family)) throw new TypeError("Rule family must be an uppercase identifier");
  if (!RULE_SUBJECTS.includes(subject)) throw new TypeError(`Unknown rule subject ${subject}`);
  const placeholders = [...new Set(templates.filter((value) => typeof value === "string").flatMap((value) => [...value.matchAll(/\{\{\s*([\w]+)\s*\}\}/g)].map((match) => match[1])))].sort();
  const dataSchema: RuleSchema = templateDataSchema ?? { type: "object", properties: Object.fromEntries(placeholders.map((name) => [name, { anyOf: [{ type: "string" }, { type: "number" }, { type: "boolean" }] }])), required: placeholders, additionalProperties: false };
  const contextSchema = parametersSchema ?? { type: "object", properties: {}, additionalProperties: false };
  for (const [name, schema] of [["templateDataSchema", dataSchema], ["parametersSchema", contextSchema]] as const) {
    if (!schema || schema.type !== "object" || Array.isArray(schema)) throw new TypeError(`${name} must be an object JSON Schema`);
    validateContextSchema(schema);
  }
  for (const name of placeholders) {
    if (!Object.hasOwn(dataSchema.properties ?? {}, name) || !dataSchema.required?.includes(name)) throw new TypeError(`Template placeholder ${name} must be declared and required in templateDataSchema`);
  }
  return { kind, family, subject, templateDataSchema: structuredClone(dataSchema), parametersSchema: structuredClone(contextSchema) };
}
