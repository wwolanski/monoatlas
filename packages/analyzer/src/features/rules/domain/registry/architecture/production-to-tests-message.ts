import { configuredWithInputs } from "#src/features/rules/domain/registry/architecture/definition-inputs.js";
import { productionToTests } from "#src/features/rules/domain/registry/architecture/production-to-tests.js";

export const productionToTestsMessage = configuredWithInputs({ ...productionToTests, executors: [...productionToTests.executors, {
  provider: "monoatlas", integration: "native", rule: "workspace-graph", file: "src/features/analysis/infrastructure/checks/workspace-graph.js",
}] }, [
  { path: "workspaceGraph.packageContractFacts.productionRoots[]", role: "production-scope", description: "Production application source files seed native value-dependency traversal." },
  { path: "workspaceGraph.packageContractFacts.testOnlyPaths[]", role: "test-classification", description: "Recognized test-only source targets are reused for this existing production-to-test requirement." },
  { path: "externalPackages.<name>.version", role: "installed-version-contract", description: "Reviewed external capability metadata applies only when this exact version matches the resolved installed package version." },
  { path: "externalPackages.<name>.entries.<subpath>", role: "external-entry-contract", description: "Explicit capabilities and kind describe only this reviewed public entry; absent declarations and undeclared subpaths remain unknown." },
  { path: "workspaceGraph.edges[]", role: "dependency-edge", description: "Resolved value edges provide the reachability chain; type-only and unknown edges remain distinct." },
]);
