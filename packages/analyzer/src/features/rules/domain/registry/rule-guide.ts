import { getRuleCatalogGroup } from "#src/features/rules/domain/registry/catalog-groups.js";
import { ruleTargets, ruleWorkspaces } from "#src/features/rules/domain/registry/executor-routing.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import type { RuleDefinition, RuleRegistration, RuleRegistry } from "#src/features/rules/domain/registry/model.types.js";
import { createRuleInspection } from "#src/features/rules/domain/registry/static-inspection.js";
import type { RuleInspection } from "#src/features/rules/domain/registry/static-inspection.types.js";

const categories: Record<string, string> = {
  types: "Type declarations", architecture: "Architecture", quality: "Code quality", project: "Project setup",
  query: "TanStack Query", react: "React", relativeImports: "Relative imports", typescript: "TypeScript",
  tests: "Testing", vitest: "Vitest", zustand: "Zustand", xstate: "XState",
};
function withoutFacts(template: string) {
  return template
    .replaceAll(' "{{specifier}}"', "")
    .replaceAll('"{{canonicalAlias}}..."', "alias")
    .replaceAll('"{{canonicalAlias}}" ', "")
    .replaceAll(" ({{entrypoint}})", "")
    .replaceAll('"{{name}}"', "the declaration")
    .replaceAll('"{{symbol}}"', "the symbol")
    .replaceAll('"{{localName}}"', "the local name")
    .replaceAll("{{operation}}", "the declared operation")
    .replaceAll("{{resultType}}", "the expected result type")
    .replaceAll("{{port}}", "the target port")
    .replaceAll("{{dispatcher}}", "the dispatcher")
    .replaceAll("{{variant}}", "the selected variant")
    .replaceAll("{{expectedDecoder}}", "the designated decoder")
    .replaceAll("{{method}}", "the exposed method")
    .replaceAll("{{channel}}", "IPC channel")
    .replaceAll("{{view}}", "the view")
    .replaceAll("{{layer}} layer", "assigned layer")
    .replaceAll("{{layer}}", "the business layer")
    .replaceAll("{{errorType}}", "the transport error")
    .replaceAll("{{entry}}", "the entrypoint")
    .replaceAll("{{key}}", "the managed key")
    .replaceAll("{{writer}}", "the designated writer")
    .replaceAll("{{target}}", "the application module")
    .replaceAll("{{policy}}", "the policy")
    .replaceAll("{{mutation}}", "the mutation")
    .replaceAll("{{nextOperation}}", "the follow-up operation")
    .replaceAll("{{check}}", "the check")
    .replaceAll("{{exportKey}}", "the public export")
    .replaceAll("{{path}}", "the source path");
}

const registry: RuleRegistry = lintMessageRegistry;
const entries = new Map<string, RuleRegistration>(Object.entries(registry).flatMap(([category, definitions]) =>
  Object.entries(definitions).map(([name, definition]) => [definition.code, { category, name, definition }] as const)));

// These requirements are easy to conflate even though each has its own repair.
// Keep the relationship independent of which worker currently executes a rule.
const requirementGroups = [
  ["API-001", "BOUNDARY-042"],
  ["API-001", "API-025"],
  ["API-002", "API-004", "API-005", "API-024"],
  ["API-022", "API-023"],
  ["API-003", "API-020"],
  ["API-015", "API-021", "BOUNDARY-073"],
  ["BOUNDARY-007", "BOUNDARY-070", "BOUNDARY-071", "BOUNDARY-072"],
  ["BOUNDARY-024", "BOUNDARY-025"],
  ["TYPESCRIPT-001", "TYPESCRIPT-004", "TYPESCRIPT-005", "TYPESCRIPT-006", "TYPESCRIPT-007"],
  ["TYPESCRIPT-001", "TYPESCRIPT-009", "TYPESCRIPT-010"],
  ["TYPESCRIPT-003", "TYPESCRIPT-011"],
  ["QUALITY-004", "QUALITY-005"],
  ["QUALITY-006", "TYPESCRIPT-005", "TYPESCRIPT-007"],
  ["QUALITY-001", "QUALITY-011"],
  ["QUALITY-010", "QUALITY-011", "QUALITY-012"],
  ["QUALITY-013", "API-005", "API-024"],
  ["IMPORT-003", "BOUNDARY-076"],
  ["REACT-041", "REACT-042"],
  ["REACT-041", "REACT-017"],
  ["REACT-041", "REACT-022"],
  ["TYPE-001", "TYPE-003", "TYPE-004"],
  ["TYPE-002", "TYPE-006", "TYPE-007"],
  ["IMPORT-001", "IMPORT-002"],
];
const related = new Map<string, Set<string>>();
for (const group of requirementGroups) for (const code of group) {
  if (!entries.has(code)) throw new RangeError("Unknown related rule " + code);
  const links = related.get(code) ?? new Set<string>();
  for (const other of group) if (other !== code) links.add(other);
  related.set(code, links);
}

