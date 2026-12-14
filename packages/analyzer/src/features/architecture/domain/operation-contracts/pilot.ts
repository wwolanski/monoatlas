import { sourceEntry, sourceFile } from "#src/features/architecture/domain/operation-contracts/entry-schema.js";
import type { Location, Issue } from "#src/features/architecture/domain/operation-contracts/entry-schema.types.js";

interface Entry {
  file?: string; keys?: readonly string[]; writer?: string;
  mutations?: readonly string[]; operations?: readonly string[]; rules?: readonly string[];
}
interface Facts {
  file?: string;
  writes?: readonly (Location & { key: string | null })[];
  workflows?: readonly (Location & { mutation: string; nextOperation: string })[];
  production?: boolean;
  directives?: readonly (Location & { reason?: unknown; directive: string; check: string })[];
}

export const pilotEntrySchemas = Object.freeze({
  "BOUNDARY-068": sourceEntry({
    keys: { type: "array", minItems: 1, items: { type: "string", minLength: 1 } },
    writer: sourceFile,
  }, ["keys", "writer"]),
  "PLACEMENT-005": sourceEntry({
    mutations: { type: "array", minItems: 1, items: { type: "string", minLength: 1 } },
    operations: { type: "array", minItems: 1, items: { type: "string", minLength: 1 } },
  }, ["mutations", "operations"]),
  "QUALITY-003": sourceEntry({
    rules: { type: "array", minItems: 1, items: { type: "string", minLength: 1 } },
  }, ["rules"]),
});

const issue = (values: Record<string, string>, line?: number, column?: number): Issue => ({ values, ...(line ? { line } : {}), ...(column ? { column } : {}) });

function preferences(entry: Entry, facts: Facts) {
  const issues = [];
  for (const write of facts.writes ?? []) {
    if (write.key === null) {
      issues.push({ unknown: `Storage.setItem at ${facts.file}:${write.line} has a dynamic key; managed preference membership cannot be determined.`, evidence: write });
      continue;
    }
    if (!entry.keys!.includes(write.key) || facts.file === entry.writer) continue;
    issues.push(issue({ caller: facts.file!, key: write.key, writer: entry.writer! }, write.line, write.column));
  }
  return issues;
}

function workflows(_entry: Entry, facts: Facts) {
  return (facts.workflows ?? []).map((workflow) => issue({
    view: facts.file!, mutation: workflow.mutation, nextOperation: workflow.nextOperation,
  }, workflow.line, workflow.column));
}

function suppressions(_entry: Entry, facts: Facts) {
  if (!facts.production) return [];
  return (facts.directives ?? []).filter(({ reason }) => !reason).map((directive) => issue({
    directive: directive.directive, check: directive.check,
  }, directive.line, directive.column));
}

export function evaluatePilot(ruleId: string, entry: Entry, facts: Facts = {}): Issue[] {
  if (ruleId === "BOUNDARY-068") return preferences(entry, facts);
  if (ruleId === "PLACEMENT-005") return workflows(entry, facts);
  if (ruleId === "QUALITY-003") return suppressions(entry, facts);
  return [];
}
