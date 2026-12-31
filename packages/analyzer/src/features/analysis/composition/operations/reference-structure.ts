import path from "node:path";

import type { ReferenceSettings } from "#src/features/analysis/application/ports/out/types/structure-checks-port.js";
import { ignored, inspectReferenceStructure } from "#src/features/analysis/infrastructure/checks/reference-structure.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { observeRepositorySelection } from "#src/features/repository/selection.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { isUntouchedOptionalSeedCommentTemplate } from "#src/features/seed/index.js";

type Inspection = Parameters<typeof inspectReferenceStructure>[0];
type Finding = Parameters<Inspection["report"]>[0];

const RULE_IDS = ["STRUCTURE-003", "STRUCTURE-004", "STRUCTURE-005", "STRUCTURE-006", "STRUCTURE-007", "STRUCTURE-014", "DEAD-006", "PLACEMENT-003"];

export function checkReferenceStructure(config: ReferenceSettings & { respectGitignore?: boolean } = {}, { onEvidence }: { onEvidence?: (evidence: {
  paths: string[]; coverage: string; markerAudit?: { paths: string[]; coverage: string };
  starterAudit?: { paths: string[]; coverage: string };
}) => void } = {}): ReturnType<typeof createDiagnostic>[] {
  const {
    root = process.cwd(),
    architecture = null,
    paths = {},
    testing = {},
    ignores = [],
    rules = {},
  } = config;
  if (architecture === null || architecture === undefined) return [];

  const absoluteRoot = path.resolve(root);
  const controls = Object.fromEntries(RULE_IDS.map((ruleId) => [ruleId, getRuleControl(rules, ruleId)]));
  for (const [ruleId, control] of Object.entries(controls)) {
    if (Object.keys(control.options).length > 0) throw new TypeError(`rules.${ruleId}.options does not accept options`);
  }
  if (RULE_IDS.every((ruleId) => !controls[ruleId].enabled)) return [];

  const diagnostics: ReturnType<typeof createDiagnostic>[] = [];
  const observedPaths = new Set<string>();
  const isEnabled = (ruleId: string, relative: string) => controls[ruleId]?.enabled && isRuleEnabled(rules, ruleId, relative, { root: absoluteRoot });
  const observe = (relative: string) => {
    if (typeof relative === "string" && !ignored(relative, ignores) && RULE_IDS.some((ruleId) => isEnabled(ruleId, relative))) {
      observedPaths.add(relative);
    }
  };
  const reportedSymlinks = new Set<string>();
  const report = ({ ruleId, relative, message, evidence }: Finding) => {
    if (!ruleId || ignored(relative, ignores) || !isEnabled(ruleId, relative)) return;
    observe(relative);
    diagnostics.push(createDiagnostic({
      ruleId,
      capability: ruleId === "PLACEMENT-003" ? "repository.placement.assets" : "repository.structure.reference",
      provider: { id: "monoatlas", rule: ruleId === "STRUCTURE-003" ? "repository-symlink" : "reference-structure", version: "2" },
      severity: controls[ruleId].severity ?? (["STRUCTURE-014", "DEAD-006"].includes(ruleId) ? "warning" : "error"),
      certainty: "deterministic",
      location: { file: relative },
      message,
      evidence,
      fix: { available: false, automatic: false },
    }));
  };
  const reportSymlink = (relative: string) => {
    if (reportedSymlinks.has(relative)) return;
    reportedSymlinks.add(relative);
    report({
      ruleId: "STRUCTURE-003",
      relative,
      message: 'Path "' + relative + '" is a symbolic link. MonoAtlas checks the entry itself and does not follow links; replace it with a real file or directory inside this repository.',
      evidence: { path: relative, kind: "symbolic-link" },
    });
  };

  const selection = config.respectGitignore !== false ? observeRepositorySelection(absoluteRoot, { respectGitignore: true }) : undefined;
  inspectReferenceStructure({ architecture, paths, testing, ignores, rules, root: absoluteRoot,
    observe, report, reportSymlink, isEnabled, selection, isUntouchedTemplate: isUntouchedOptionalSeedCommentTemplate });
  const markerAuditUnavailable = controls["STRUCTURE-014"].enabled && selection?.status !== "git";
  const starterAuditUnavailable = controls["DEAD-006"].enabled && selection?.status !== "git";
  const pathsObserved = [...observedPaths].sort();
  onEvidence?.({ paths: pathsObserved, coverage: pathsObserved.length ? "observed" : "unknown",
    ...(controls["STRUCTURE-014"].enabled ? { markerAudit: { paths: pathsObserved, coverage: markerAuditUnavailable ? "unknown" : pathsObserved.length ? "observed" : "unknown" } } : {}),
    ...(controls["DEAD-006"].enabled ? { starterAudit: { paths: pathsObserved, coverage: starterAuditUnavailable ? "unknown" : pathsObserved.length ? "observed" : "unknown" } } : {}) });
  return diagnostics;
}
