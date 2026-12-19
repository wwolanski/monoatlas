import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, it } from "vitest";
import { readTestBudgetInputs, resolveTestBudget, validateTestBudgetAllocations } from "@monoatlas/analyzer/testing";
import { localTestBudget, localTestWorkers, vitestProjectLimits } from "../../scripts/test-resources.mjs";

const policy = {
  maxWorkers: 8,
  maxConcurrency: 5,
  budget: { reserveCpu: 1, reserveMiB: 1024, workerMiB: 1536 },
};

it("keeps package test timeouts in the shared Vitest project configuration", () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const files = globSync([
    "packages/{analyzer,cli}/tests/**/*.{unit,integration}.test.{ts,mts}",
    "tests/{scripts,integration}/**/*.{unit,integration}.test.{js,mjs,ts,mts}",
  ], { cwd: root });
  const overrides = [];
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest, true);
    function visit(node) {
      if (ts.isCallExpression(node)) {
        let callee = node.expression;
        while (ts.isPropertyAccessExpression(callee) || ts.isCallExpression(callee)) callee = callee.expression;
        const api = ts.isIdentifier(callee) ? callee.text : null;
        if (["it", "test", "describe", "beforeAll", "beforeEach", "afterAll", "afterEach"].includes(api)) {
          const args = node.arguments;
          const timeoutOption = args.some((arg) => ts.isObjectLiteralExpression(arg) && arg.properties.some((property) =>
            property.name && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) && property.name.text === "timeout"));
          const last = args.at(-1);
          const previous = args.at(-2);
          const positionalTimeout = args.length >= (["it", "test", "describe"].includes(api) ? 3 : 2) &&
            last && (ts.isNumericLiteral(last) || (ts.isIdentifier(last) && previous &&
              (ts.isArrowFunction(previous) || ts.isFunctionExpression(previous))));
          if (timeoutOption || positionalTimeout) {
            const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
            overrides.push(`${file}:${line + 1}`);
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  expect(files.length).toBeGreaterThan(0);
  expect(overrides).toEqual([]);
});

it.each([
  [{ availableParallelism: 1, availableMemoryMiB: 8192 }, 1],
  [{ availableParallelism: 2, availableMemoryMiB: 3500 }, 1],
  [{ availableParallelism: 20, availableMemoryMiB: 8192 }, 4],
])("resolves host CPU, memory, and policy limits", (inputs, expected) => {
  const decision = resolveTestBudget(policy, inputs);
  expect(decision.status).toBe("resolved");
  expect(decision.maxWorkers).toBe(expected);
  expect(decision.maxConcurrency).toBe(5);
});

it("keeps the user limit effective in CI and records each limiting source", () => {
  const decision = resolveTestBudget(policy, {
    availableParallelism: 20, availableMemoryMiB: 8192, userLimit: 1, ciLimit: 6,
  });
  expect(decision.maxWorkers).toBe(1);
  expect(decision.sources).toContain("user");
  expect(decision.limits).toMatchObject({ cpu: 19, memory: 4, policy: 8, user: 1, ci: 6 });
});

it("falls back to one worker with an explicit warning when memory is unknown", () => {
  const decision = resolveTestBudget(policy, { availableParallelism: 12, availableMemoryMiB: null });
  expect(decision.maxWorkers).toBe(1);
  expect(decision.warnings.join(" ")).toMatch(/memory is unavailable/i);
  expect(decision.sources).toContain("fallback");
});

it("reports a known memory shortfall instead of silently exceeding the budget", () => {
  const decision = resolveTestBudget(policy, { availableParallelism: 12, availableMemoryMiB: 2048 });
  expect(decision).toMatchObject({ status: "over-budget", maxWorkers: null });
  expect(decision.limits.memory).toBe(0);
});

it("does not constrain a runner when no policy, user, or CI limit is active", () => {
  const decision = resolveTestBudget(null, { availableParallelism: 12, availableMemoryMiB: 8192 });
  expect(decision).toMatchObject({ status: "unconstrained", maxWorkers: null });
});

it("keeps a case concurrency cap separate from the worker allocation", () => {
  const decision = resolveTestBudget({ maxWorkers: null, maxConcurrency: 3, budget: null }, {
    availableParallelism: 12, availableMemoryMiB: null,
  });
  expect(decision).toMatchObject({ status: "resolved", maxWorkers: null, maxConcurrency: 3 });
});

it("rejects malformed limits", () => {
  expect(() => resolveTestBudget(policy, {
    availableParallelism: 12, availableMemoryMiB: 8192, userLimit: 0,
  })).toThrow("positive safe integer");
});

it("warns when an operator override exceeds host or declared caps", () => {
  const decision = resolveTestBudget(policy, {
    availableParallelism: 20, availableMemoryMiB: 8192, userLimit: 12, ciLimit: 10,
  });
  expect(decision.maxWorkers).toBe(4);
  expect(decision.warnings.join(" ")).toMatch(/MONOATLAS_TEST_WORKERS.*exceeds/i);
  expect(decision.warnings.join(" ")).toMatch(/CI worker limit.*exceeds/i);
});

it("rejects an explicitly empty worker override", () => {
  const previous = process.env.MONOATLAS_TEST_WORKERS;
  process.env.MONOATLAS_TEST_WORKERS = "";
  try {
    expect(() => readTestBudgetInputs()).toThrow("MONOATLAS_TEST_WORKERS must be a positive safe integer");
  } finally {
    if (previous === undefined) delete process.env.MONOATLAS_TEST_WORKERS;
    else process.env.MONOATLAS_TEST_WORKERS = previous;
  }
});

it("ignores environment caps when the suite did not declare them", () => {
  const previousUser = process.env.MONOATLAS_TEST_WORKERS;
  const previousCi = process.env.MONOATLAS_CI_TEST_WORKERS;
  process.env.MONOATLAS_TEST_WORKERS = "invalid";
  process.env.MONOATLAS_CI_TEST_WORKERS = "invalid";
  try {
    expect(() => readTestBudgetInputs({ readUserLimit: false, readCiLimit: false })).not.toThrow();
    expect(readTestBudgetInputs({ readUserLimit: false, readCiLimit: false, ciLimit: 2 })).toMatchObject({
      userLimit: null, ciLimit: 2,
    });
  } finally {
    if (previousUser === undefined) delete process.env.MONOATLAS_TEST_WORKERS;
    else process.env.MONOATLAS_TEST_WORKERS = previousUser;
    if (previousCi === undefined) delete process.env.MONOATLAS_CI_TEST_WORKERS;
    else process.env.MONOATLAS_CI_TEST_WORKERS = previousCi;
  }
});

it("applies the local host budget and honors smaller CI and user limits", () => {
  const inputs = { availableParallelism: 12, availableMemoryMiB: 8192, ciLimit: 2 };
  expect(localTestBudget({ inputs }).maxWorkers).toBe(2);
  expect(localTestWorkers({ inputs: { ...inputs, userLimit: 1 } })).toBe(1);
  expect(() => localTestBudget({ inputs: { ...inputs, availableMemoryMiB: 1024 } })).toThrow("cannot fit");
});

it("keeps the adapter's preflight allocation in the controlled Vitest process", () => {
  expect(vitestProjectLimits({
    env: { MONOATLAS_VITEST_PROFILE_CONTEXT: "{}", GITHUB_ACTIONS: "true" },
    argv: ["vitest", "run", "--maxWorkers=2", "--maxConcurrency=1"],
  })).toEqual({ maxWorkers: 2, maxConcurrency: 1 });
});

it("checks combined heterogeneous worker trees and service overhead before parallel commands start", () => {
  const capacity = { maxWorkers: 8, memoryMiB: 8192, databaseConnections: 5, browserInstances: 2, childProcesses: 20 };
  const allocations = [
    { id: "analyzer", workers: 3, workerMiB: 1536, serviceMiB: 512, databaseConnections: 2, childProcesses: 7 },
    { id: "web", workers: 2, workerMiB: 1024, serviceMiB: 1024, browserInstances: 1, childProcesses: 4 },
  ];
  expect(validateTestBudgetAllocations(capacity, allocations)).toMatchObject({
    status: "resolved", totals: { workers: 5, memoryMiB: 8192, databaseConnections: 2, browserInstances: 1, childProcesses: 11 },
  });
});

it("detects two independent processes overallocating the same host's free capacity", () => {
  const decision = validateTestBudgetAllocations({ maxWorkers: 8, memoryMiB: 4096 }, [
    { id: "process-a", workers: 2, workerMiB: 1536, serviceMiB: 512 },
    { id: "process-b", workers: 2, workerMiB: 1536, serviceMiB: 512 },
  ]);
  expect(decision.status).toBe("over-budget");
  expect(decision.violations).toContainEqual({ resource: "memoryMiB", allocated: 7168, limit: 4096 });
});

it("separately rejects database, browser, child-process, and worker over-allocation", () => {
  const decision = validateTestBudgetAllocations({
    maxWorkers: 2, memoryMiB: 4096, databaseConnections: 1, browserInstances: 1, childProcesses: 2,
  }, [
    { id: "one", workers: 2, workerMiB: 1024, databaseConnections: 1, browserInstances: 1, childProcesses: 2 },
    { id: "two", workers: 1, workerMiB: 1024, databaseConnections: 1, browserInstances: 1, childProcesses: 1 },
  ]);
  expect(decision.violations.map(({ resource }) => resource)).toEqual([
    "workers", "databaseConnections", "browserInstances", "childProcesses",
  ]);
});

it("rejects duplicate allocation identities", () => {
  expect(() => validateTestBudgetAllocations({ maxWorkers: 2, memoryMiB: 4096 }, [
    { id: "same", workers: 1, workerMiB: 1024 },
    { id: "same", workers: 1, workerMiB: 1024 },
  ])).toThrow("duplicated");
});
