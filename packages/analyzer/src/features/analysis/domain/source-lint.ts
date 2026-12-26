import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import type { SourceLintApplication, SourceMeasurement } from "#src/features/analysis/domain/source-lint.types.js";
import { isSourceLintExecutor } from "#src/features/architecture/contracts.js";
import { isRuleExcepted } from "#src/features/rules/controls.js";
import type { RuleRegistry } from "#src/features/rules/index.js";

/** A deliberate exclusion with its own record does not invalidate other package lint evidence. */
export function hasUnknownLintCoverage(entry: ExecutionRecord): boolean {
  if (entry.status === "unknown") return true;
  if (isSourceLintExecutor(entry.executor) && ["disabled", "excepted", "not-applicable"].includes(entry.status)) return false;
  return entry.scope.coverage === "unknown";
}

export function sourceLintSelection(application: SourceLintApplication, file: string,
  project: { project: string | null; verbatimModuleSyntax?: boolean; reason?: { message: string } | null } | undefined):
    | { status: "selected"; severity: "warn" | "error" }
    | { status: "not-applicable" | "disabled" | "excepted" | "unknown"; description: string } {
  const { ruleId, controls } = application;
  if (ruleId === "IMPORT-003" && project?.verbatimModuleSyntax === false) {
    return { status: "not-applicable", description: "The owner project does not enable verbatimModuleSyntax." } as const;
  }
  if (!controls.enabled) return { status: "disabled", description: "Disabled by the owner rule control." } as const;
  if (isRuleExcepted({ [ruleId]: controls }, ruleId, file)) {
    return { status: "excepted", description: "A path exception excludes this file." } as const;
  }
  if (project && !project.project) {
    return { status: "unknown", description: project.reason?.message ?? "No unambiguous owner TypeScript project." } as const;
  }
  return { status: "selected", severity: controls.severity === "error" ? "error" : "warn" } as const;
}

export function sourceLintMessage(definition: RuleRegistry[string][string], original: string, measurement?: SourceMeasurement): string {
  const message = [definition.summary, definition.reason, definition.fix].join(" ");
  if (!measurement) return message;
  if ("limitation" in measurement) return [original, measurement.limitation, message].join(" ");
  return `${definition.summary} Measured ${measurement.value}, maximum ${measurement.max}. ${definition.reason} ${definition.fix}`;
}

export function matchesSourceFinding(ruleId: string, facts: {
  directExport?: boolean; globalRequest?: boolean; forwardedType?: boolean; missingAwait: boolean; assertionToAny: boolean;
}): boolean {
  if (ruleId === "API-026") return facts.directExport === true;
  if (ruleId === "QUALITY-007") return facts.globalRequest === true;
  if (ruleId === "REACT-040") return !facts.forwardedType;
  if (ruleId === "TYPESCRIPT-009") return facts.missingAwait;
  if (ruleId === "TYPESCRIPT-011") return !facts.assertionToAny;
  return true;
}
