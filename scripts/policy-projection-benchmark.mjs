import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import { performance } from "node:perf_hooks";
import {
  comparePolicyEffects,
  createReferenceArchitecture,
  getArchitecturePolicyProjection,
  getArchitectureSeedPlan,
  getSeedCatalogFingerprint,
  resolveArchitecturePolicyModel,
} from "@monoatlas/analyzer/architecture";

const featureSizes = (process.env.MONOATLAS_BENCH_FEATURE_SIZES ?? "10,20,40").split(",").map(Number);
const sampleCount = Number(process.env.MONOATLAS_BENCH_SAMPLES ?? 5);
const warmupCount = Number(process.env.MONOATLAS_BENCH_WARMUPS ?? 1);
const outputDirectory = process.env.MONOATLAS_BENCH_OUTPUT ?? "docs/vision/implementation/evidence/policy-projection-m6";
const targetFeature = "feature-000";
const targetEffect = "ui-hook-local-state";
const expectedCatalogFingerprint = "226148c0be0d2713aafa3dfb21802172022ff265efb69a519db9a8b0d6feb82b";
const sourceRevision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const productionSourceChanges = execFileSync("git", ["status", "--porcelain", "--", "packages/analyzer/src", "packages/cli/src", "apps/web/src"],
  { encoding: "utf8" }).trim().split("\n").filter(Boolean);

if (!featureSizes.length || featureSizes.some((size) => !Number.isInteger(size) || size < 2)) {
  throw new TypeError("MONOATLAS_BENCH_FEATURE_SIZES must be comma-separated integers >= 2.");
}
if (!Number.isInteger(sampleCount) || sampleCount < 1) throw new TypeError("MONOATLAS_BENCH_SAMPLES must be an integer >= 1.");
if (!Number.isInteger(warmupCount) || warmupCount < 0) throw new TypeError("MONOATLAS_BENCH_WARMUPS must be a non-negative integer.");

const buildReferences = (size, changed) => Array.from({ length: size }, (_, index) => {
  const featureName = `feature-${String(index).padStart(3, "0")}`;
  return createReferenceArchitecture({
    featureName,
    architecture: { decisions: {
      "ui-hooks": "directory",
      "ui-local-state": changed && featureName === targetFeature ? "components-and-hooks" : "components",
    } },
  });
});

const measure = (operation) => {
  const start = performance.now();
  const value = operation();
  return { value, milliseconds: performance.now() - start };
};

const summarize = (samples) => Object.fromEntries(["beforeModelMs", "afterModelMs", "beforeProjectionMs", "afterProjectionMs", "compareMs"]
  .map((key) => {
    const sorted = samples.map((sample) => sample[key]).sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    return [key, { min: sorted[0], median, max: sorted.at(-1) }];
  }));
const points = featureSizes.map((size) => {
  const referencesBefore = buildReferences(size, false);
  const referencesAfter = buildReferences(size, true);
  const resolveBefore = () => resolveArchitecturePolicyModel({ references: referencesBefore });
  const resolveAfter = () => resolveArchitecturePolicyModel({ references: referencesAfter });
  for (let index = 0; index < warmupCount; index += 1) {
    const before = resolveBefore();
    const after = resolveAfter();
    getArchitecturePolicyProjection(before, { effectId: targetEffect, owner: targetFeature });
    getArchitecturePolicyProjection(after, { effectId: targetEffect, owner: targetFeature });
    comparePolicyEffects(before, after);
  }
  const samples = [];
  let beforeModel;
  let afterModel;
  let comparison;
  let beforeProjection;
  let afterProjection;
  for (let index = 0; index < sampleCount; index += 1) {
    const before = measure(resolveBefore);
    const after = measure(resolveAfter);
    const beforeProjectionResult = measure(() => getArchitecturePolicyProjection(before.value,
      { effectId: targetEffect, owner: targetFeature }));
    const afterProjectionResult = measure(() => getArchitecturePolicyProjection(after.value,
      { effectId: targetEffect, owner: targetFeature }));
    const compared = measure(() => comparePolicyEffects(before.value, after.value));
    beforeModel = before.value;
    afterModel = after.value;
    beforeProjection = beforeProjectionResult.value;
    afterProjection = afterProjectionResult.value;
    comparison = compared.value;
    samples.push({
      beforeModelMs: before.milliseconds,
      afterModelMs: after.milliseconds,
      beforeProjectionMs: beforeProjectionResult.milliseconds,
      afterProjectionMs: afterProjectionResult.milliseconds,
      compareMs: compared.milliseconds,
    });
  }
  const effectChanges = comparison.changes.filter(({ status }) => status !== "unchanged");
  assert.equal(effectChanges.length, 1, "one feature choice must change exactly one effect");
  assert.equal(effectChanges[0].owner, targetFeature);
  assert.equal(effectChanges[0].definitionId, targetEffect);
  assert.deepEqual(beforeModel.nodes, afterModel.nodes, "this fixture changes behavior without changing the tree");
  return {
    featureCount: size,
    referenceNodeCount: referencesBefore.reduce((sum, reference) => sum + reference.nodes.length, 0),
    resolvedNodeCountBefore: beforeModel.nodes.length,
    resolvedNodeCountAfter: afterModel.nodes.length,
    boundaryCountBefore: beforeModel.boundaries.length,
    boundaryCountAfter: afterModel.boundaries.length,
    effectCountBefore: beforeModel.effects.length,
    effectCountAfter: afterModel.effects.length,
    projectedNodeCountBefore: beforeProjection.nodes.length,
    projectedNodeCountAfter: afterProjection.nodes.length,
    comparisonEntryCount: comparison.changes.length,
    changedEffectCount: effectChanges.length,
    changedEffects: effectChanges.map(({ definitionId, owner, status, changed }) => ({ definitionId, owner, status, changed })),
    timing: { samples, summariesMs: summarize(samples) },
    referencesBefore,
    referencesAfter,
  };
});

