import type { RepositoryModelConfig, TestingSystemDeclaration } from "#src/features/architecture/index.js";
import { createVitestPolicy, proposeTestingSystem, proposeTestingSystemV2, resolveVitestPolicy } from "#src/features/architecture/index.js";

const variant = { id: "default", required: true, project: null, platform: "any" as const, shards: [] };
const commonCapabilities: TestingSystemDeclaration["suites"][number]["requiredCapabilities"][number][] = ["inventory", "imports", "quality", "discovery", "results"];

/** Create the explicit primary suite shape used by generated JavaScript/TypeScript projects. */
export function generatedTestSuite({ id, owner, kind, runner, runnerVersion, cwd, files, environment, config = null,
  sourceRoots = ["src"], prerequisites = [], environmentVariables, coverage = true }: {
  readonly id: string;
  readonly owner: TestingSystemDeclaration["suites"][number]["owner"];
  readonly kind: TestingSystemDeclaration["suites"][number]["kind"];
  readonly runner: TestingSystemDeclaration["suites"][number]["runner"];
  readonly runnerVersion: string;
  readonly cwd: string;
  readonly files: readonly string[];
  readonly environment: TestingSystemDeclaration["suites"][number]["environment"];
  readonly config?: string | null;
  readonly sourceRoots?: readonly string[];
  readonly prerequisites?: readonly { readonly argv: readonly string[]; readonly cwd: string; readonly timeoutMs: number }[];
  readonly environmentVariables?: TestingSystemDeclaration["suites"][number]["environmentVariables"];
  readonly coverage?: boolean;
}): TestingSystemDeclaration["suites"][number] {
  const reportsCoverage = runner !== "playwright" && coverage;
  const atRepositoryRoot = (value: string) => cwd === "." ? value : `${cwd}/${value}`;
  const budgetEnvironment = runner === "external" ? undefined : {
    MONOATLAS_TEST_WORKERS: { classification: "public" as const, required: false },
    MONOATLAS_CI_TEST_WORKERS: { classification: "public" as const, required: false },
  };
  return { id, owner, kind, runner, runnerVersion, cwd, config: config ? atRepositoryRoot(config) : null,
    bridgeVersion: runner === "external" ? "monoatlas.test-bridge/v1" : null, command: null,
    retryPolicy: { retries: 0 },
    requiredCapabilities: reportsCoverage ? [...commonCapabilities, "coverage"] : commonCapabilities,
    files: { include: files.map(atRepositoryRoot), exclude: [] }, timeoutMs: 120_000, environment,
    participants: [], variants: [{ ...variant }], prerequisites: prerequisites.map((item) => ({ ...item, argv: [...item.argv] })),
    ...(budgetEnvironment ? { environmentVariables: { ...budgetEnvironment, ...structuredClone(environmentVariables ?? {}) } } :
      environmentVariables ? { environmentVariables: structuredClone(environmentVariables) } : {}),
    coverage: { mode: reportsCoverage ? "report" : "none", metrics: reportsCoverage ? ["lines", "branches", "functions", "statements"] : [],
      thresholds: {}, include: reportsCoverage ? sourceRoots.map((sourceRoot) => `${atRepositoryRoot(sourceRoot)}/**/*.{js,jsx,ts,tsx,mjs,mts,cjs,cts}`) : [], exclude: [] } };
}

