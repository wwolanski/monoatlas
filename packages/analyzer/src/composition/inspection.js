import { inspectRepositoryPath as inspect } from "#src/application/inspection/inspect-repository-path.js";
import { repositoryControlCoverage } from "#src/composition/control-coverage.js";
import { previewArchitectureDecision } from "#src/composition/decision-preview.js";
import { inspectRepositoryModelPath } from "#src/composition/repository-model.js";
import { resolveRepositoryOwner } from "#src/domain/architecture/repository-model.js";
import { resolveRepositoryConfig } from "#src/domain/configuration/resolve-config.js";
import { observeInspectionTarget, observePackageRoleDirectories } from "#src/infrastructure/repository/path-inspection.js";

function resolveCoverage({ path, ruleApplications, rules, relatedRules, tooling, architecture, root }) {
  return repositoryControlCoverage({
    config: { ...tooling, architecture, rules, root }, path,
    rules: [...new Set([...relatedRules, ...ruleApplications.map((application) => application.ruleId)])],
    ruleApplications: { applications: ruleApplications },
  });
}

/** Synchronous inspection observes repository state without executing checks or extensions. */
export function inspectRepositoryPath({ root = process.cwd(), target } = {}) {
  return inspect({ root, target }, { observeInspectionTarget, observePackageRoleDirectories, inspectRepositoryModelPath, resolveRepositoryConfig, resolveCoverage });
}

/** Resolve the actual application before previewing its catalog decision. */
export function previewRepositoryDecision({ root = process.cwd(), target, decision, value } = {}) {
  const observed = observeInspectionTarget({ root, target });
  const config = resolveRepositoryConfig(observed.parsed, observed.directory);
  const location = resolveRepositoryOwner(config.model, observed.relativePath);
  const application = config.model.applications.find((entry) => entry.id === location.applicationId);
  if (application?.profile.id === "node-server") {
    throw Object.assign(new TypeError("Use repoatlas options <path> to inspect server choices and repoatlas help plan configure-server to plan a change."),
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
