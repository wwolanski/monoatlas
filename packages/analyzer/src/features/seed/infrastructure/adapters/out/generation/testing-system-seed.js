import { proposeTestingSystem } from "#src/features/architecture/domain/testing-system.js";

const variant = { id: "default", required: true, project: null, platform: "any", shards: [] };
const commonCapabilities = ["inventory", "imports", "quality", "discovery", "results"];

/** Create the explicit primary suite shape used by generated JavaScript/TypeScript projects. */
export function generatedTestSuite({ id, owner, kind, runner, runnerVersion, cwd, files, environment, config = null,
  sourceRoots = ["src"], prerequisites = [], environmentVariables, coverage = true }) {
  const reportsCoverage = runner !== "playwright" && coverage;
  const atRepositoryRoot = (value) => cwd === "." ? value : `${cwd}/${value}`;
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
export function generatedTestingSystem(config, suites, sourceRootsByOwner = {}, requirements = []) {
  // Seed projections can intentionally contain a staged architecture delta
  // (for example a new feature) that is not yet reflected in the owner list.
  // Test ownership needs only identity and physical roots, so do not reject
  // that proposal by running full repository validation here.
  const model = { apiVersion: "monoatlas.repository-model/v1", workspaces: structuredClone(config.workspaces),
    applications: Object.entries(config.applications ?? {}).map(([id, value]) => {
      const root = config.workspaces[value.workspaceId]?.root ?? ".";
      const source = value.architecture?.directories?.source ?? "src";
      return { ...structuredClone(value), id, root, paths: { source: root === "." ? source : `${root}/${source}` } };
    }),
    packages: Object.entries(config.packages ?? {}).map(([id, value]) => ({ ...structuredClone(value), id,
      root: config.workspaces[value.workspaceId]?.root ?? "." })),
    technical: Object.entries(config.technical ?? {}).map(([id, value]) => ({ ...structuredClone(value), id,
      root: config.workspaces[value.workspaceId]?.root ?? "." })),
  };
  const primary = suites.map((suite) => ({ suite: suite.id, variants: suite.variants.map(({ id }) => id) }));
  const scopeOwners = [...new Set(suites.map(({ owner }) => owner))];
  return proposeTestingSystem(model, { sourceRootsByOwner, suites,
    gates: primary.length ? [{ id: "generated-primary", requiredSuites: primary,
      scopeOwners, requiredCapabilities: commonCapabilities,
      policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }] : [],
    requirements, quarantine: [], deviations: [] });
}
