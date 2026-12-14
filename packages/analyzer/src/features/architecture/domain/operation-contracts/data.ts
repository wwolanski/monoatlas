import { sourceEntry } from "#src/features/architecture/domain/operation-contracts/entry-schema.js";
import type { Location, Issue } from "#src/features/architecture/domain/operation-contracts/entry-schema.types.js";

interface Entry {
  file?: string; operation?: string; implementation?: string;
  adapter?: string; port?: string; readers?: readonly string[];
}
interface Facts extends Location {
  unknown?: string;
  evidence?: object;
  forwarded?: boolean;
  file?: string;
  findings?: readonly (Location & { resultType: string; expression: string })[];
  portMethods?: readonly string[];
  exposedMethods?: readonly (Location & { method: string })[];
}

const identifierSchema = { type: "string", pattern: "^[A-Za-z_$][\\w$]*$" };
const operationSchema = { type: "string", pattern: "^[A-Za-z_$][\\w$]*(?:\\.[A-Za-z_$][\\w$]*)*$" };

export const dataEntrySchemas = Object.freeze({
  "API-013": sourceEntry({
    operation: operationSchema,
    implementation: identifierSchema,
  }, ["operation", "implementation"]),
  "API-014": sourceEntry({
    adapter: identifierSchema,
    operation: identifierSchema,
    readers: { type: "array", minItems: 1, uniqueItems: true, items: identifierSchema },
  }, ["adapter"]),
  "API-016": sourceEntry({
    adapter: identifierSchema,
    port: identifierSchema,
  }, ["adapter", "port"]),
});

const issue = (values: Record<string, string>, facts: Location, evidence?: object): Issue => ({
  values,
  ...(facts.line ? { line: facts.line } : {}),
  ...(facts.column ? { column: facts.column } : {}),
  ...(evidence ? { evidence } : {}),
});
const unknown = (facts: Facts) => facts.unknown ? [{ unknown: facts.unknown, ...(facts.evidence ? { evidence: facts.evidence } : {}) }] : [];

function cancellation(entry: Entry, facts: Facts) {
  if (facts.unknown) return unknown(facts);
  if (facts.forwarded !== false) return [];
  return [issue({ implementation: entry.implementation!, operation: entry.operation! }, facts, facts.evidence)];
}

function response(entry: Entry, facts: Facts) {
  if (facts.unknown) return unknown(facts);
  if (facts.findings?.some(({ resultType }) => resultType === "any")) {
    return [{ unknown: `The response type of ${entry.adapter} is any. A concrete output contract could not be established.` }];
  }
  return (facts.findings ?? []).map((finding) => issue({ adapter: entry.adapter!, resultType: finding.resultType }, finding, {
    ...(entry.operation ? { operation: entry.operation } : {}),
    expression: finding.expression,
  }));
}

function projection(entry: Entry, facts: Facts) {
  const allowed = new Set(facts.portMethods);
  const findings = (facts.exposedMethods ?? []).filter(({ method }) => !allowed.has(method)).map((method) => issue({
    adapter: entry.adapter!,
    method: method.method,
    port: entry.port!,
  }, method, { file: facts.file, method: method.method }));
  return [...findings, ...unknown(facts)];
}

export function evaluateData(ruleId: string, entry: Entry, facts: Facts = {}): Issue[] {
  if (ruleId === "API-013") return cancellation(entry, facts);
  if (ruleId === "API-014") return response(entry, facts);
  if (ruleId === "API-016") return projection(entry, facts);
  return [];
}
