import type {
  ArchitectureYamlFacts, Observation, OperationCheck, OperationCollectorFactory, OperationInput, OperationScope, OperationTarget,
  Unresolved, WorkspaceConfig, WorkspaceError, WorkspaceRecord, WorkspaceUnknown,
} from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { operationRequirements } from "#src/features/architecture/contracts.js";
import { evaluateArchitectureAliases, evaluateRepeatedArchitectureChoices, evaluateYamlAnchors, operationTargets } from "#src/features/architecture/index.js";
import { configurationSourceAt } from "#src/features/configuration/sources.js";
import { checkerCertainties, createDiagnostic } from "#src/features/diagnostics/index.js";
import { getRuleControl, isRuleExcepted } from "#src/features/rules/controls.js";
import { architectureOperations, repeatedArchitectureChoice, sharedArchitectureAlias, suppressionJustification, yamlAnchorNames } from "#src/features/rules/index.js";
import { validateRuleData } from "#src/features/rules/validation.js";

interface Finding {
  line?: number;
  column?: number;
  evidence?: object;
  values: Record<string, string>;
  unknown?: never;
}

type Diagnostic = ReturnType<typeof createDiagnostic>;

interface OperationResult {
  diagnostics: Diagnostic[];
  errors: WorkspaceError[];
  unknown: WorkspaceUnknown[];
  execution: WorkspaceRecord[];
}

const definitions: Record<string, typeof yamlAnchorNames> = {
  ...architectureOperations, [suppressionJustification.code]: suppressionJustification, [yamlAnchorNames.code]: yamlAnchorNames,
  [repeatedArchitectureChoice.code]: repeatedArchitectureChoice, [sharedArchitectureAlias.code]: sharedArchitectureAlias,
};

const targetsFor: (model: WorkspaceConfig["model"], files: readonly string[], includeEmpty?: boolean) => OperationTarget[] = operationTargets;

function diagnostic({ ruleId, control, entry }: OperationCheck, { line, column, values, evidence }: Finding): Diagnostic {
  const definition = definitions[ruleId];
  validateRuleData(definition, values, "templateDataSchema");
  const certainty = checkerCertainties.find((value) => value === definition.certainty);
  if (!certainty) throw new TypeError(`Unknown diagnostic certainty: ${definition.certainty}`);
  return createDiagnostic({
    ruleId, capability: definition.capability ?? "", certainty,
    provider: { id: "monoatlas", rule: definition.executors[0].rule, version: "1" },
    severity: control.severity ?? definition.defaultSeverity,
    location: { file: entry.file, line: line ?? 1, column: column ?? 1 },
    message: definition.message.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key]),
    evidence: { ...values, ...evidence }, fix: { available: false, automatic: false },
  });
}

function selectCheck(target: OperationTarget, selected: boolean, scope: OperationScope): OperationCheck {
  const { entry, ruleId, owner, location } = target;
  const control = getRuleControl(target.controls, ruleId);
  const workspaceId = owner.workspaceId ?? location?.workspaceId ?? "$root";
  const active = selected && (scope.full || scope.selectedWorkspaceIds.includes(workspaceId));
  const status = !active ? "not-selected" : !control.enabled ? "disabled"
    : isRuleExcepted({ [ruleId]: control }, ruleId, entry.file) ? "excepted" : "completed";
  return { ...target, control, status, workspaceId, group: operationRequirements[ruleId]?.group ?? "yaml" };
}

