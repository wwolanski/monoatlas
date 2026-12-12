import { evaluateWorkspaceGraphResult } from "#src/domain/architecture/workspace-graph.js";
import { createDiagnostic } from "#src/domain/diagnostics/diagnostic.js";
import { collectRuleDefinitions } from "#src/domain/rules/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/domain/rules/registry/message-registry.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { isRuleEnabled } from "#src/infrastructure/repository/rule-controls.js";

const definitions = new Map(collectRuleDefinitions(lintMessageRegistry)
  .map(({ definition }) => [definition.code, definition]));

function renderTemplate(template, data) {
  return typeof template === "string" ? template.replace(/\{\{\s*([\w]+)\s*\}\}/g, (match, key) =>
    data[key] === undefined || data[key] === null ? match : String(data[key])) : "";
}

/** Convert workspace graph findings into controlled MonoAtlas diagnostics. */
export function checkWorkspaceGraph({ graph, rules = {}, rulesForPath, root = process.cwd() } = {}) {
  const evaluation = evaluateWorkspaceGraphResult(graph);
  if (graph && Array.isArray(graph.unknown)) {
    graph.unknown = [...new Map([...graph.unknown, ...evaluation.unknown].map((item) => [JSON.stringify(item), item])).values()];
  }
  return evaluation.findings.flatMap((finding) => {
    const definition = definitions.get(finding.ruleId);
    const pathRules = typeof rulesForPath === "function" ? (rulesForPath(finding.path) ?? rules) : rules;
    if (!definition || !finding.path || !isRuleEnabled(pathRules, finding.ruleId, finding.path, { root })) return [];
    const control = getRuleControl(pathRules, finding.ruleId);
    if (Object.keys(control.options).length > 0) {
      throw new TypeError(`rules.${finding.ruleId}.options does not accept options`);
    }
    const evidence = {
      path: finding.path,
      ...(finding.line ? { line: finding.line } : {}),
      ...(finding.column ? { column: finding.column } : {}),
      details: finding.details,
      ...(finding.chain ? { chain: finding.chain } : {}),
      ...(finding.steps ? { steps: finding.steps } : {}),
    };
    return [createDiagnostic({
      ruleId: finding.ruleId,
      capability: definition.capability ?? `repository.workspace-graph.${finding.ruleId.toLowerCase()}`,
      provider: { id: "monoatlas", rule: "workspace-graph", version: "2" },
      severity: control.severity ?? definition.defaultSeverity ?? "error",
      certainty: definition.certainty ?? "static-approximation",
      location: {
        file: finding.path,
        ...(finding.line ? { line: finding.line } : {}),
        ...(finding.column ? { column: finding.column } : {}),
      },
      message: `${finding.details} ${renderTemplate(definition.fix, finding)}`,
      evidence,
      fix: { available: false, automatic: false },
    })];
  });
}
