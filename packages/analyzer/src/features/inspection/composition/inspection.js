import { resolveRepositoryOwner } from "#src/features/architecture/index.js";
import { inspectRepositoryModelReference, projectModelReference } from "#src/features/architecture/inspection.js";
import { previewArchitectureDecision } from "#src/features/changes/preview.js";
import { resolveRepositoryConfig } from "#src/features/configuration/index.js";
import { inspectRepositoryPath as inspect } from "#src/features/inspection/application/inspect-repository-path.js";
import { repositoryControlCoverage } from "#src/features/inspection/composition/control-coverage.js";
import { observeInspectionPath, observeInspectionTarget, observePackageRoleDirectories } from "#src/features/inspection/infrastructure/adapters/out/path-inspection-adapter.js";

function resolveCoverage({ path, ruleApplications, rules, relatedRules, tooling, architecture, root }) {
  return repositoryControlCoverage({
    config: { ...tooling, architecture, rules, root }, path,
    rules: [...new Set([...relatedRules, ...ruleApplications.map((application) => application.ruleId)])],
    ruleApplications: { applications: ruleApplications },
  });
}

/** Synchronous inspection observes repository state without executing checks or extensions.
 * @param {{ root?: string, target: string }} [options]
 */
export function inspectRepositoryPath({ root = process.cwd(), target } = {}) {
  const observed = observeInspectionTarget({ root, target });
  return inspectResolvedPath(observed, resolveRepositoryConfig(observed.parsed, observed.directory));
}

/** A symbol lookup can select another path under the same validated configuration. */
export function inspectResolvedPath(initial, config, selectedPath = initial.relativePath) {
  const observed = selectedPath === initial.relativePath ? initial
    : { ...initial, ...observeInspectionPath({ root: initial.repositoryRoot, target: selectedPath }) };
  return inspect({ observed, model: config.model }, {
    observePackageRoleDirectories, projectModelReference, inspectRepositoryModelReference, resolveCoverage,
  });
}

/** Resolve the actual application before previewing its catalog decision.
 * @param {{ root?: string, target: string, decision: string, value: unknown }} [options]
 */
export function previewRepositoryDecision({ root = process.cwd(), target, decision, value } = {}) {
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
    tests: application.paths.tests, packages: null, tsconfig: config.tooling.paths.tsconfig };
  const preview = previewArchitectureDecision({ architecture: application.architecture, paths,
    rules: { ...config.tooling.rules, ...application.rules }, decision, value,
    featureNames: application.units.map((unit) => unit.id),
    ...(location.unitId ? { featureName: location.unitId } : {}) });
  const candidate = preview.candidate ? structuredClone(observed.parsed) : null;
  if (candidate) {
    candidate.applications[application.id].architecture = preview.candidate;
    resolveRepositoryConfig(candidate, observed.directory);
  }
  return { ...preview, root: observed.repositoryRoot, path: observed.relativePath,
    repositoryOwner: location.owner, repositoryScope: location.scope, candidate };
}