function evaluateConfiguration(check: OperationCheck, facts: ArchitectureYamlFacts, config: WorkspaceConfig): (Finding | Unresolved)[] {
  if (check.ruleId === sharedArchitectureAlias.code) return evaluateArchitectureAliases(facts.aliases);
  if (!config.configurationAuthored) return [{ unknown: "The v4 declaration is unavailable." }];
  return evaluateRepeatedArchitectureChoices(config.configurationAuthored, (keys) => facts.positions.has(JSON.stringify(keys)))
    .map(({ local, inherited }) => {
      const source = configurationSourceAt(inherited.source!.keys, config.configurationMounts);
      return {
        ...facts.positions.get(JSON.stringify(local.editKeys)),
        values: { declaration: local.editKeys.join("."), inherited: `${source.file}#${source.keys.join(".")}` },
        evidence: { inheritedSource: source, localKeys: local.editKeys },
      };
    });
}

function evaluate(check: OperationCheck, observation: Observation, config: WorkspaceConfig): (Finding | Unresolved)[] {
  if (observation.unknown !== undefined) return [observation];
  if (check.group === "yaml") return Array.isArray(observation.facts)
    ? evaluateYamlAnchors(observation.facts)
    : evaluateConfiguration(check, observation.facts as ArchitectureYamlFacts, config);
  const { ruleId, entry } = check;
  return operationRequirements[ruleId].evaluate(ruleId, entry, observation.facts);
}

export function checkOperationContracts(
  createCollector: OperationCollectorFactory,
  { root, config, projects, inventory, selected, scope }: OperationInput,
): OperationResult {
  const checks = targetsFor(config.model, (inventory?.files ?? []).filter((file) => !file.testOnly).map((file) => file.path), !inventory).map((target) => selectCheck(target, selected, scope));
  const yamlRules = config.configurationAuthored
    ? [yamlAnchorNames.code, repeatedArchitectureChoice.code, sharedArchitectureAlias.code] : [yamlAnchorNames.code];
  for (const file of config.configurationSources?.keys() ?? []) for (const ruleId of yamlRules) {
    checks.push(selectCheck({ ruleId, controls: config.tooling.rules, entry: { file }, owner: { kind: "repository" } }, selected, scope));
  }
  const diagnostics: Diagnostic[] = [];
  const errors: WorkspaceError[] = [];
  const unknown: WorkspaceUnknown[] = [];
  const records = new Map<string, WorkspaceRecord>();
  const entries = checks.filter(({ status, group, empty }) => status === "completed" && group !== "yaml" && !empty).map(({ entry }) => entry);
  const collect = createCollector({ root, config, projects, inventory, entries });
  for (const check of checks) {
    const { entry, ruleId, owner, workspaceId } = check;
    const { provider, integration, rule } = definitions[ruleId].executors[0];
    const reasons: string[] = [];
    let error: { kind: "provider"; message: string } | undefined;
    if (check.status === "completed" && check.empty) {
      const reason = "UI source inventory is unavailable.";
      reasons.push(reason);
      unknown.push({ rule: ruleId, workspaceId, path: entry.file, reason });
    } else if (check.status === "completed") {
      try {
        for (const issue of evaluate(check, collect(check), config)) {
          if (issue.unknown === undefined) diagnostics.push(diagnostic(check, issue));
          else {
            reasons.push(issue.unknown);
            unknown.push({ rule: ruleId, workspaceId, path: entry.file, reason: issue.unknown,
              ...(issue.line ? { line: issue.line, column: issue.column } : {}), ...(issue.evidence ? { evidence: issue.evidence } : {}) });
          }
        }
      } catch (failure) {
        const message = failure && typeof failure === "object" && "message" in failure && typeof failure.message === "string"
          ? failure.message : String(failure);
        error = { kind: "provider", message };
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
      scope: { kind: "paths", paths: ran && !check.empty ? [entry.file] : [], coverage: ran && !error && !reasons.length ? "observed" : "unknown",
        description: reasons.length ? [...new Set(reasons)].join(" ") : definitions[ruleId].details[0] } });
  }
  const uniqueDiagnostics = [...new Map(diagnostics.map((item) => [JSON.stringify([item.ruleId, item.location, item.evidence]), item])).values()];
  return { diagnostics: uniqueDiagnostics, errors, unknown, execution: [...records.values()] };
}
