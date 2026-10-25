/** Public identity describes the obligation, independently of its executor. */
export const RULE_ENTRY_KINDS = Object.freeze(["rule", "project-validation"]);
export const RULE_SUBJECTS = Object.freeze([
  "dependency-edge", "export-declaration", "responsibility-location", "state-operation",
  "input-write", "external-effect", "file-presence", "directory-layout", "import-specifier",
  "package-manifest", "api-call", "type-declaration", "source-code", "project",
]);

/** Small browser-safe validator for resolved context and template data (not provider options). */
export function assertRuleContext(schema, value, path = "context") {
  if (schema.anyOf) {
    if (schema.anyOf.some((candidate) => { try { assertRuleContext(candidate, value, path); return true; } catch { return false; } })) return value;
    throw new TypeError(`${path} does not match any allowed context type`);
  }
  const validType = (type) => type === "null" ? value === null : type === "array" ? Array.isArray(value) : type === "object" ? value !== null && typeof value === "object" && !Array.isArray(value) : type === "integer" ? Number.isInteger(value) : typeof value === type;
  if (schema.type && !(Array.isArray(schema.type) ? schema.type : [schema.type]).some(validType)) throw new TypeError(`${path} must be ${schema.type}`);
  if (schema.enum && !schema.enum.some((entry) => JSON.stringify(entry) === JSON.stringify(value))) throw new TypeError(`${path} has an invalid value`);
  if (Object.hasOwn(schema, "const") && value !== schema.const) throw new TypeError(`${path} must equal ${schema.const}`);
  if (typeof value === "number" && (schema.minimum !== undefined && value < schema.minimum || schema.maximum !== undefined && value > schema.maximum)) throw new TypeError(`${path} is outside the allowed range`);
  if (typeof value === "string" && (schema.minLength !== undefined && value.length < schema.minLength || schema.pattern && !new RegExp(schema.pattern).test(value))) throw new TypeError(`${path} has an invalid string value`);
  if (Array.isArray(value) && schema.items) value.forEach((entry, index) => assertRuleContext(schema.items, entry, `${path}.${index}`));
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const name of schema.required ?? []) if (!Object.hasOwn(value, name)) throw new TypeError(`${path}.${name} is required`);
    for (const [name, entry] of Object.entries(value)) {
      if (schema.properties?.[name]) assertRuleContext(schema.properties[name], entry, `${path}.${name}`);
      else if (schema.additionalProperties === false) throw new TypeError(`${path}.${name} is not declared`);
      else if (typeof schema.additionalProperties === "object") assertRuleContext(schema.additionalProperties, entry, `${path}.${name}`);
    }
  }
  return value;
}

const subjects = {
  BOUNDARY: "dependency-edge", API: "export-declaration", PLACEMENT: "responsibility-location",
  STATE: "state-operation", PURITY: "input-write", STRUCTURE: "directory-layout",
  IMPORT: "import-specifier", DEPS: "package-manifest", TYPE: "type-declaration",
  TYPECHECK: "project",
};

function validateContextSchema(schema) {
  const allowed = new Set(["$schema", "type", "enum", "const", "anyOf", "properties", "required", "additionalProperties", "items", "minimum", "maximum", "minLength", "pattern", "description", "title", "default"]);
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) throw new TypeError("Context schemas must be objects");
  for (const keyword of Object.keys(schema)) if (!allowed.has(keyword)) throw new TypeError(`Unsupported context schema keyword ${keyword}`);
  for (const child of [...Object.values(schema.properties ?? {}), ...(schema.anyOf ?? []), ...(schema.items ? [schema.items] : []), ...(typeof schema.additionalProperties === "object" ? [schema.additionalProperties] : [])]) validateContextSchema(child);
}

function defaultFamily(code) {
  if (!code?.startsWith("ARCH-")) return code?.split("-")[0] ?? "CUSTOM";
  const number = Number(code.slice(5));
  if ([8, 14, 17, 18, 19].includes(number)) return "API";
  if ([31, 34].includes(number)) return "PLACEMENT";
  if ([28, 30, 32].includes(number)) return "STATE";
  if ([29, 33].includes(number)) return "PURITY";
  return "BOUNDARY";
}

export function normalizeRuleContract({ code, kind = code === "TYPECHECK-001" ? "project-validation" : "rule", family = defaultFamily(code), subject = subjects[family] ?? "source-code", templateDataSchema, parametersSchema } = {}, templates = []) {
  if (!RULE_ENTRY_KINDS.includes(kind)) throw new TypeError("Unknown rule entry kind");
  if (kind === "project-validation" && code !== "TYPECHECK-001") throw new TypeError("Only TYPECHECK-001 may declare project-validation");
  if (code === "TYPECHECK-001" && kind !== "project-validation") throw new TypeError("TYPECHECK-001 must declare project-validation");
  if (typeof family !== "string" || !/^[A-Z][A-Z0-9]*$/.test(family)) throw new TypeError("Rule family must be an uppercase identifier");
  if (!RULE_SUBJECTS.includes(subject)) throw new TypeError(`Unknown rule subject ${subject}`);
  const placeholders = [...new Set(templates.filter((value) => typeof value === "string").flatMap((value) => [...value.matchAll(/\{\{\s*([\w]+)\s*\}\}/g)].map((match) => match[1])))].sort();
  const dataSchema = templateDataSchema ?? { type: "object", properties: Object.fromEntries(placeholders.map((name) => [name, { anyOf: [{ type: "string" }, { type: "number" }, { type: "boolean" }] }])), required: placeholders, additionalProperties: false };
  for (const [name, schema] of [["templateDataSchema", dataSchema], ["parametersSchema", parametersSchema ?? { type: "object", additionalProperties: true }]]) {
    if (!schema || schema.type !== "object" || Array.isArray(schema)) throw new TypeError(`${name} must be an object JSON Schema`);
    validateContextSchema(schema);
  }
  for (const name of placeholders) {
    if (!Object.hasOwn(dataSchema.properties ?? {}, name) || !dataSchema.required?.includes(name)) throw new TypeError(`Template placeholder ${name} must be declared and required in templateDataSchema`);
  }
  return { kind, family, subject, templateDataSchema: structuredClone(dataSchema), parametersSchema: structuredClone(parametersSchema ?? { type: "object", additionalProperties: true }) };
}
