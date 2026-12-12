import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";

import { analysisEvidenceData } from "#src/features/analysis/domain/analysis-evidence.js";
import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";

/** CPU is this process only; maxRssKiB is its lifetime high-water mark. */
export function measureAnalysisStage(name, operation, stages) {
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
    if (result && typeof result.then === "function") return result.finally(finish);
    finish();
    return result;
  } catch (error) { finish(); throw error; }
}

export function fingerprintAnalysisEvidence(report) {
  return createHash("sha256").update(canonicalJson(analysisEvidenceData(report))).digest("hex");
}