const fingerprint = getSeedCatalogFingerprint();

const largestPoint = points.reduce((largest, point) => point.featureCount > largest.featureCount ? point : largest);
const planBefore = getArchitectureSeedPlan(largestPoint.referencesBefore[0]);
const planAfter = getArchitectureSeedPlan(largestPoint.referencesAfter[0]);
const beforePlanJson = JSON.stringify(planBefore);
const afterPlanJson = JSON.stringify(planAfter);
assert.equal(afterPlanJson, beforePlanJson, "the local-state policy choice must not change seed entries");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const scaleEvidence = {
  apiVersion: "monoatlas.policy-projection-benchmark/v1",
  generatedAt: new Date().toISOString(),
  revision: sourceRevision,
  productionComparison: {
    baselineRevision: sourceRevision,
    finalRevision: sourceRevision,
    workingTreeProductionChanges: productionSourceChanges,
    productionCodeChanged: productionSourceChanges.length > 0,
    interpretation: productionSourceChanges.length
      ? "HEAD and working-tree production sources differ; this run measures the working tree only and does not claim an apples-to-apples production revision comparison."
      : "Baseline HEAD and final use the same production source revision; there are no working-tree production source changes. Timings compare the before/after choice on an identical generated fixture and do not claim a production-code speedup or regression.",
  },
  fixture: {
    treeSizes: points.map((point) => Object.fromEntries(Object.entries(point)
      .filter(([key]) => !["referencesBefore", "referencesAfter", "timing"].includes(key)))),
    changedChoice: { feature: targetFeature, decision: "ui-local-state", before: "components", after: "components-and-hooks" },
    unchangedChoice: { decision: "ui-hooks", value: "directory" },
    timings: points.map(({ featureCount, timing }) => ({ featureCount, ...timing })),
  },
  sampling: {
    clock: "performance.now() in Node.js; elapsed wall time per synchronous public API call",
    warmupCount,
    sampleCount,
  },
  environment: {
    node: process.version,
    platform: process.platform,
    architecture: process.arch,
    cpu: os.cpus()[0]?.model ?? null,
  },
  method: {
    apis: ["createReferenceArchitecture", "resolveArchitecturePolicyModel", "getArchitecturePolicyProjection", "comparePolicyEffects"],
    checkerExecuted: false,
    filesystemScanned: false,
    allFilePairsGenerated: false,
    pairwisePolicy: "Each feature is resolved from its own reference. Across every tree size, the only changed decision is on feature-000; the measured projection selects that feature's ui-hook-local-state effect. No checker, filesystem scan, or all-file-pairs matrix is used.",
    timingExcludes: ["fixture construction", "seed-plan materialization", "process startup"],
    interpretation: "Raw per-call samples are evidence for this fixture and environment; no pass/fail performance threshold is applied.",
  },
};

const materializationEvidence = {
  apiVersion: "monoatlas.policy-projection-materialization/v1",
  generatedAt: scaleEvidence.generatedAt,
  revision: scaleEvidence.revision,
  catalogFingerprint: fingerprint,
  expectedM5CatalogFingerprint: expectedCatalogFingerprint,
  catalogFingerprintUnchangedSinceM5: fingerprint === expectedCatalogFingerprint,
  productionSourceIdentity: scaleEvidence.productionComparison,
  scenario: scaleEvidence.fixture.changedChoice,
  method: "getArchitectureSeedPlan from the public architecture API on the same feature reference before/after, with default seed selection; no checker or workspace writes.",
  plans: {
    before: { entryCount: planBefore.entries.length, planFingerprint: hash(beforePlanJson) },
    after: { entryCount: planAfter.entries.length, planFingerprint: hash(afterPlanJson) },
    byteIdentical: beforePlanJson === afterPlanJson,
  },
  result: productionSourceChanges.length
    ? "The seed plan entries and serialized bytes are identical under this choice change. HEAD and working-tree production sources differ, so this run describes the working tree only."
    : "The seed plan entries and serialized bytes are identical under this choice change. HEAD and working-tree production sources are identical, so this does not claim an M6 production-code delta.",
  stalePlanGuard: {
    existingTest: "packages/analyzer/tests/src/features/changes/application/change-plan.unit.test.ts",
    assertion: "validateRepositoryChangePlan reports catalog-changed when the current catalog fingerprint differs from the saved plan.",
    command: "rtk proxy npx vitest run --config vitest.config.js packages/analyzer/tests/src/features/changes/application/change-plan.unit.test.ts",
    execution: "Not run by this benchmark. See the M6 report and canonical check log for test execution evidence.",
  },
  limitation: "This isolates policy-read side effects and one seed plan. M5 recorded unchanged planning operations across four representative repository change plans; this benchmark does not rerun workspace planning or apply operations.",
};

await mkdir(outputDirectory, { recursive: true });
await writeFile(`${outputDirectory}/scale.json`, `${JSON.stringify(scaleEvidence, null, 2)}\n`);
await writeFile(`${outputDirectory}/materialization.json`, `${JSON.stringify(materializationEvidence, null, 2)}\n`);
console.log(JSON.stringify({ scale: `${outputDirectory}/scale.json`, materialization: `${outputDirectory}/materialization.json`, featureSizes, sampleCount }, null, 2));