/** Publish the seed's explicit owner mirror and gate every generated primary suite. */
export function generatedTestingSystem(
  config: RepositoryModelConfig, suites: readonly TestingSystemDeclaration["suites"][number][],
  sourceRootsByOwner: Record<string, readonly string[]> = {},
  requirements?: TestingSystemDeclaration["requirements"],
  primaryGateSuiteIds?: readonly string[],
): TestingSystemDeclaration {
  // Seed projections can intentionally contain a staged architecture delta
  // (for example a new feature) that is not yet reflected in the owner list.
  // Test ownership needs only identity and physical roots, so do not reject
  // that proposal by running full repository validation here.
  const model = { apiVersion: "monoatlas.repository-model/v1", workspaces: structuredClone(config.workspaces),
    applications: Object.entries(config.applications ?? {}).map(([id, value]) => {
      const root = config.workspaces[value.workspaceId]?.root ?? ".";
      const source = (value.architecture && "directories" in value.architecture ? value.architecture.directories.source : undefined) ?? "src";
      return { ...structuredClone(value), id, root, paths: { source: root === "." ? source : `${root}/${source}` } };
    }),
    packages: Object.entries(config.packages ?? {}).map(([id, value]) => ({ ...structuredClone(value), id,
      root: config.workspaces[value.workspaceId]?.root ?? "." })),
    technical: Object.entries(config.technical ?? {}).map(([id, value]) => ({ ...structuredClone(value), id,
      root: config.workspaces[value.workspaceId]?.root ?? "." })),
  };
  const gateSuites = primaryGateSuiteIds === undefined ? suites : suites.filter(({ id }) => primaryGateSuiteIds.includes(id));
  const missingGateSuites = primaryGateSuiteIds?.filter((id) => !suites.some((suite) => suite.id === id)) ?? [];
  if (missingGateSuites.length) throw new TypeError(`The generated primary gate references undeclared suites: ${missingGateSuites.join(", ")}.`);
  const primary = gateSuites.map((suite) => ({ suite: suite.id, variants: suite.variants.map(({ id }) => id) }));
  const scopeOwners = [...new Set(gateSuites.map(({ owner }) => owner))];
  const existing = config.testingSystem;
  const proposal = proposeTestingSystem(model, { sourceRootsByOwner, suites,
    gates: primary.length ? [{ id: "generated-primary", requiredSuites: primary,
      scopeOwners, requiredCapabilities: commonCapabilities,
      policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }] : [],
    requirements: requirements ?? existing?.requirements ?? [],
    quarantine: existing?.apiVersion === "monoatlas.testing-system/v3" ? existing.quarantine : [],
    deviations: existing?.apiVersion === "monoatlas.testing-system/v3" ? existing.deviations : [] });
  if (existing?.apiVersion === "monoatlas.testing-system/v2") {
    return proposeTestingSystemV2(proposal, resolveVitestPolicy(existing));
  }
  if (existing?.apiVersion === "monoatlas.testing-system/v1") return proposal;

  const previousV3 = existing?.apiVersion === "monoatlas.testing-system/v3" ? existing : null;
  const vitestSuites = suites.filter((suite) => suite.runner === "vitest");
  const vitestPolicy = previousV3 ? resolveVitestPolicy(previousV3) : vitestSuites.length ? createVitestPolicy(1) : null;
  const recommendedSuites = suites.map((suite) => {
    const previous = previousV3?.suites.find(({ id }) => id === suite.id);
    const executionPolicy = previous && Object.hasOwn(previous, "executionPolicy")
      ? previous.executionPolicy
      : suite.runner === "external" || (suite.runner === "vitest" && vitestPolicy === null) ? null : {
        environmentProof: suite.runner === "vitest" ? "project" as const : "none" as const,
        maxWorkers: 1,
        maxConcurrency: null,
        budget: null,
      };
    return { ...suite, executionPolicy,
      ...(previousV3 && previous?.environmentVariables ? { environmentVariables: { ...suite.environmentVariables, ...structuredClone(previous.environmentVariables) } } : {}) };
  });
  const version3: TestingSystemDeclaration = {
    ...proposal,
    apiVersion: "monoatlas.testing-system/v3",
    vitestPolicy,
    suites: recommendedSuites,
    gates: [
      ...(previousV3?.gates.filter(({ id }) => id !== "generated-primary") ?? []),
      ...proposal.gates.map((gate) => {
        const previous = previousV3?.gates.find(({ id }) => id === gate.id);
        return previous ? { ...gate, policy: structuredClone(previous.policy) } : gate;
      }),
    ],
  };
  return version3;
}
