/*
 * @scenario-id monoatlas-analysis-stage-registry-completeness
 * @targets package:analyzer
 * @scenario Validate registry-to-stage declarations and mutation sensitivity.
 * @flow Classify registry executors → compare stage assignments → mutate copied declarations.
 * @expect Missing, extra, duplicate, or misplaced pairs are detected; new rules route through existing executor stages.
 */
import { describe, expect, it } from "vitest";

import { analysisStages, createAnalysisStages, stageExecutorState } from "#src/features/analysis/application/stages.js";
import { lintToolForRuleExecutor } from "#src/features/architecture/primitives.js";
import { lintMessageRegistry, type RuleRegistry } from "#src/features/rules/index.js";
import { testingOperationExecutors } from "#src/features/testing/operations.js";

const stageForExecutor = (provider: string, integration: string, rule: string) => analysisStages
  .filter((stage) => stage.executors.some((candidate) =>
    candidate.provider === provider && candidate.integration === integration && candidate.rule === rule))
  .map(({ id }) => id);
const stageForRuleId = (ruleId: string) => analysisStages
  .filter((stage) => stage.executors.some((candidate) => candidate.ruleId === ruleId))
  .map(({ id }) => id);

const key = (ruleId: string, provider: string, integration: string, rule: string) =>
  JSON.stringify([ruleId, provider, integration, rule]);

function registeredPairs(registry: RuleRegistry) {
  return Object.values(registry).flatMap((category) => Object.values(category).flatMap(({ code, executors }) =>
    executors.map(({ provider, integration, rule }) => ({ ruleId: code, provider, integration, rule }))));
}

const expectedStageAssignments = [
  { provider: "monoatlas", integration: "native", rule: "testing-system", stages: ["testing-system"] },
  { provider: "monoatlas", integration: "native", rule: "testing-quality/node-test", stages: ["testing-system"] },
  { provider: "monoatlas", integration: "native", rule: "testing-quality/playwright", stages: ["testing-system"] },
  { provider: "oxlint", integration: "native", rule: "vitest/require-awaited-expect-poll", stages: ["testing-system"] },
  { provider: "oxlint", integration: "native", rule: "vitest/warn-todo", stages: ["testing-system"] },
  { provider: "oxlint", integration: "native", rule: "vitest/no-conditional-tests", stages: ["testing-system"] },
  { provider: "oxlint", integration: "native", rule: "vitest/max-nested-describe", stages: ["testing-system"] },
  { provider: "oxlint", integration: "native", rule: "vitest/no-duplicate-hooks", stages: ["testing-system"] },
  { provider: "oxlint", integration: "native", rule: "vitest/require-to-throw-message", stages: ["testing-system"] },
  { provider: "oxlint", integration: "native", rule: "vitest/require-hook", stages: ["testing-system"] },
  { provider: "oxlint", integration: "native", rule: "vitest/prefer-import-in-mock", stages: ["testing-system"] },
  { provider: "oxlint", integration: "native", rule: "vitest/no-large-snapshots", stages: ["testing-system"] },
  { provider: "oxlint", integration: "native", rule: "vitest/prefer-snapshot-hint", stages: ["testing-system"] },
  { provider: "oxlint", integration: "native", rule: "vitest/hoisted-apis-on-top", stages: ["testing-system"] },
  { provider: "monoatlas", integration: "native", rule: "testing-static-policy", stages: ["testing-system"] },
  { provider: "monoatlas", integration: "native", rule: "test-async-assertions", stages: ["testing-system"] },
  { provider: "monoatlas", integration: "native", rule: "playwright-async-operations", stages: ["testing-system"] },
] as const;

