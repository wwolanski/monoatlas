import { getRuleCatalogGroup } from "#src/features/rules/domain/registry/catalog-groups.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { createRuleInspection } from "#src/features/rules/domain/registry/static-inspection.js";

const categories = {
  types: "Type declarations", architecture: "Architecture", quality: "Code quality", project: "Project setup",
  query: "TanStack Query", react: "React", relativeImports: "Relative imports", typescript: "TypeScript",
  tests: "Testing", vitest: "Vitest", zustand: "Zustand", xstate: "XState",
};
function withoutFacts(template) {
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

const entries = new Map(Object.entries(lintMessageRegistry).flatMap(([category, definitions]) =>
  Object.entries(definitions).map(([name, definition]) => [definition.code, { category, name, definition }])));

/** Registry templates normally receive diagnostic facts. A handbook has no offending file. */
export function getRuleGuide() {
  return Array.from(entries.values(), ({ category, definition }) => {
    const { code, kind, family, summary, reason, fix, defaultSeverity } = definition;
    const group = getRuleCatalogGroup(category, { code, family });
    return {
      code, category, categoryLabel: categories[category] ?? category, groupOrder: group?.order ?? 0, family, kind, summary, reason: withoutFacts(reason), severity: defaultSeverity,
      group: group?.label ?? categories[category], groupId: group?.id ?? category, fix: withoutFacts(fix),
    };
  });
}

export function getRuleInspection(code) {
  const match = entries.get(code);
  if (!match) throw new RangeError("Unknown built-in rule " + code);
  return createRuleInspection(match);
}

/** Direct design links only. A location is neither a finding nor proof of execution. */
export function getRepositoryRuleLocations(reference) {
  const links = new Map();
  function add(ruleId, path) {
    if (!links.has(ruleId)) links.set(ruleId, new Set());
    links.get(ruleId).add(path);
  }
  for (const owner of [...reference.applications, ...reference.packages, reference.system].filter(Boolean)) {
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
