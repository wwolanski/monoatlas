import type { DeclarationSchema } from "#src/features/architecture/domain/declaration-validation.types.js";
import type { ExplicitArchitectureIssue } from "#src/features/architecture/domain/model.types.js";
const isMapping = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const typeMatches = (value: unknown, type: string) => type === "null" ? value === null
  : type === "array" ? Array.isArray(value)
    : type === "object" ? value !== null && typeof value === "object" && !Array.isArray(value)
      : type === "integer" ? Number.isInteger(value) : typeof value === type;

type Issue = (code: string, message: string, at?: string) => void;
type Matches = (candidate: DeclarationSchema) => boolean;

function validateAlternatives(schema: DeclarationSchema, value: unknown, field: string, issue: Issue, matches: Matches) {
  if (schema.not && matches(schema.not)) issue("not", "This declaration is reserved or incompatible with the selected contract.");
  if (schema.anyOf && !schema.anyOf.some(matches)) {
    const candidates = schema.anyOf.filter((candidate) => candidate.type && [candidate.type].flat().some((type) => typeMatches(value, type)));
    const branch = candidates.find((candidate) => value && typeof value === "object" &&
      Object.entries(candidate.properties ?? {}).some(([key, property]) => Object.hasOwn(property, "const") && (value as Record<string, unknown>)[key] === property.const)) ?? candidates[0];
    if (branch) return validateDeclarations(branch, value, field);
    issue("anyOf", "Declaration does not match an allowed shape.");
  }
  const issues = schema.oneOf && schema.oneOf.filter(matches).length !== 1 ? [
    { field: field || "configuration", code: "oneOf", message: "Declaration must match exactly one allowed shape.",
      hint: "Declare the complete versioned contract; inactive declarations use explicit null. Configuration readers never fill missing choices." },
  ] : [];
  for (const child of schema.allOf ?? []) issues.push(...validateDeclarations(child, value, field));
  if (schema.if) issues.push(...validateDeclarations(matches(schema.if) ? schema.then ?? {} : schema.else ?? {}, value, field));
  return issues;
}

function validateScalar(schema: DeclarationSchema, value: unknown, issue: Issue) {
  if (typeof value === "string") {
    if (schema.minLength && Array.from(value).length < schema.minLength) issue("minLength", "A non-empty string is required.");
    if (schema.pattern && !new RegExp(schema.pattern, "u").test(value)) issue("pattern", `Value must match ${schema.pattern}.`);
  }
  if (typeof value !== "number") return;
  if (!Number.isFinite(value)) issue("type", "A finite number is required.");
  if (schema.minimum !== undefined && value < schema.minimum) issue("minimum", `Value must be at least ${schema.minimum}.`);
  if (schema.maximum !== undefined && value > schema.maximum) issue("maximum", `Value must be at most ${schema.maximum}.`);
}

function validateArray(schema: DeclarationSchema, value: unknown[], field: string) {
  const issues: ExplicitArchitectureIssue[] = [];
  if (schema.minItems !== undefined && value.length < schema.minItems) issues.push({ field: field || "configuration", code: "minItems", message: `Declare at least ${schema.minItems} item(s).`, hint: "Declare the complete versioned contract; inactive declarations use explicit null. Configuration readers never fill missing choices." });
  if (schema.uniqueItems && new Set(value.map((item) => JSON.stringify(item))).size !== value.length) issues.push({ field: field || "configuration", code: "uniqueItems", message: "Duplicate declarations are not allowed.", hint: "Declare the complete versioned contract; inactive declarations use explicit null. Configuration readers never fill missing choices." });
  if (schema.items) value.forEach((item, index) => issues.push(...validateDeclarations(schema.items!, item, `${field}.${index}`)));
  return issues;
}

function validateMapping(schema: DeclarationSchema, value: Record<string, unknown>, field: string, issue: Issue) {
  const issues: ExplicitArchitectureIssue[] = [];
  if (schema.minProperties !== undefined && Object.keys(value).length < schema.minProperties) issue("minProperties", "The mapping must contain a declaration.");
  if (schema.maxProperties !== undefined && Object.keys(value).length > schema.maxProperties) issue("maxProperties", `Declare at most ${schema.maxProperties} entries.`);
  for (const key of schema.required ?? []) if (!Object.hasOwn(value, key) || value[key] === undefined) issue("required", "Required declaration is missing.", field ? `${field}.${key}` : key);
  for (const [key, entry] of Object.entries(value)) {
    const childField = field ? `${field}.${key}` : key;
    if (schema.propertyNames) issues.push(...validateDeclarations(schema.propertyNames, key, childField));
    const property = schema.properties && Object.hasOwn(schema.properties, key) ? schema.properties[key] : null;
    const patterns = Object.entries(schema.patternProperties ?? {}).filter(([pattern]) => new RegExp(pattern, "u").test(key));
    if (property) issues.push(...validateDeclarations(property, entry, childField));
    for (const [, patternSchema] of patterns) issues.push(...validateDeclarations(patternSchema, entry, childField));
    if (!property && !patterns.length && schema.additionalProperties === false) issue("additionalProperties", "Unknown declaration.", childField);
    else if (!property && !patterns.length && isMapping(schema.additionalProperties)) issues.push(...validateDeclarations(schema.additionalProperties, entry, childField));
  }
  return issues;
}

/** Pure structural validation of the declaration-schema vocabulary used by the catalog.
 * No compilation, mutation, coercion, defaults, formats or external references.
 */
export function validateDeclarations(schema: DeclarationSchema, value: unknown, field = ""): ExplicitArchitectureIssue[] {
  const issues: ExplicitArchitectureIssue[] = [];
  const issue = (code: string, message: string, at = field) => issues.push({ field: at || "configuration", code, message,
    hint: "Declare the complete versioned contract; inactive declarations use explicit null. Configuration readers never fill missing choices." });
  const matches = (candidate: DeclarationSchema) => validateDeclarations(candidate, value, field).length === 0;
  if (schema.type && !(typeof schema.type === "string" ? [schema.type] : schema.type).some((type) => typeMatches(value, type))) {
    issue("type", `Expected ${[schema.type].flat().join(" or ")}.`); return issues;
  }
  if (Object.hasOwn(schema, "const") && value !== schema.const) issue(/Version|version/.test(field) ? "unsupported-version" : "const", `Expected ${JSON.stringify(schema.const)}.`);
  if (schema.enum && !schema.enum.includes(value)) issue("enum", `Choose one of ${schema.enum.map((entry) => JSON.stringify(entry)).join(", ")}.`);
  issues.push(...validateAlternatives(schema, value, field, issue, matches));
  validateScalar(schema, value, issue);
  if (Array.isArray(value)) issues.push(...validateArray(schema, value, field));
  if (isMapping(value)) issues.push(...validateMapping(schema, value, field, issue));
  return issues;
}