function auditStages(stages: typeof analysisStages, registry: RuleRegistry) {
  const operationExecutors = new Set(testingOperationExecutors.map(({ provider, integration, rule }) =>
    JSON.stringify([provider, integration, rule])));
  const expected = registeredPairs(registry).filter(({ provider, integration, rule }) =>
    !lintToolForRuleExecutor({ provider, integration, rule }) && !operationExecutors.has(JSON.stringify([provider, integration, rule])));
  const actual = stages.flatMap(({ id, executors }) => executors
    .map(({ provider, integration, rule, ruleId }) => ({ stage: id, ruleId, provider, integration, rule })));
  const expectedCounts = new Map<string, number>();
  for (const pair of expected) expectedCounts.set(key(pair.ruleId, pair.provider, pair.integration, pair.rule), 1);
  const actualCounts = new Map<string, number>();
  for (const pair of actual) if (pair.ruleId) {
    const pairKey = key(pair.ruleId, pair.provider, pair.integration, pair.rule);
    actualCounts.set(pairKey, (actualCounts.get(pairKey) ?? 0) + 1);
  }
  const expectedKeys = new Set(expectedCounts.keys());
  const expectedStages = new Map<string, readonly string[]>(expectedStageAssignments.map(({ provider, integration, rule, stages }) =>
    [JSON.stringify([provider, integration, rule]), stages]));
  return {
    missing: [...expectedKeys].filter((pair) => !actualCounts.has(pair)),
    extra: [...actualCounts.keys()].filter((pair) => !expectedKeys.has(pair)),
    duplicate: [...actualCounts].filter(([, count]) => count > 1).map(([pair]) => pair),
    misplaced: actual.filter(({ provider, integration, rule, stage }) => {
      const owner = expectedStages.get(JSON.stringify([provider, integration, rule]));
      return owner !== undefined && !owner.includes(stage);
    }).map(({ ruleId, provider, integration, rule, stage }) => ({ ruleId, provider, integration, rule, stage })),
    unidentified: actual.filter(({ ruleId }) => ruleId === undefined),
  };
}

