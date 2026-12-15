/**
 * @scenario-id testing-consumer-calibration
 * @targets repository
 * @scenario Consumer calibration compares worker, cache, and coverage modes without weakening result equivalence.
 * @flow Build a repeatable sample matrix → validate result signatures → summarize resources → select a bounded worker recommendation.
 * @expect Calibration samples are interleaved reproducibly and recommendations follow the documented 5% heuristic.
 */
import { describe, expect, it } from "vitest";
import {
  assertTestingCalibrationEquivalent,
  compareInstrumentationOverhead,
  createTestingCalibrationPlan,
  recommendTestingWorkers,
  summarizeCalibrationSamples,
  testingCalibrationOutcome,
} from "../../../scripts/performance/testing-calibration.mjs";

const run = (coverage = []) => ({ cases: [
  { id: "case-a", file: "tests/a.test.js", status: "passed", variant: "node", attempts: [{ status: "passed", attempt: 1 }] },
  { id: "case-b", file: "tests/b.test.js", status: "skipped", variant: "node", attempts: [{ status: "skipped", attempt: 1 }] },
], attempts: [
  { id: "case-a", file: "tests/a.test.js", status: "passed", variant: "node", attempt: 1 },
  { id: "case-b", file: "tests/b.test.js", status: "skipped", variant: "node", attempt: 1 },
], files: ["tests/a.test.js", "tests/b.test.js"], coverage });

describe("testing consumer calibration", () => {
  it("creates a deterministic interleaved 1/2/4/6/8 worker matrix with five repetitions", () => {
    const first = createTestingCalibrationPlan();
    expect(first).toHaveLength(100);
    expect(createTestingCalibrationPlan()).toEqual(first);
    expect(new Set(first.map(({ sequence }) => sequence)).size).toBe(100);
    expect(first.filter(({ workerCount, cache, coverage }) => workerCount === 4 && cache === "warm" && coverage)).toHaveLength(5);
    expect(() => createTestingCalibrationPlan({ repetitions: 4 })).toThrow(/at least 5 repetitions/);
  });

  it("compares complete case, attempt, file, and covered-location results while ignoring timing", () => {
    const plain = run();
    const covered = run([{ file: "src/a.js", statements: { covered: 1, total: 1 }, lines: { covered: 1, total: 1 } }]);
    expect(testingCalibrationOutcome(plain).cases).toHaveLength(2);
    expect(assertTestingCalibrationEquivalent([plain, structuredClone(plain)])).toBe(true);
    expect(() => assertTestingCalibrationEquivalent([plain, covered])).toThrow(/coverage locations/);
    const changed = run();
    changed.attempts[0].status = "failed";
    expect(() => assertTestingCalibrationEquivalent([plain, changed])).toThrow(/attempts/);
  });

  it("summarizes resource observations and chooses the smallest worker count within five percent", () => {
    const samples = [1, 2, 4, 6, 8].flatMap((workerCount) => Array.from({ length: 5 }, (_, repetition) => ({
      workerCount, cache: "cold", coverage: false, wallMs: ({ 1: 1000, 2: 800, 4: 700, 6: 690, 8: 650 })[workerCount] + repetition,
      cpuMs: 1200, peakRssKiB: workerCount * 1000, childProcesses: workerCount + 2, swapKiB: 0, retries: 0,
    })));
    const summary = summarizeCalibrationSamples(samples);
    expect(summary["4:cold:plain"]).toMatchObject({ repetitions: 5, peakRssKiB: 4000, childProcesses: 6, swapKiB: 0 });
    expect(recommendTestingWorkers(summary)).toMatchObject({ workers: 8, bestMedianMs: 652, tolerancePercent: 5 });
  });

  it("flags instrumentation overhead above five percent", () => {
    expect(compareInstrumentationOverhead(104, 100)).toMatchObject({ overheadPercent: 4, investigate: false });
    expect(compareInstrumentationOverhead(106, 100)).toMatchObject({ overheadPercent: 6, investigate: true });
  });
});
