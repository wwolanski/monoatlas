import type {
  Rules, WorkspaceConfig, WorkspaceError, WorkspaceInventory, WorkspaceProject, WorkspaceRecord, WorkspaceScope, WorkspaceUnknown,
} from "#src/features/analysis/application/workspace-contracts.js";
import type { Owner } from "#src/features/analysis/domain/evidence-plan.js";
import { operationRequirements } from "#src/features/architecture/contracts.js";
import { evaluateYamlAnchors, operationTargets } from "#src/features/architecture/index.js";
import { checkerCertainties, createDiagnostic } from "#src/features/diagnostics/index.js";
import { getRuleControl, isRuleExcepted } from "#src/features/rules/controls.js";
import { architectureOperations, suppressionJustification, yamlAnchorNames } from "#src/features/rules/index.js";
import { validateRuleData } from "#src/features/rules/validation.js";

type Diagnostic = ReturnType<typeof createDiagnostic>;
type OperationScope = Pick<WorkspaceScope, "full" | "selectedWorkspaceIds"> | { full: true };

interface OperationEntry {
  file: string;
  [option: string]: unknown;
}

interface OperationTarget {
  entry: OperationEntry;
  ruleId: string;
  owner: Owner;
  controls: Rules;
  location?: { workspaceId?: string };
}

interface OperationCheck extends OperationTarget {
  group: string;
  workspaceId: string;
  control: ReturnType<typeof getRuleControl>;
  status: "not-selected" | "disabled" | "excepted" | "completed";
}

interface IssueLocation {
  line?: number;
  column?: number;
  evidence?: Record<string, unknown>;
}

interface Finding extends IssueLocation {
  values: Record<string, string>;
  unknown?: never;
}

interface Unresolved extends IssueLocation {
  unknown: string;
}

interface AnchorFact {
  anchor: string;
  line: number;
  column: number;
  documentIndex?: number;
}

type OperationFacts = Record<string, unknown> | AnchorFact[];
type Observation = Unresolved | { facts: OperationFacts; unknown?: never };

interface OperationInput {
  root: string;
  config: WorkspaceConfig;
  projects: WorkspaceProject[];
  inventory?: WorkspaceInventory;
  selected: boolean;
  scope: OperationScope;
}

export type OperationCollectorFactory = (
  input: Omit<OperationInput, "selected" | "scope"> & { entries: OperationEntry[] }
) => (check: OperationCheck) => Observation;

interface OperationResult {
  diagnostics: Diagnostic[];
  errors: WorkspaceError[];
  unknown: WorkspaceUnknown[];
  execution: WorkspaceRecord[];
}

const definitions: Record<string, typeof yamlAnchorNames> = {
  ...architectureOperations, [suppressionJustification.code]: suppressionJustification, [yamlAnchorNames.code]: yamlAnchorNames,
};

const targetsFor: (model: WorkspaceConfig["model"]) => OperationTarget[] = operationTargets;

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

function evaluate(check: OperationCheck, observation: Observation): (Finding | Unresolved)[] {
  if (observation.unknown !== undefined) return [observation];
  if (check.group === "yaml" && Array.isArray(observation.facts)) return evaluateYamlAnchors(observation.facts);
  const { ruleId, entry } = check;
  const evaluateRule: (id: string, source: OperationEntry, facts: OperationFacts) =>
    (Finding | Unresolved)[] = operationRequirements[ruleId].evaluate;
  return evaluateRule(ruleId, entry, observation.facts);
}

export function checkOperationContracts(
  createCollector: OperationCollectorFactory,
  { root, config, projects, inventory, selected, scope }: OperationInput,
): OperationResult {
  const checks = targetsFor(config.model).map((target) => selectCheck(target, selected, scope));
  const ruleId = yamlAnchorNames.code;
  for (const file of config.configurationSources?.keys() ?? []) {
    checks.push(selectCheck({ ruleId, controls: config.tooling.rules, entry: { file }, owner: { kind: "repository" } }, selected, scope));
  }
  const diagnostics: Diagnostic[] = [];
  const errors: WorkspaceError[] = [];
  const unknown: WorkspaceUnknown[] = [];
  const records = new Map<string, WorkspaceRecord>();
  const entries = checks.filter(({ status, group }) => status === "completed" && group !== "yaml").map(({ entry }) => entry);
  const collect = createCollector({ root, config, projects, inventory, entries });
  for (const check of checks) {
    const { entry, ruleId, owner, workspaceId } = check;
    const { provider, integration, rule } = definitions[ruleId].executors[0];
    const reasons: string[] = [];
    let error: { kind: "provider"; message: string } | undefined;
    if (check.status === "completed") {
      try {
        for (const issue of evaluate(check, collect(check))) {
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
      scope: { kind: "paths", paths: ran ? [entry.file] : [], coverage: ran && !error && !reasons.length ? "observed" : "unknown",
        description: reasons.length ? [...new Set(reasons)].join(" ") : definitions[ruleId].details[0] } });
  }
  return { diagnostics, errors, unknown, execution: [...records.values()] };
}