interface RuleGuideEntry extends Pick<RuleDefinition, "code" | "family" | "kind" | "summary" | "reason" | "fix"> {
  category: string;
  relatedRules: string[];
  targets: ReturnType<typeof ruleTargets>;
  possibleWorkspaces: ReturnType<typeof ruleWorkspaces>;
  categoryLabel: string;
  groupOrder: number;
  severity: RuleDefinition["defaultSeverity"];
  group: string;
  groupId: string;
}

/** Registry templates normally receive diagnostic facts. A handbook has no offending file. */
export function getRuleGuide(): RuleGuideEntry[] {
  return Array.from(entries.values(), ({ category, definition }) => {
    const { code, kind, family, summary, reason, fix, defaultSeverity } = definition;
    const group = getRuleCatalogGroup(category, { code, family });
    const targets = ruleTargets(definition);
    const relatedRules = [...related.get(code) ?? []];
    return {
      targets, relatedRules, possibleWorkspaces: ruleWorkspaces(definition, targets),
      code, category, categoryLabel: categories[category] ?? category, groupOrder: group?.order ?? 0, family, kind, summary, reason: withoutFacts(reason), severity: defaultSeverity,
      group: group?.label ?? categories[category], groupId: group?.id ?? category, fix: withoutFacts(fix),
    };
  });
}

/** Return the registered severity without materializing the handbook or inspection. */
export function getRuleDefaultSeverity(code: string): RuleDefinition["defaultSeverity"] {
  const match = entries.get(code);
  if (!match) throw new RangeError("Unknown built-in rule " + code);
  return match.definition.defaultSeverity;
}

export function getRuleInspection(code: string): RuleInspection {
  const match = entries.get(code);
  if (!match) throw new RangeError("Unknown built-in rule " + code);
  return createRuleInspection(match);
}

interface RuleLocationOwner {
  references?: readonly { nodes: readonly { rules: readonly string[]; path: string }[] }[];
  ruleApplications: readonly { applicability: string; ruleId: string; target: { paths: readonly string[] } }[];
}

interface RuleLocationReference {
  applications: readonly RuleLocationOwner[];
  packages: readonly RuleLocationOwner[];
  system?: RuleLocationOwner | null;
}

/** Direct design links only. A location is neither a finding nor proof of execution. */
export function getRepositoryRuleLocations(reference: RuleLocationReference): ReadonlyMap<string, ReadonlySet<string>> {
  const links = new Map<string, Set<string>>();
  function add(ruleId: string, path: string) {
    if (!links.has(ruleId)) links.set(ruleId, new Set());
    links.get(ruleId)?.add(path);
  }
  for (const owner of [...reference.applications, ...reference.packages, reference.system].filter((owner) => owner != null)) {
    for (const model of owner.references ?? []) {
      for (const node of model.nodes) {
        for (const id of node.rules) add(id, node.path);
      }
    }
    for (const application of owner.ruleApplications) {
      if (application.applicability !== "applicable") continue;
      for (const path of application.target.paths) add(application.ruleId, path);
    }
  }
  return links;
}
