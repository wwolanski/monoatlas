import type { Rules, RulesForPath, WorkspaceUnknown } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { evaluateWorkspaceGraphResult } from "#src/features/architecture/index.js";
import { checkerCertainties, createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { collectRuleDefinitions } from "#src/features/rules/validation.js";

const definitions = new Map(collectRuleDefinitions(lintMessageRegistry)
  .map(({ definition }) => [definition.code, definition]));

function renderTemplate(template: unknown, data: object) {
  if (typeof template !== "string") return "";
  const fields = new Map<string, unknown>(Object.entries(data));
  return template.replace(/\{\{\s*([\w]+)\s*\}\}/g, (match, key: string) => {
    const value = fields.get(key);
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
    return match;
  });
}

/** Convert workspace graph findings into controlled MonoAtlas diagnostics. */
export function checkWorkspaceGraph<Graph extends { nodes: readonly object[]; edges: readonly object[]; unknown?: (WorkspaceUnknown | ReturnType<typeof evaluateWorkspaceGraphResult>["unknown"][number])[] }>({ graph, rules = {}, rulesForPath, root = process.cwd() }: { graph: Graph; rules?: Rules; rulesForPath?: RulesForPath; root?: string }): ReturnType<typeof createDiagnostic>[] {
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
      certainty: checkerCertainties.find((value) => value === definition.certainty) ?? "static-approximation",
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
