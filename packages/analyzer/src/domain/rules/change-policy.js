import { canonicalJson } from "#src/domain/architecture/canonical-json.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { collectRuleDefinitions, validateRuleConfiguration } from "#src/domain/rules/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/domain/rules/registry/message-registry.js";

export function comparePolicyControls(before, after) {
  validateRuleConfiguration(lintMessageRegistry, before.rules);
  validateRuleConfiguration(lintMessageRegistry, after.rules);
  const changes = [];
  const defaults = new Map(collectRuleDefinitions(lintMessageRegistry).flatMap(({ definition }) =>
    [definition.code, ...definition.executors.map((executor) => executor.rule)].filter(Boolean)
      .map((id) => [id, definition.defaultSeverity])));
  const rank = { info: 0, warning: 1, error: 2 };
  for (const id of [...new Set([...Object.keys(before.rules), ...Object.keys(after.rules)])].sort()) {
    const left = getRuleControl(before.rules, id);
    const right = getRuleControl(after.rules, id);
    if (canonicalJson(left) === canonicalJson(right)) continue;
    const reasons = [];
    if (left.enabled && !right.enabled) reasons.push("rule-disabled");
    const leftSeverity = left.severity ?? defaults.get(id);
    const rightSeverity = right.severity ?? defaults.get(id);
    if (rank[rightSeverity] < rank[leftSeverity]) reasons.push("severity-lowered");
    if (right.exceptions.some((entry) => !left.exceptions.includes(entry))) reasons.push("exceptions-expanded");
    changes.push({ field: `rules.${id}`, before: left, after: right, weakening: reasons.length ? "yes" : "review", reasons });
  }
  if (canonicalJson(before.ignores) !== canonicalJson(after.ignores)) {
    const added = after.ignores.filter((entry) => !before.ignores.includes(entry));
    changes.push({ field: "ignores", before: before.ignores, after: after.ignores, weakening: added.length ? "yes" : "review", reasons: added.length ? ["ignored-scope-expanded"] : [] });
  }
  for (const provider of ["eslint", "typecheck", "knip"]) {
    const left = before.tools[provider].enabled;
    const right = after.tools[provider].enabled;
    if (left !== right) changes.push({ field: `tools.${provider}.enabled`, before: left, after: right,
      weakening: left && !right ? "yes" : "no", reasons: left && !right ? ["provider-disabled"] : [] });
  }
  return changes;
}

