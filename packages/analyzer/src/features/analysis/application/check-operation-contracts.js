import { operationTargets } from "#src/features/architecture/domain/operation-contracts/applications.js";
import { operationRequirements } from "#src/features/architecture/domain/operation-contracts/requirements.js";
import { evaluateYamlAnchors } from "#src/features/architecture/domain/operation-contracts/yaml.js";
import { createDiagnostic } from "#src/features/diagnostics/domain/diagnostic.js";
import { validateRuleData } from "#src/features/rules/domain/registry/inspect-rule.js";
import { architectureOperations, suppressionJustification, yamlAnchorNames } from "#src/features/rules/domain/registry/operation-contracts.js";
import { getRuleControl, isRuleExcepted } from "#src/features/rules/domain/rule-controls.js";

const definitions = { ...architectureOperations, [suppressionJustification.code]: suppressionJustification, [yamlAnchorNames.code]: yamlAnchorNames };

function diagnostic({ ruleId, control, entry }, { line, column, values, evidence }) {
  const definition = definitions[ruleId];
  validateRuleData(definition, values, "templateDataSchema");
  return createDiagnostic({
    ruleId, capability: definition.capability, certainty: definition.certainty,
    provider: { id: "monoatlas", rule: definition.executors[0].rule, version: "1" },
    severity: control.severity ?? definition.defaultSeverity,
    location: { file: entry.file, line: line ?? 1, column: column ?? 1 },
    message: definition.message.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key]),
    evidence: { ...values, ...evidence }, fix: { available: false, automatic: false },
  });
}

function selectCheck(target, selected, scope) {
  const { entry, ruleId, owner, location } = target;
  const control = getRuleControl(target.controls, ruleId);
  const workspaceId = owner.workspaceId ?? location?.workspaceId ?? "$root";
  const active = selected && (scope.full || scope.selectedWorkspaceIds.includes(workspaceId));
  const status = !active ? "not-selected" : !control.enabled ? "disabled"
    : isRuleExcepted({ [ruleId]: control }, ruleId, entry.file) ? "excepted" : "completed";
  return { ...target, control, status, workspaceId, group: operationRequirements[ruleId]?.group ?? "yaml" };
}

function evaluate(check, observation) {
  if (observation.unknown) return [observation];
  if (check.group === "yaml") return evaluateYamlAnchors(observation.facts);
  const { ruleId, entry } = check;
  return operationRequirements[ruleId].evaluate(ruleId, entry, observation.facts);
}

export function checkOperationContracts(createCollector, { root, config, projects, inventory, selected, scope }) {
  const checks = operationTargets(config.model).map((target) => selectCheck(target, selected, scope));
  const ruleId = yamlAnchorNames.code;
  for (const file of config.configurationSources?.keys() ?? []) {
    checks.push(selectCheck({ ruleId, controls: config.tooling.rules, entry: { file }, owner: { kind: "repository" } }, selected, scope));
  }
  const diagnostics = [], errors = [], unknown = [];
  const records = new Map();
  const entries = checks.filter(({ status, group }) => status === "completed" && group !== "yaml").map(({ entry }) => entry);
  const collect = createCollector({ root, config, projects, inventory, entries });
  for (const check of checks) {
    const { entry, ruleId, owner, workspaceId } = check;
    const { provider, integration, rule } = definitions[ruleId].executors[0];
    const reasons = [];
    let error;
    if (check.status === "completed") {
      try {
        for (const issue of evaluate(check, collect(check))) {
          if (!issue.unknown) diagnostics.push(diagnostic(check, issue));
          else {
            reasons.push(issue.unknown);
            unknown.push({ rule: ruleId, workspaceId, path: entry.file, reason: issue.unknown,
              ...(issue.line ? { line: issue.line, column: issue.column } : {}), ...(issue.evidence ? { evidence: issue.evidence } : {}) });
          }
        }
      } catch (failure) {
        error = { kind: "provider", message: failure.message };
        errors.push({ stage: rule, code: "provider-error", field: entry.file, message: error.message });
      }
    }
    const ran = check.status === "completed";
    // Coverage is projected by rule and path. A second operation in this file
    // must not turn a partial result into a pass for the entire file.
    const key = JSON.stringify([ruleId, entry.file]);
    const prior = records.get(key);
    if (prior?.error || (prior && !error && !reasons.length)) continue;
    if (prior?.scope.coverage === "unknown") reasons.unshift(prior.scope.description);
    records.set(key, { ruleId, owner, executor: { provider, integration, rule },
      status: error ? "failed" : check.status, ...(error ? { error } : {}),
      scope: { kind: "paths", paths: ran ? [entry.file] : [], coverage: ran && !error && !reasons.length ? "observed" : "unknown",
        description: reasons.length ? [...new Set(reasons)].join(" ") : definitions[ruleId].details[0] } });
  }
  return { diagnostics, errors, unknown, execution: [...records.values()] };
}
