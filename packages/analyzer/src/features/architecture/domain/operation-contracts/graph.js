import { repositoryPath, sourceEntry } from "#src/features/architecture/domain/operation-contracts/entry-schema.js";

/** Closed declarations keep each graph walk tied to one reviewed entrypoint. */
export const entrySchemas = Object.freeze({
  "BOUNDARY-067": sourceEntry({
    host: { enum: ["browser", "node"] },
  }, ["host"]),
  "BOUNDARY-069": sourceEntry({
    applicationRoot: repositoryPath,
    artifact: repositoryPath,
    applicationEntrypoints: { type: "array", uniqueItems: true, items: repositoryPath },
  }, ["applicationRoot", "applicationEntrypoints"]),
});

function unknownIssues(facts) {
  return (facts.unknowns ?? []).map(({ reason, evidence }) => ({
    unknown: reason,
    ...(evidence ? { evidence } : {}),
  }));
}

function styleIssue(entry, dependency, facts) {
  const chain = dependency.chain ?? [];
  const via = chain.length < 2
    ? "a direct import"
    : chain.slice(0, -1).map(({ target, specifier }) => target ?? specifier).join(" → ");
  const mixed = chain.find(({ hasValueExports }) => hasValueExports)?.from ?? null;
  return {
    values: { entry: entry.file, stylesheet: dependency.stylesheet, via },
    ...(chain[0]?.line ? { line: chain[0].line } : {}),
    ...(chain[0]?.column ? { column: chain[0].column } : {}),
    evidence: {
      host: facts.host,
      chain,
      ...(mixed ? { firstMixedExport: mixed } : {}),
    },
  };
}

function styleIssues(entry, facts) {
  const issues = [];
  if (facts.stylesheet) issues.push(styleIssue(entry, facts.stylesheet, facts));
  issues.push(...unknownIssues(facts));
  return issues;
}

function toolingIssues(entry, facts) {
  const issues = (facts.privateImports ?? []).map(({ target, chain }) => ({
    values: { tool: entry.file, target },
    ...(chain?.[0]?.line ? { line: chain[0].line } : {}),
    ...(chain?.[0]?.column ? { column: chain[0].column } : {}),
    evidence: { applicationRoot: entry.applicationRoot, ...(entry.artifact ? { artifact: entry.artifact } : {}), chain },
  }));
  issues.push(...unknownIssues(facts));
  return issues;
}

/** Assess recognized dependency facts without parsing source or resolving paths. */
export function evaluate(ruleId, entry, facts = {}) {
  if (ruleId === "BOUNDARY-067") return styleIssues(entry, facts);
  if (ruleId === "BOUNDARY-069") return toolingIssues(entry, facts);
  return [];
}
