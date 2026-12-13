import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";

import { analysisEvidenceData } from "#src/features/analysis/domain/analysis-evidence.js";
import { canonicalJson } from "#src/features/architecture/primitives.js";

/** CPU is this process only; maxRssKiB is its lifetime high-water mark. */
export function measureAnalysisStage<T>(name: string, operation: () => T, stages: {name: string; durationMs?: number; cpuUserMicros?: number; cpuSystemMicros?: number; maxRssKiB?: number | null}[]): T {
  const started = performance.now();
  const before = process.cpuUsage();
  const finish = () => {
    const cpu = process.cpuUsage(before);
    stages.push({ name, durationMs: performance.now() - started,
      cpuUserMicros: cpu.user, cpuSystemMicros: cpu.system,
      maxRssKiB: process.resourceUsage().maxRSS });
  };
  try {
    const result = operation();
    if (result instanceof Promise) return result.finally(finish) as T;
    finish();
    return result;
  } catch (error) { finish(); throw error; }
}

export function fingerprintEvidenceTuple(...tuple: unknown[]): string {
  return createHash("sha256").update(canonicalJson(tuple)).digest("hex");
}

export function fingerprintAnalysisEvidence(report: Record<string, unknown>): string {
  return createHash("sha256").update(canonicalJson(analysisEvidenceData(report))).digest("hex");
}
