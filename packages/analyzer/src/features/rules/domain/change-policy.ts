import { canonicalJson } from "#src/features/architecture/primitives.js";
import { collectRuleDefinitions, validateRuleConfiguration } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import type { RuleDefinition } from "#src/features/rules/domain/registry/model.types.js";
import { getRuleControl } from "#src/features/rules/domain/rule-controls.js";

type Controls = Readonly<Record<string, unknown>>;
interface Policy {
  rules: Controls;
  ignores: readonly string[];
  tools: Record<"eslint" | "typecheck" | "knip", { enabled: boolean }>;
}
interface ControlChange {
  field: string;
  before: unknown;
  after: unknown;
  weakening: "yes" | "no" | "review";
  reasons: string[];
}

// Static change planning cannot execute extensions to discover their registry.
// Validate built-ins fully and leave syntactically public custom IDs to the
// merged registry validation performed before execution.
function validateStaticControls(rules: Controls) {
  const definitions = collectRuleDefinitions<RuleDefinition>(lintMessageRegistry);
  const builtinPrefixes = new Set(definitions.map(({ definition }) => definition.code.replace(/-\d+$/, "")));
  const knownControls = Object.fromEntries(Object.entries(rules).filter(([id]) =>
    !/^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-\d{3}$/.test(id) ||
    builtinPrefixes.has(id.replace(/-\d+$/, ""))));
  validateRuleConfiguration(lintMessageRegistry, knownControls);
}

export function comparePolicyControls(before: Policy, after: Policy): ControlChange[] {
  validateStaticControls(before.rules);
  validateStaticControls(after.rules);
  const changes: ControlChange[] = [];
  const defaults = new Map(collectRuleDefinitions<RuleDefinition>(lintMessageRegistry).map(({ definition }) =>
    [definition.code, definition.defaultSeverity]));
  const rank = { info: 0, warning: 1, error: 2 };
  for (const id of [...new Set([...Object.keys(before.rules), ...Object.keys(after.rules)])].sort()) {
    const left = getRuleControl(before.rules, id);
    const right = getRuleControl(after.rules, id);
    if (canonicalJson(left) === canonicalJson(right)) continue;
    const reasons = [];
    if (left.enabled && !right.enabled) reasons.push("rule-disabled");
    const leftSeverity = left.severity ?? defaults.get(id);
    const rightSeverity = right.severity ?? defaults.get(id);
    if (leftSeverity && rightSeverity && rank[rightSeverity] < rank[leftSeverity]) reasons.push("severity-lowered");
    if (right.exceptions.some((entry) => !left.exceptions.includes(entry))) reasons.push("exceptions-expanded");
    changes.push({ field: `rules.${id}`, before: left, after: right, weakening: reasons.length ? "yes" : "review", reasons });
  }
  if (canonicalJson(before.ignores) !== canonicalJson(after.ignores)) {
    const added = after.ignores.filter((entry) => !before.ignores.includes(entry));
    changes.push({ field: "ignores", before: before.ignores, after: after.ignores, weakening: added.length ? "yes" : "review", reasons: added.length ? ["ignored-scope-expanded"] : [] });
  }
  for (const provider of ["eslint", "typecheck", "knip"] as const) {
    const left = before.tools[provider].enabled;
    const right = after.tools[provider].enabled;
    if (left !== right) changes.push({ field: `tools.${provider}.enabled`, before: left, after: right,
      weakening: left && !right ? "yes" : "no", reasons: left && !right ? ["provider-disabled"] : [] });
  }
  return changes;
}

