import path from "node:path";

import type { Executor } from "#src/features/analysis/domain/evidence-plan.types.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";

export const ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE = "MONOATLAS_RECORD_ESLINT_EVIDENCE";

type FileContext = { physicalFilename?: string; filename?: string };
interface Observation {
  ruleId: string;
  executor: Executor;
  file: string | null;
  reasons: Set<string>;
  completed: boolean;
}
const observations: Observation[] = [];
const inactiveObservation = Object.freeze({
  uncertain() {},
  complete() {},
});

function relativeFilename(context: FileContext) {
  const filename = context?.physicalFilename ?? context?.filename;
  if (typeof filename !== "string" || filename.trim() === "") return null;
  return path.relative(process.cwd(), path.resolve(process.cwd(), filename))
    .split(path.sep)
    .join("/");
}

/**
 * Begin a per-file observation for a rule that has already passed its role,
 * enabled, and exception checks. The recorder is intentionally inert outside
 * the dedicated ESLint child process.
 */
export function beginRuleObservation(context: FileContext, { ruleId, executor }: { ruleId?: string; executor?: Executor } = {}): { uncertain(reason?: string): void; complete(): void } {
  if (process.env[ESLINT_EVIDENCE_ENVIRONMENT_VARIABLE] !== "1") {
    return inactiveObservation;
  }
  if (typeof ruleId !== "string" || ruleId.trim() === "") {
    throw new TypeError("Rule execution evidence requires a public rule ID.");
  }
  if (!executor || typeof executor !== "object" || Array.isArray(executor)) {
    throw new TypeError(`Rule execution evidence for ${ruleId} requires its executor identity.`);
  }

  const file = relativeFilename(context);
  const reasons = new Set<string>();
  if (file === null) reasons.add("ESLint did not provide an exact filename for this rule execution.");
  const observation = { ruleId, executor: { ...executor }, file, reasons, completed: false };
  observations.push(observation);

  return {
    uncertain(reason?: string) {
      const description = typeof reason === "string" && reason.trim()
        ? reason.trim()
        : "The rule encountered a candidate whose status could not be determined.";
      reasons.add(description);
    },
    complete() {
      observation.completed = true;
    },
  };
}

/** Drain observations accumulated in this ESLint child process. */
export function drainRuleObservations(): ExecutionRecord[] {
  const drained = observations.splice(0, observations.length);
  const records = drained.map(({ ruleId, executor, file, reasons, completed }) => {
    const uncertainty = [...reasons];
    const coverage = completed && uncertainty.length === 0 ? "observed" : "unknown";
    const description = coverage === "observed"
      ? "The rule completed on exactly this file. Only statically recognized dependency/API forms were checked; arbitrary wrappers and indirect effects are not proven."
      : [
        "Coverage for this rule on this file is unknown.",
        ...uncertainty,
        ...(!completed ? ["The rule did not reach its completion hook."] : []),
      ].join(" ");
    const error = completed ? undefined : "The rule did not reach its completion hook.";
    return createExecutionRecord({
      executor,
      ruleId,
      status: completed ? "completed" : "failed",
      scope: {
        kind: "paths",
        paths: file === null ? [] : [file],
        coverage,
        description,
      },
      error,
    });
  });
  // ESLint can finish files in a different order in fresh processes. The same
  // observations must produce the same report and evidence fingerprint.
  return records.sort((left, right) => {
    const a = JSON.stringify(left);
    const b = JSON.stringify(right);
    return a < b ? -1 : a > b ? 1 : 0;
  });
}