describe("analysis stage registry completeness", () => {
  it("assigns every non-lint and non-operation registry pair exactly once", () => {
    expect(auditStages(analysisStages, lintMessageRegistry)).toEqual({
      missing: [], extra: [], duplicate: [], misplaced: [], unidentified: [{
      stage: "lint", provider: "eslint", integration: "command", rule: "eslint",
      }],
    });
  });

  it("keeps registry-wide executor assignments in their intended stages", () => {
    for (const expected of expectedStageAssignments) {
      expect(stageForExecutor(expected.provider, expected.integration, expected.rule)).toEqual(expected.stages);
    }
    expect(registeredPairs(lintMessageRegistry).filter(({ ruleId }) => ruleId === "TEST-008")).toHaveLength(2);
    expect(stageForRuleId("TEST-008")).toEqual(["client-testing", "testing-system"]);
    expect(stageForRuleId("TEST-050")).toEqual(["testing-system"]);
    expect(stageForRuleId("TEST-051")).toEqual(["testing-system"]);
    expect(stageForRuleId("TEST-052")).toEqual(["testing-system"]);
    expect(stageForRuleId("TEST-053")).toEqual([]);
    expect(stageForRuleId("TEST-054")).toEqual([]);
    expect(stageForRuleId("TEST-055")).toEqual([]);
  });

  it("routes a new rule registered on an existing executor into that stage", () => {
    const synthetic = {
      synthetic: {
        nextTestingPolicy: {
          code: "TEST-999",
          executors: [{ provider: "monoatlas", integration: "native", rule: "testing-static-policy" }],
        },
      },
    };
    const syntheticStage = createAnalysisStages(synthetic).find(({ id }) => id === "testing-system");
    expect(syntheticStage?.executors).toContainEqual({
      ruleId: "TEST-999",
      provider: "monoatlas",
      integration: "native",
      rule: "testing-static-policy",
    });
  });

  it("keeps extension repository checks on lint selection and type-locality separate", () => {
    const config = { tools: { eslint: { enabled: true }, typecheck: { enabled: true }, knip: { enabled: true } } };
    const extension = { provider: "monoatlas", integration: "repository-check", rule: "extension-audit" };
    const typeLocality = { provider: "monoatlas", integration: "repository-check", rule: "type-locality" };

    expect(stageExecutorState(extension, { config, command: "check", eslintArgs: [] })).toEqual({ enabled: true, selected: true });
    expect(stageExecutorState(extension, { config, command: "lint", eslintArgs: ["--checks-only"] })).toEqual({ enabled: true, selected: true });
    expect(stageExecutorState(extension, { config, command: "lint", eslintArgs: ["--eslint-only"] })).toEqual({ enabled: true, selected: false });
    expect(stageExecutorState(typeLocality, { config, command: "lint", eslintArgs: ["--checks-only"] })).toEqual({ enabled: true, selected: true });
    expect(stageExecutorState(typeLocality, { config, command: "lint", eslintArgs: ["--eslint-only"] })).toEqual({ enabled: true, selected: false });
  });

  it("routes UI plugin and typed Oxlint executors through the lint channel and style facts through native selection", () => {
    const config = { tools: { eslint: { enabled: true }, typecheck: { enabled: true }, knip: { enabled: true } } };
    for (const rule of ["monoatlas-presentation/behavioral-selectors", "monoatlas-presentation/raw-signals", "monoatlas-presentation/host-preference-keys", "typescript/switch-exhaustiveness-check"]) {
      const executor = { provider: "oxlint", integration: "native", rule };
      expect(stageExecutorState(executor, { config, command: "check", eslintArgs: ["--checks-only"] })).toEqual({ enabled: true, selected: false });
      expect(stageExecutorState(executor, { config, command: "check", eslintArgs: ["--eslint-only"] })).toEqual({ enabled: true, selected: true });
    }
    const native = { provider: "monoatlas", integration: "native", rule: "style-policy" };
    expect(stageExecutorState(native, { config, command: "check", eslintArgs: ["--checks-only"] })).toEqual({ enabled: true, selected: true });
    expect(stageExecutorState(native, { config, command: "check", eslintArgs: ["--eslint-only"] })).toEqual({ enabled: true, selected: false });
  });

  it("detects missing pairs, a missing executor group, extras, duplicates and reassigned stages in copied declarations", () => {
    const copyStages = () => analysisStages.map((stage) => ({ ...stage, executors: [...stage.executors] }));
    const removeRule = (ruleId: string) => copyStages().map((stage) => ({
      ...stage, executors: stage.executors.filter((item) => item.ruleId !== ruleId),
    }));
    const missingPair = auditStages(removeRule("TEST-050"), lintMessageRegistry);
    expect(missingPair.missing).toContain(key("TEST-050", "monoatlas", "native", "testing-static-policy"));

    const missingGroup = copyStages().map((stage) => ({
      ...stage, executors: stage.executors.filter((item) => item.rule !== "testing-static-policy"),
    }));
    expect(auditStages(missingGroup, lintMessageRegistry).missing)
      .toHaveLength(registeredPairs(lintMessageRegistry).filter(({ provider, integration, rule }) =>
        provider === "monoatlas" && integration === "native" && rule === "testing-static-policy").length);

    const extra = copyStages();
    extra.find(({ id }) => id === "testing-system")!.executors.push({
      provider: "monoatlas", integration: "native", rule: "testing-static-policy", ruleId: "TEST-999",
    });
    expect(auditStages(extra, lintMessageRegistry).extra)
      .toContain(key("TEST-999", "monoatlas", "native", "testing-static-policy"));

    const duplicate = copyStages();
    const testing = duplicate.find(({ id }) => id === "testing-system")!;
    testing.executors.push(testing.executors.find(({ ruleId }) => ruleId === "TEST-050")!);
    expect(auditStages(duplicate, lintMessageRegistry).duplicate)
      .toContain(key("TEST-050", "monoatlas", "native", "testing-static-policy"));

    const reassigned = copyStages();
    const testingIndex = reassigned.findIndex(({ id }) => id === "testing-system");
    const lint = reassigned.find(({ id }) => id === "lint")!;
    const [moved] = reassigned[testingIndex].executors.splice(
      reassigned[testingIndex].executors.findIndex(({ ruleId }) => ruleId === "TEST-050"), 1);
    lint.executors.push(moved);
    expect(auditStages(reassigned, lintMessageRegistry).misplaced).toContainEqual({
      ruleId: "TEST-050", provider: "monoatlas", integration: "native", rule: "testing-static-policy", stage: "lint",
    });
  });
});
