import { analyzeWorkspace } from "#src/application/analysis/analyze-workspace.js";
import { discoverWorkspaceInventory, workspaceInputFingerprint } from "#src/infrastructure/repository/workspace-inventory.js";
import { observeWorkspaceImports } from "#src/infrastructure/repository/workspace-imports.js";
import { checkWorkspaceGraph } from "#src/infrastructure/repository/checks/workspace-graph.js";
import { discoverWorkspaceProjects } from "#src/infrastructure/typescript/workspace-projects.js";
import { runWorkspaceTools } from "#src/composition/workspace-tools.js";
import { runWorkspaceClientAnalysis } from "#src/composition/workspace-client-analysis.js";
import { runWorkspaceServerAnalysis } from "#src/composition/workspace-server-analysis.js";
import { runWorkspaceSystemAnalysis } from "#src/composition/workspace-system-analysis.js";
import { runWorkspaceTestingAnalysis } from "#src/composition/workspace-testing-analysis.js";
import { runWorkspaceProviderPool } from "#src/infrastructure/repository/provider-pool.js";
import { measureAnalysisStage, fingerprintAnalysisEvidence } from "#src/infrastructure/repository/analysis-measurement.js";
import { describeAnalysisToolchain } from "#src/infrastructure/repository/analysis-toolchain.js";
import { validatePolicyEffectRegistry } from "#src/composition/policy-effects.js";
import { runWorkspaceExtensionChecks } from "#src/composition/workspace-extension-checks.js";
import { createResolverContext } from "#src/infrastructure/repository/resolver-context.js";

export function analyzeRepositoryWorkspace(context) {
  return analyzeWorkspace({ discover: discoverWorkspaceInventory, createResolverContext,
    fingerprint: (root, observedPaths = []) => workspaceInputFingerprint(root, observedPaths, context.config),
    discoverProjects: discoverWorkspaceProjects, observe: observeWorkspaceImports, evaluate: checkWorkspaceGraph,
    runTools: runWorkspaceTools, runClients: runWorkspaceClientAnalysis, runServers: runWorkspaceServerAnalysis,
    runSystem: runWorkspaceSystemAnalysis, runProviders: runWorkspaceProviderPool,
    runTesting: runWorkspaceTestingAnalysis,
    runExtensionChecks: runWorkspaceExtensionChecks,
    measure: measureAnalysisStage, describeToolchain: describeAnalysisToolchain,
    validateExtensionRegistry: (registry) => validatePolicyEffectRegistry(undefined, registry),
    evidenceFingerprint: fingerprintAnalysisEvidence }, context);
}
