import { createHash } from "node:crypto";

/** Compare the installed external toolchain while allowing RepoAtlas's own code to change. */
export function testingDependencyIdentity(lockfile) {
  const packages = Object.fromEntries(Object.entries(lockfile.packages ?? {})
    .filter(([name]) => name && !["node_modules/@repoatlas/analyzer", "node_modules/@repoatlas/cli"].includes(name))
    .sort(([left], [right]) => left.localeCompare(right)));
  return createHash("sha256").update(JSON.stringify(packages)).digest("hex");
}

export function testingBaselineIdentity(identity) {
  return Object.fromEntries(Object.entries(identity).filter(([name]) => name !== "consumerLockfile"));
}

export function testingBenchmarkRegressions(current, baseline) {
  const regressions = [];
  for (const [operation, measurement] of Object.entries(current)) {
    const previousMs = baseline?.[operation]?.medianMs;
    if (!Number.isFinite(previousMs) || previousMs <= 0) throw new TypeError(`Invalid baseline median: ${operation}`);
    if (measurement.medianMs > previousMs * 1.2) regressions.push({ operation, previousMs, currentMs: measurement.medianMs });
  }
  return regressions;
}
