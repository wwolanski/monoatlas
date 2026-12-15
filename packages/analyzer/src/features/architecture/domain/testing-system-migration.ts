import type {
  TestingSystemMigrationChange, TestingSystemMigrationChoice, TestingSystemMigrationProposal,
} from "#src/features/architecture/domain/testing-system-migration.types.js";
import {
  createVitestPolicy, managedVitestSuiteIds, resolveTestingExecutionPolicyRuleIds,
  TestingSystemError, validateTestingSystemConfig,
} from "#src/features/architecture/domain/testing-system.js";
import type {
  TestingExecutionPolicy, TestingSuiteV3Declaration, TestingSystemDeclaration, TestingSystemV3Declaration,
} from "#src/features/architecture/domain/testing-system.types.js";

const v3 = "monoatlas.testing-system/v3" as const;

function assertDeclaration(value: TestingSystemDeclaration) {
  const issues = validateTestingSystemConfig(value);
  if (issues.length) throw new TestingSystemError(issues);
}

function recommendedExecutionPolicy(runner: TestingSystemDeclaration["suites"][number]["runner"]): TestingExecutionPolicy | null {
  if (runner === "external") return null;
  return {
    environmentProof: runner === "vitest" ? "project" : "none",
    maxWorkers: 1,
    maxConcurrency: null,
    budget: null,
  };
}

function recommendedEnvironmentVariables(suite: TestingSystemDeclaration["suites"][number]) {
  if (suite.runner === "external") return suite.environmentVariables;
  const variables = { ...suite.environmentVariables };
  for (const name of ["MONOATLAS_TEST_WORKERS", "MONOATLAS_CI_TEST_WORKERS"]) {
    if (!Object.hasOwn(variables, name)) variables[name] = { classification: "public", required: false };
  }
  return variables;
}

function changesFor(source: TestingSystemDeclaration, target: TestingSystemDeclaration, choice: TestingSystemMigrationChoice): TestingSystemMigrationChange[] {
  const changes: TestingSystemMigrationChange[] = [];
  if (source.apiVersion !== target.apiVersion) changes.push({ path: "testingSystem.apiVersion", before: source.apiVersion,
    after: target.apiVersion, reason: "Select testing-system v3 to opt into its versioned policy contract." });
  if (!Object.hasOwn(source, "vitestPolicy") || JSON.stringify(source.vitestPolicy) !== JSON.stringify(target.vitestPolicy)) {
    changes.push({ path: "testingSystem.vitestPolicy", before: source.vitestPolicy ?? null, after: target.vitestPolicy ?? null,
      reason: !Object.hasOwn(source, "vitestPolicy") ? "Represent the v1 absence of an active profile explicitly as null." :
        choice === "recommended" ? "Apply the separately selected managed Vitest profile recommendation." :
          "Keep the existing managed Vitest profile choice." });
  }
  for (const suite of source.suites) {
    const next = target.suites.find(({ id }) => id === suite.id);
    if (JSON.stringify(suite.executionPolicy ?? null) === JSON.stringify(next?.executionPolicy ?? null) &&
        Object.hasOwn(suite, "executionPolicy")) continue;
    changes.push({ path: `testingSystem.suites.${suite.id}.executionPolicy`, before: suite.executionPolicy ?? null,
      after: next?.executionPolicy ?? null,
      reason: choice === "recommended" && next?.executionPolicy
        ? "Apply the explicit one-worker recommendation; calibrate a memory budget before setting one."
        : "Add the v3 field with null to preserve this suite's existing execution requirements." });
    if (JSON.stringify(suite.environmentVariables ?? {}) !== JSON.stringify(next?.environmentVariables ?? {})) {
      changes.push({ path: `testingSystem.suites.${suite.id}.environmentVariables`, before: suite.environmentVariables ?? {},
        after: next?.environmentVariables ?? {}, reason: "Declare optional public worker-limit inputs while retaining existing variable declarations." });
    }
  }
  return changes;
}

/** Propose an explicit, reviewable migration to testing-system v3 without changing authored requirements. */
export function proposeTestingSystemMigration(
  declaration: TestingSystemDeclaration,
  choice: TestingSystemMigrationChoice = "preserve",
): TestingSystemMigrationProposal {
  if (choice !== "preserve" && choice !== "recommended") throw new TypeError("Choose the preserve or recommended testing-system migration profile.");
  if (!declaration || !["monoatlas.testing-system/v1", "monoatlas.testing-system/v2", v3].includes(declaration.apiVersion)) {
    throw new TypeError("Unsupported testing-system version. Expected v1, v2 or v3.");
  }
  assertDeclaration(declaration);

  if (declaration.apiVersion === v3) {
    const target = structuredClone(declaration) as TestingSystemV3Declaration;
    return {
      apiVersion: "monoatlas.testing-system-migration/v1", choice, sourceApiVersion: declaration.apiVersion,
      status: "current", target, changes: [],
      activation: {
        vitestSuites: target.vitestPolicy === null ? [] : managedVitestSuiteIds(target),
        executionPolicySuites: target.suites.filter((suite) => suite.executionPolicy !== null).map(({ id }) => id).sort(),
        newlyActivatedRuleIds: [],
      },
    };
  }

  const hasVitestSuites = declaration.suites.some(({ runner }) => runner === "vitest");
  const existingProfile = declaration.apiVersion === "monoatlas.testing-system/v2" ? declaration.vitestPolicy ?? null : null;
  const vitestPolicy = existingProfile ?? (choice === "recommended" && hasVitestSuites ? createVitestPolicy(1) : null);
  const target: TestingSystemV3Declaration = {
    ...structuredClone(declaration),
    apiVersion: v3,
    vitestPolicy,
    suites: declaration.suites.map((suite): TestingSuiteV3Declaration => ({
      ...structuredClone(suite),
      executionPolicy: choice === "recommended" ? recommendedExecutionPolicy(suite.runner) : null,
      ...(choice === "recommended" && recommendedEnvironmentVariables(suite)
        ? { environmentVariables: recommendedEnvironmentVariables(suite) } : {}),
    })),
  };
  assertDeclaration(target);

  const vitestSuites = vitestPolicy ? managedVitestSuiteIds(target) : [];
  const executionPolicySuites = target.suites.filter((suite) => suite.executionPolicy !== null).map(({ id }) => id).sort();
  const activatesProfile = choice === "recommended" ||
    declaration.apiVersion === "monoatlas.testing-system/v2" && declaration.vitestPolicy !== null;
  const newlyActivatedRuleIds = activatesProfile
    ? [...new Set(target.suites.flatMap(({ id }) => resolveTestingExecutionPolicyRuleIds(target, id)))].sort()
    : [];
  return {
    apiVersion: "monoatlas.testing-system-migration/v1", choice, sourceApiVersion: declaration.apiVersion,
    status: "changed", target, changes: changesFor(declaration, target, choice),
    activation: { vitestSuites, executionPolicySuites, newlyActivatedRuleIds },
  };
}
