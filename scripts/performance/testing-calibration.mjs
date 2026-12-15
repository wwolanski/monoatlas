import assert from "node:assert/strict";

const DEFAULT_WORKER_COUNTS = Object.freeze([1, 2, 4, 6, 8]);
const DEFAULT_REPETITIONS = 5;

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Return a repeatable, interleaved calibration matrix. The seed makes order reproducible. */
export function createTestingCalibrationPlan({ workers = DEFAULT_WORKER_COUNTS, repetitions = DEFAULT_REPETITIONS, seed = 0x4d41544c } = {}) {
  assert.ok(Array.isArray(workers) && workers.length > 0 && workers.every((value) => Number.isInteger(value) && value > 0),
    "Worker counts must be positive integers.");
  assert.ok(new Set(workers).size === workers.length, "Worker counts must be unique.");
  assert.ok(Number.isInteger(repetitions) && repetitions >= DEFAULT_REPETITIONS,
    `Use at least ${DEFAULT_REPETITIONS} repetitions for calibration.`);
  assert.ok(Number.isInteger(seed) && seed >= 0, "Calibration seed must be a non-negative integer.");

  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const samples = [];
  for (let repetition = 1; repetition <= repetitions; repetition += 1) {
    const round = workers.flatMap((workerCount) => [
      { workerCount, cache: "cold", coverage: false },
      { workerCount, cache: "cold", coverage: true },
      { workerCount, cache: "warm", coverage: false },
      { workerCount, cache: "warm", coverage: true },
    ]);
    for (let index = round.length - 1; index > 0; index -= 1) {
      const selected = Math.floor(random() * (index + 1));
      [round[index], round[selected]] = [round[selected], round[index]];
    }
    samples.push(...round.map((sample, index) => ({ ...sample, repetition, sequence: samples.length + index + 1 })));
  }
  return samples;
}

/** Compare canonical result shape while excluding elapsed times and process metadata. */
export function testingCalibrationOutcome(receipt, { includeCoverage = true } = {}) {
  assert.ok(receipt && typeof receipt === "object", "A calibration receipt is required.");
  const outcomes = receipt.outcomes ?? receipt.results ?? receipt;
  const normalize = (entries) => entries.map((entry) => ({
    id: entry.id ?? entry.caseId ?? null,
    file: entry.file ?? null,
    status: entry.status ?? null,
    expectedStatus: entry.expectedStatus ?? null,
    variant: entry.variant ?? entry.variantId ?? null,
    attempt: entry.attempt ?? null,
    attempts: entry.attempts?.map((attempt) => ({ status: attempt.status, attempt: attempt.attempt ?? null })) ?? null,
  })).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  return {
    status: outcomes.status ?? null,
    cases: normalize(outcomes.cases ?? []),
    attempts: normalize(outcomes.attempts ?? []),
    files: [...(outcomes.files ?? outcomes.selectedFiles ?? [])].sort(),
    errors: (outcomes.errors ?? []).map(({ code, phase, file, message }) => ({ code: code ?? null, phase: phase ?? null,
      file: file ?? null, message: message ?? null })).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))),
    coverage: includeCoverage ? (outcomes.coverage ?? []).map((file) => {
      const counters = file.coverage ?? file;
      const statementMap = counters.statementMap ?? {};
      const lineHits = counters.hits?.lines;
      const coveredLines = lineHits && typeof lineHits === "object"
        ? Object.entries(lineHits).map(([line, hits]) => ({ line: Number(line), hits, covered: hits > 0 }))
          .sort((left, right) => left.line - right.line)
        : Object.keys(statementMap).filter((key) => (counters.s?.[key] ?? 0) > 0)
        .map((key) => ({ line: statementMap[key]?.start?.line ?? null,
          column: statementMap[key]?.start?.column ?? null, covered: counters.s[key] > 0 }))
        .sort((left, right) => (left.line ?? 0) - (right.line ?? 0) || (left.column ?? 0) - (right.column ?? 0));
      return {
        file: file.file ?? file.path ?? counters.path ?? null,
        statements: file.statements ?? (counters.s ? Object.values(counters.s) : null),
        functions: file.functions ?? (counters.f ? Object.values(counters.f) : null),
        branches: file.branches ?? (counters.b ? Object.values(counters.b) : null),
        lines: file.lines ?? null,
        coveredLines,
      };
    }).sort((left, right) => String(left.file).localeCompare(String(right.file))) : undefined,
  };
}

