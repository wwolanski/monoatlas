import type { TestingSystemModel } from "#src/features/architecture/index.js";
import { getRuleControl, isRuleExcepted } from "#src/features/rules/controls.js";
import { testingOperations } from "#src/features/testing/application/ports/in/operations-port.js";

export type EvidenceFinding = {
  ruleId: string;
  suiteId?: string;
  owner?: string | null;
  path?: string | null;
  file?: string | null;
  location?: {file?: string};
  status?: string;
  passed?: boolean | null;
  enabled?: boolean;
  excepted?: boolean;
  severity?: string;
  controlPath?: string;
}
interface ProjectionInput {
  findings?: readonly EvidenceFinding[];
  system: Pick<TestingSystemModel, "suites" | "owners">;
  rules?: object;
  applications?: readonly {id: string; rules?: object}[];
}

const evidenceRuleIds = new Set(testingOperations.flatMap(({ ruleIds }) => ruleIds));

/** Controls govern diagnostics; they never manufacture the proof required by a gate. */
export function projectTestingEvidenceFindings({ findings = [], system, rules = {}, applications = [] }: ProjectionInput): {findings: EvidenceFinding[]; diagnostics: EvidenceFinding[]} {
  const controlled = findings.map((finding) => {
    if (!evidenceRuleIds.has(finding.ruleId)) return finding;
    const file = finding.file ?? finding.path ?? finding.location?.file;
    const suite = system.suites.find(({ id }) => id === finding.suiteId);
    // Aggregate suite/requirement findings belong to a configuration declaration,
    // while per-file findings retain their actual subject path.
    const controlPath = file ?? suite?.config ?? ".monoatlas/config.yaml";
    const physicalOwner = file ? system.owners.filter(({ root }) => root === "." || file.startsWith(`${root}/`))
      .sort((left, right) => right.root.length - left.root.length)[0]?.owner : null;
    const owner = finding.owner ?? suite?.owner ?? physicalOwner;
    const application = owner?.startsWith("application:")
      ? applications.find(({ id }) => owner === `application:${id}`) : null;
    const controls = { ...rules, ...(application?.rules ?? {}) };
    const control = getRuleControl(controls, finding.ruleId);
    return { ...finding, ...(owner ? { owner } : {}), controlPath, enabled: control.enabled,
      severity: control.severity ?? "error", excepted: isRuleExcepted(controls, finding.ruleId, controlPath) };
  });
  return { findings: controlled,
    diagnostics: controlled.filter((finding) => evidenceRuleIds.has(finding.ruleId) && finding.enabled &&
      !finding.excepted && (finding.status === "violation" || finding.passed === false)) };
}
