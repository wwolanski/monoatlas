import path from "node:path";

import { ignored, inspectReferenceStructure } from "#src/features/analysis/infrastructure/checks/reference-structure.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { getRuleControl } from "#src/features/rules/controls.js";

type Inspection = Parameters<typeof inspectReferenceStructure>[0];
type Settings = Partial<Pick<Inspection, "root" | "paths" | "testing" | "ignores" | "rules">> & { architecture?: Inspection["architecture"] | null };
type Finding = Parameters<Inspection["report"]>[0];

const RULE_IDS = ["STRUCTURE-003", "STRUCTURE-004", "STRUCTURE-005", "STRUCTURE-006", "STRUCTURE-007", "PLACEMENT-003"];

export function checkReferenceStructure(config: Settings = {}, { onEvidence }: { onEvidence?: (evidence: { paths: string[]; coverage: string }) => void } = {}): ReturnType<typeof createDiagnostic>[] {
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
      severity: controls[ruleId].severity ?? "error",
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

  inspectReferenceStructure({ architecture, paths, testing, ignores, rules, root: absoluteRoot,
    observe, report, reportSymlink, isEnabled });
  onEvidence?.({ paths: [...observedPaths].sort(), coverage: observedPaths.size ? "observed" : "unknown" });
  return diagnostics;
}