export function assertTestingCalibrationEquivalent(receipts, { includeCoverage = true } = {}) {
  assert.ok(Array.isArray(receipts) && receipts.length > 1, "At least two receipts are required for equivalence checks.");
  const baseline = JSON.stringify(testingCalibrationOutcome(receipts[0], { includeCoverage }));
  receipts.slice(1).forEach((receipt, index) => assert.equal(JSON.stringify(testingCalibrationOutcome(receipt, { includeCoverage })), baseline,
    `Calibration result ${index + 2} differs in cases, statuses, variants, attempts, files${includeCoverage ? ", or coverage locations" : ""}.`));
  return true;
}

export function summarizeCalibrationSamples(samples) {
  assert.ok(Array.isArray(samples) && samples.length > 0, "Calibration samples are required.");
  const buckets = new Map();
  for (const sample of samples) {
    assert.ok(Number.isInteger(sample.workerCount) && sample.workerCount > 0);
    assert.ok(["cold", "warm"].includes(sample.cache));
    assert.equal(typeof sample.coverage, "boolean");
    assert.ok(Number.isFinite(sample.wallMs) && sample.wallMs >= 0);
    const key = `${sample.workerCount}:${sample.cache}:${sample.coverage ? "coverage" : "plain"}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(sample);
  }
  return Object.fromEntries([...buckets].map(([key, entries]) => {
    const wall = entries.map(({ wallMs }) => wallMs);
    const cpu = entries.map(({ cpuMs }) => cpuMs).filter(Number.isFinite);
    const memory = entries.map(({ peakRssKiB }) => peakRssKiB).filter(Number.isFinite);
    const children = entries.map(({ childProcesses }) => childProcesses).filter(Number.isFinite);
    const swap = entries.map(({ swapKiB }) => swapKiB).filter(Number.isFinite);
    return [key, {
      repetitions: entries.length,
      wallMs: { median: median(wall), range: [Math.min(...wall), Math.max(...wall)] },
      cpuMs: cpu.length ? { median: median(cpu), range: [Math.min(...cpu), Math.max(...cpu)] } : null,
      peakRssKiB: memory.length ? Math.max(...memory) : null,
      childProcesses: children.length ? Math.max(...children) : null,
      swapKiB: swap.length ? Math.max(...swap) : null,
      retries: entries.reduce((sum, entry) => sum + (entry.retries ?? 0), 0),
    }];
  }));
}

/** Recommend the fewest workers whose median is within 5% of the fastest passing result. */
export function recommendTestingWorkers(summaries, { cache = "cold", coverage = false, tolerance = 0.05 } = {}) {
  assert.ok(["cold", "warm"].includes(cache));
  assert.ok(Number.isFinite(tolerance) && tolerance >= 0 && tolerance < 1);
  const candidates = Object.entries(summaries).flatMap(([key, value]) => {
    const match = key.match(/^(\d+):(cold|warm):(coverage|plain)$/);
    if (!match || match[2] !== cache || (match[3] === "coverage") !== coverage ||
        value.repetitions < DEFAULT_REPETITIONS || value.status === "failed" || value.status === "rejected") return [];
    return [{ workers: Number(match[1]), medianMs: value.wallMs.median }];
  });
  assert.ok(candidates.length, "No passing worker samples satisfy the calibration requirement.");
  const bestMedianMs = Math.min(...candidates.map(({ medianMs }) => medianMs));
  const selected = candidates.filter(({ medianMs }) => medianMs <= bestMedianMs * (1 + tolerance))
    .sort((left, right) => left.workers - right.workers)[0];
  return { workers: selected.workers, medianMs: selected.medianMs, bestMedianMs, tolerancePercent: tolerance * 100,
    selection: "smallest-worker-count-within-tolerance-of-fastest-median" };
}

export function compareInstrumentationOverhead(withInstrumentation, control) {
  assert.ok(Number.isFinite(withInstrumentation) && withInstrumentation >= 0);
  assert.ok(Number.isFinite(control) && control > 0);
  return { withInstrumentationMs: withInstrumentation, controlMs: control,
    overheadMs: withInstrumentation - control, overheadPercent: ((withInstrumentation - control) / control) * 100,
    investigate: withInstrumentation > control * 1.05 };
}
