import { sourceEntry, sourceFile } from "#src/features/architecture/domain/operation-contracts/entry-schema.js";

export const entrySchemas = Object.freeze({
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

const issue = (values, line, column) => ({ values, ...(line ? { line } : {}), ...(column ? { column } : {}) });

function preferences(entry, facts) {
  const issues = [];
  for (const write of facts.writes ?? []) {
    if (write.key === null) {
      issues.push({ unknown: `Storage.setItem at ${facts.file}:${write.line} has a dynamic key; managed preference membership cannot be determined.`, evidence: write });
      continue;
    }
    if (!entry.keys.includes(write.key) || facts.file === entry.writer) continue;
    issues.push(issue({ caller: facts.file, key: write.key, writer: entry.writer }, write.line, write.column));
  }
  return issues;
}

function workflows(_entry, facts) {
  return (facts.workflows ?? []).map((workflow) => issue({
    view: facts.file, mutation: workflow.mutation, nextOperation: workflow.nextOperation,
  }, workflow.line, workflow.column));
}

function suppressions(_entry, facts) {
  if (!facts.production) return [];
  return (facts.directives ?? []).filter(({ reason }) => !reason).map((directive) => issue({
    directive: directive.directive, check: directive.check,
  }, directive.line, directive.column));
}

export function evaluate(ruleId, entry, facts = {}) {
  if (ruleId === "BOUNDARY-068") return preferences(entry, facts);
  if (ruleId === "PLACEMENT-005") return workflows(entry, facts);
  if (ruleId === "QUALITY-003") return suppressions(entry, facts);
  return [];
}
