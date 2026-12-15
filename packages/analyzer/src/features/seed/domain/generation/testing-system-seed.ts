import type { RepositoryModelConfig, TestingSystemDeclaration } from "#src/features/architecture/index.js";
import { proposeTestingSystem, proposeTestingSystemV2, resolveVitestPolicy } from "#src/features/architecture/index.js";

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
  return { id, owner, kind, runner, runnerVersion, cwd, config: config ? atRepositoryRoot(config) : null,
    bridgeVersion: runner === "external" ? "monoatlas.test-bridge/v1" : null, command: null,
    retryPolicy: { retries: 0 },
    requiredCapabilities: reportsCoverage ? [...commonCapabilities, "coverage"] : commonCapabilities,
    files: { include: files.map(atRepositoryRoot), exclude: [] }, timeoutMs: 120_000, environment,
    participants: [], variants: [{ ...variant }], prerequisites: prerequisites.map((item) => ({ ...item, argv: [...item.argv] })),
    ...(environmentVariables ? { environmentVariables: structuredClone(environmentVariables) } : {}),
    coverage: { mode: reportsCoverage ? "report" : "none", metrics: reportsCoverage ? ["lines", "branches", "functions", "statements"] : [],
      thresholds: {}, include: reportsCoverage ? sourceRoots.map((sourceRoot) => `${atRepositoryRoot(sourceRoot)}/**/*.{js,jsx,ts,tsx,mjs,mts,cjs,cts}`) : [], exclude: [] } };
}

/** Publish the seed's explicit owner mirror and gate every generated primary suite. */
export function generatedTestingSystem(
  config: RepositoryModelConfig, suites: readonly TestingSystemDeclaration["suites"][number][],
  sourceRootsByOwner: Record<string, readonly string[]> = {},
  requirements: TestingSystemDeclaration["requirements"] = [],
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
  const primary = suites.map((suite) => ({ suite: suite.id, variants: suite.variants.map(({ id }) => id) }));
  const scopeOwners = [...new Set(suites.map(({ owner }) => owner))];
  const proposal = proposeTestingSystem(model, { sourceRootsByOwner, suites,
    gates: primary.length ? [{ id: "generated-primary", requiredSuites: primary,
      scopeOwners, requiredCapabilities: commonCapabilities,
      policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }] : [],
    requirements, quarantine: [], deviations: [] });
  return config.testingSystem?.apiVersion === "monoatlas.testing-system/v2"
    ? proposeTestingSystemV2(proposal, resolveVitestPolicy(config.testingSystem)) : proposal;
}
