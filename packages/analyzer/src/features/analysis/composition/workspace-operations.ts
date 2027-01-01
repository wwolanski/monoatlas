import type { WorkspaceContext, WorkspaceOperations } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { describeAnalysisToolchain } from "#src/features/analysis/composition/analysis-toolchain.js";
import type { WorkspaceRuntime } from "#src/features/analysis/composition/analysis.types.js";
import { discoverWorkspaceProjects } from "#src/features/analysis/composition/operations/projects.js";
import type { workspaceCache } from "#src/features/analysis/composition/workspace-cache.js";
import { runWorkspaceExtensionChecks } from "#src/features/analysis/composition/workspace-extension-checks.js";
import { runWorkspaceOwnerChecks } from "#src/features/analysis/composition/workspace-owner-checks.js";
import { uiAffectedPolicyContext } from "#src/features/analysis/composition/workspace-owner-ui-styles.js";
import { runWorkspacePackagePorts } from "#src/features/analysis/composition/workspace-package-ports.js";
import { providerOperations } from "#src/features/analysis/composition/workspace-provider-dispatch.js";
import { prepareProviders } from "#src/features/analysis/composition/workspace-provider-preparation.js";
import { createSerialProviderRunner } from "#src/features/analysis/composition/workspace-provider-serial.js";
import { lintFileObservationAdapter } from "#src/features/analysis/infrastructure/adapters/out/eslint/lint-file-observation-adapter.js";
import { checkWorkspaceGraph } from "#src/features/analysis/infrastructure/checks/workspace-graph.js";
import { createOperationCollector } from "#src/features/analysis/infrastructure/operation-contracts/collect.js";
import { measureAnalysisStage, fingerprintAnalysisEvidence } from "#src/features/analysis/infrastructure/repository/analysis-measurement.js";
import type { checkResources } from "#src/features/analysis/infrastructure/repository/check-resources.js";
import { validatePolicyEffectRegistry } from "#src/features/architecture/policies.js";
import { readCodeGraphGitignore } from "#src/features/repository/observations.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { observeSemanticPortTypes } from "#src/features/repository/typescript.js";
import { workspaceInputFingerprint } from "#src/features/repository/workspace.js";

type Resources = ReturnType<typeof checkResources>["resources"] & { capacity?: number };
export function createWorkspaceOperations(context: WorkspaceContext, runtime: WorkspaceRuntime, resources: Resources | undefined, state: ReturnType<typeof workspaceCache>): WorkspaceOperations {
  const { cache, discover, observe, finish, providerIdentity } = state;
  return { discover, ...lintFileObservationAdapter, createResolverContext, finish, providerIdentity, cleanupFailures: runtime.cleanupFailures,
    fingerprint: (root, observedPaths = []) => workspaceInputFingerprint(root, observedPaths, context.config,
      { fileDigests: cache?.fileDigests, ignoredPaths: new Map<string, boolean>() }),
    discoverProjects: discoverWorkspaceProjects, observeSemanticPortTypes: (root, projects) => observeSemanticPortTypes(root, projects, cache),
    observe, evaluate: checkWorkspaceGraph, runOwnerChecks: runWorkspaceOwnerChecks, affectedPolicyContext: uiAffectedPolicyContext,
    readCodeGraphGitignore, createOperationCollector,
    ...providerOperations,
    prepareProviders: (request) => prepareProviders(request, cache, resources, runtime),
    runProviders: createSerialProviderRunner(runtime),
    runExtensionChecks: runWorkspaceExtensionChecks,
    runPackagePorts: runWorkspacePackagePorts,
    measure: measureAnalysisStage, describeToolchain: describeAnalysisToolchain,
    validateExtensionRegistry: (registry) => validatePolicyEffectRegistry(undefined, registry),
    evidenceFingerprint: fingerprintAnalysisEvidence };
}
