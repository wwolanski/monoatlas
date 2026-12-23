import path from "node:path";

import { FILE_LINES_RULE_ID } from "#src/features/analysis/domain/provider-rules.js";
import { codeFileInventory, fileLineCount } from "#src/features/analysis/infrastructure/checks/file-lines.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { getRuleControl } from "#src/features/rules/controls.js";

const DEFAULT_MAX_LINES = 999;

export function checkFileLines({
  root = process.cwd(),
  ignores = [],
  ruleControls = {},
  repositoryRoot = root,
  files: selectedFiles,
  respectGitignore,
  onEvidence,
}: {
  root?: string; ignores?: readonly string[]; ruleControls?: object;
  repositoryRoot?: string; files?: readonly string[]; respectGitignore?: boolean; onEvidence?: (paths: string[]) => void;
} = {}): ReturnType<typeof createDiagnostic>[] {
  const absoluteRoot = path.resolve(root);
  const control = getRuleControl(ruleControls, FILE_LINES_RULE_ID);
  if (!control.enabled) return [];
  for (const key of Object.keys(control.options)) {
    if (key !== "maxLines") {
      throw new TypeError(
        `rules.${FILE_LINES_RULE_ID}.options has unknown key "${key}"`,
      );
    }
  }
  const maxLines = control.options?.maxLines ?? DEFAULT_MAX_LINES;
  if (typeof maxLines !== "number" || !Number.isInteger(maxLines) || maxLines < 1) {
    throw new TypeError(
      `rules.${FILE_LINES_RULE_ID}.options.maxLines must be a positive integer`,
    );
  }
  const severity = control.severity ?? "warning";
  const repository = path.resolve(repositoryRoot);
  const { files, excludedTestDirectories } = codeFileInventory(repository, absoluteRoot, ignores, selectedFiles, respectGitignore);
  const observed: string[] = [];

  const findings = files.flatMap(({ absolute, relative }) => {
    if (
      !isRuleEnabled(ruleControls, FILE_LINES_RULE_ID, relative, {
        root: repository,
      })
    ) {
      return [];
    }
    const lines = fileLineCount(absolute);
    observed.push(relative);
    if (lines <= maxLines) return [];
    return [
      createDiagnostic({
        ruleId: FILE_LINES_RULE_ID,
        capability: "code.file.lines",
        provider: { id: "monoatlas", rule: "file-lines", version: "1" },
        severity,
        certainty: "heuristic",
        location: { file: relative, line: 1, column: 1 },
        measured: { value: lines, unit: "lines", warningThreshold: maxLines },
        message:
          `File ${relative} has ${lines} lines (configured limit: ${maxLines}). ` +
          "Assess whether this file has multiple independent responsibilities. Split it only if doing so improves cohesion or maintainability. " +
          "If the file has one cohesive responsibility, keep it together and document a QUALITY-001 exception for this path.",
        evidence: { excludedTestDirectories },
        fix: { available: false, automatic: false },
      }),
    ];
  });
  onEvidence?.(observed);
  return findings;
}
