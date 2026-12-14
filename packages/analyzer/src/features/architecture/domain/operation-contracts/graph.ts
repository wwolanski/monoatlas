import { repositoryPath, sourceEntry } from "#src/features/architecture/domain/operation-contracts/entry-schema.js";
import type { Location, Issue } from "#src/features/architecture/domain/operation-contracts/entry-schema.types.js";

interface Entry {
  file?: string; host?: string; applicationRoot?: string; applicationEntrypoints?: readonly string[]; artifact?: string;
}
interface Edge extends Location {
  from: string; target?: string | null; specifier?: string | null; hasValueExports?: boolean;
}
interface StyleDependency { stylesheet: string; chain?: readonly Edge[] }
interface Facts {
  host?: string;
  unknowns?: readonly { reason: string; evidence?: object }[];
  stylesheet?: StyleDependency | null;
  privateImports?: readonly { target: string; chain?: readonly Edge[] }[];
}

/** Closed declarations keep each graph walk tied to one reviewed entrypoint. */
export const graphEntrySchemas = Object.freeze({
  "BOUNDARY-067": sourceEntry({
    host: { enum: ["browser", "node"] },
  }, ["host"]),
  "BOUNDARY-069": sourceEntry({
    applicationRoot: repositoryPath,
    artifact: repositoryPath,
    applicationEntrypoints: { type: "array", uniqueItems: true, items: repositoryPath },
  }, ["applicationRoot", "applicationEntrypoints"]),
});

function unknownIssues(facts: Facts) {
  return (facts.unknowns ?? []).map(({ reason, evidence }) => ({
    unknown: reason,
    ...(evidence ? { evidence } : {}),
  }));
}

function styleIssue(entry: Entry, dependency: StyleDependency, facts: Facts) {
  const chain = dependency.chain ?? [];
  const via = chain.length < 2
    ? "a direct import"
    : chain.slice(0, -1).map(({ target, specifier }) => target ?? specifier).join(" → ");
  const mixed = chain.find(({ hasValueExports }) => hasValueExports)?.from ?? null;
  return {
    values: { entry: entry.file!, stylesheet: dependency.stylesheet, via },
    ...(chain[0]?.line ? { line: chain[0].line } : {}),
    ...(chain[0]?.column ? { column: chain[0].column } : {}),
    evidence: {
      host: facts.host,
      chain,
      ...(mixed ? { firstMixedExport: mixed } : {}),
    },
  };
}

function styleIssues(entry: Entry, facts: Facts) {
  const issues = [];
  if (facts.stylesheet) issues.push(styleIssue(entry, facts.stylesheet, facts));
  issues.push(...unknownIssues(facts));
  return issues;
}

function toolingIssues(entry: Entry, facts: Facts) {
  const issues: Issue[] = (facts.privateImports ?? []).map(({ target, chain }) => ({
    values: { tool: entry.file!, target },
    ...(chain?.[0]?.line ? { line: chain[0].line } : {}),
    ...(chain?.[0]?.column ? { column: chain[0].column } : {}),
    evidence: { applicationRoot: entry.applicationRoot, ...(entry.artifact ? { artifact: entry.artifact } : {}), chain },
  }));
  issues.push(...unknownIssues(facts));
  return issues;
}

/** Assess recognized dependency facts without parsing source or resolving paths. */
export function evaluateGraph(ruleId: string, entry: Entry, facts: Facts = {}): Issue[] {
  if (ruleId === "BOUNDARY-067") return styleIssues(entry, facts);
  if (ruleId === "BOUNDARY-069") return toolingIssues(entry, facts);
  return [];
}
