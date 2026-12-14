import type { RepositoryModelInspection, RepositoryModelConfig } from "#src/features/architecture/index.js";
import { resolveRepositoryOwner } from "#src/features/architecture/index.js";
import { inspectRepositoryModelReference, projectModelReference } from "#src/features/architecture/inspection.js";
import { previewArchitectureDecision } from "#src/features/changes/preview.js";
import { resolveRepositoryConfig } from "#src/features/configuration/index.js";
import { inspectRepositoryPath } from "#src/features/inspection/application/inspect-repository-path.js";
import type { InspectionRequest, PathObservation } from "#src/features/inspection/application/ports/out/types/inspection-port.js";
import { repositoryControlCoverage } from "#src/features/inspection/composition/control-coverage.js";
import { observeInspectionPath, observeInspectionTarget, observePackageRoleDirectories } from "#src/features/inspection/infrastructure/adapters/out/path-inspection-adapter.js";

type PathInspection = RepositoryModelInspection & Pick<PathObservation, "existence"> & { root: string };
type DecisionPreview = Omit<ReturnType<typeof previewArchitectureDecision>, "candidate"> & {
  root: string;
  path: string;
  repositoryOwner: RepositoryModelInspection["owner"];
  repositoryScope: RepositoryModelInspection["scope"];
  candidate: RepositoryModelConfig | null;
};
type InspectionOptions = Pick<InspectionRequest, "target"> & Partial<Pick<InspectionRequest, "root">>;
type ProjectionOptions = NonNullable<Parameters<typeof inspectRepositoryModelReference>[2]>;
type CoverageInput = Parameters<NonNullable<ProjectionOptions["resolveCoverage"]>>[0] & { root: string };

function resolveCoverage({ path, ruleApplications, rules, relatedRules, tooling, architecture, root }: CoverageInput) {
  return repositoryControlCoverage({
    config: { ...tooling, architecture, rules, root } as Parameters<typeof repositoryControlCoverage>[0]["config"], path,
    rules: [...new Set([...relatedRules, ...ruleApplications.map((application) => application.ruleId)])],
    ruleApplications: { applications: ruleApplications },
  });
}

/** Synchronous inspection observes repository state without executing checks or extensions.
 * @param {{ root?: string, target: string }} [options]
 */
function inspectRepositoryPathAtTarget({ root = process.cwd(), target }: InspectionOptions): PathInspection {
  const observed = observeInspectionTarget({ root, target });
  return inspectResolvedPath(observed, resolveRepositoryConfig(observed.parsed, observed.directory));
}
export { inspectRepositoryPathAtTarget as inspectRepositoryPath };

/** A symbol lookup can select another path under the same validated configuration. */
export function inspectResolvedPath(initial: ReturnType<typeof observeInspectionTarget>, config: ReturnType<typeof resolveRepositoryConfig>, selectedPath = initial.relativePath): PathInspection {
  const observed = selectedPath === initial.relativePath ? initial
    : { ...initial, ...observeInspectionPath({ root: initial.repositoryRoot, target: selectedPath }) };
  return inspectRepositoryPath({ observed, model: config.model }, {
    observePackageRoleDirectories, projectModelReference, inspectRepositoryModelReference, resolveCoverage,
  });
}

/** Resolve the actual application before previewing its catalog decision.
 * @param {{ root?: string, target: string, decision: string, value: string }} [options]
 */
export function previewRepositoryDecision({ root = process.cwd(), target, decision, value }: InspectionOptions & { decision: string; value: string }): DecisionPreview {
  const observed = observeInspectionTarget({ root, target });
  const config = resolveRepositoryConfig(observed.parsed, observed.directory);
  const location = resolveRepositoryOwner(config.model, observed.relativePath);
  const application = config.model.applications.find((entry) => entry.id === location.applicationId);
  if (application?.profile.id === "node-server") {
    throw Object.assign(new TypeError("Use matlas options <path> to inspect server choices and matlas help plan configure-server to plan a change."),
      { stage: "inspection", code: "SERVER_DECISION_PREVIEW_UNSUPPORTED" });
  }
  if (!application || application.profile.id !== "react-client") {
    throw new TypeError("Decision previews require a path owned by a React application. Inspect the owning package or server and use its supported change operation.");
  }
  const paths = { source: application.paths.source, features: application.paths.units,
    tests: application.paths.tests, packages: null, tsconfig: (config.tooling.paths as { tsconfig: string }).tsconfig };
  const preview = previewArchitectureDecision({ architecture: application.architecture as NonNullable<Parameters<typeof previewArchitectureDecision>[0]>["architecture"], paths,
    rules: { ...config.tooling.rules, ...application.rules }, decision, value,
    featureNames: application.units.map((unit) => unit.id),
    ...(location.unitId ? { featureName: location.unitId } : {}) });
  const candidate = preview.candidate ? structuredClone(observed.parsed) : null;
  if (candidate) {
    Object.assign(candidate.applications[application.id], { architecture: preview.candidate });
    resolveRepositoryConfig(candidate, observed.directory);
  }
  return { ...preview, root: observed.repositoryRoot, path: observed.relativePath,
    repositoryOwner: location.owner, repositoryScope: location.scope, candidate };
}
