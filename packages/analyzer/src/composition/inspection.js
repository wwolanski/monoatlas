import { inspectRepositoryPath as inspect } from "#src/application/inspection/inspect-repository-path.js";
import { observeInspectionTarget, locateInspectionFeature, locateInspectionPackage, observePackageRoleDirectories } from "#src/infrastructure/repository/path-inspection.js";
import { repositoryControlCoverage } from "#src/infrastructure/repository/control-coverage.js";
import { resolveArchitecturePolicyModel, getArchitecturePolicyInspection } from "#src/composition/policy-effects.js";
import { resolveRepositoryConfig } from "#src/domain/configuration/repository-config.js";
import { previewArchitectureDecision } from "#src/composition/decision-preview.js";
import { resolveRuleApplications } from "#src/composition/rule-applications.js";
import { ruleApplicationReferences } from "#src/infrastructure/repository/rule-application-context.js";
import { packageRoleContexts } from "#src/infrastructure/repository/package-context.js";
import { inspectRepositoryModelPath } from "#src/composition/repository-model.js";

function inspectPackageApplications({ config, packageContext, path }) {
  const packageRoles = packageRoleContexts(config, config.root).filter((context) => context.packagePath === packageContext.path &&
    (path === context.path || path.startsWith(`${context.path}/`)));
  const model = resolveRuleApplications({ packageRoles, rules: config.rules });
  model.applications = model.applications.filter((application) => application.target.owner === packageContext.name);
  return model;
}

function inspectArchitecturePolicies({ reference, path, kind, coverage, feature, rules }) {
  const model = resolveArchitecturePolicyModel({ references: [reference] });
  // A repository location has no feature owner. Keep a resolver's illustrative
  // feature out of both the effective contract and its explanation.
  if (!feature) model.effects = model.effects.filter((effect) => effect.scope === "repository");
  const applications = resolveRuleApplications({ references: [reference], rules });
  applications.applications = applications.applications.filter((application) => (feature || application.scope === "repository") &&
    application.target.paths.some((target) => target === "." || path === target || path.startsWith(`${target}/`)));
  return { ...getArchitecturePolicyInspection(model, { path, kind, coverage }), applications };
}

/** Synchronous inspection observes repository state without executing checks or extensions. */
export function inspectRepositoryPath({ root = process.cwd(), target } = {}) {
  return inspect({ root, target }, { observeInspectionTarget, locateInspectionFeature, locateInspectionPackage, observePackageRoleDirectories, repositoryControlCoverage, inspectArchitecturePolicies, inspectPackageApplications, inspectRepositoryModelPath });
}

/** Read the persisted configuration and identify an owner without loading extensions. */
export function previewRepositoryDecision({ root = process.cwd(), target, decision, value } = {}) {
  const observed = observeInspectionTarget({ root, target });
  if (observed.parsed?.configVersion === 2) throw new TypeError("Decision mutation previews for configuration v2 require the R8 change contract. Use options without --decision/--value to inspect the current owner.");
  const config = resolveRepositoryConfig(observed.parsed, observed.directory);
  const { feature, validFeature } = locateInspectionFeature({ ...observed, config });
  const featureNames = ruleApplicationReferences(config).flatMap(({ nodes }) => nodes.filter(({ role }) => role === "feature").map(({ owner }) => owner));
  const preview = previewArchitectureDecision({ architecture: config.architecture, paths: config.paths,
    rules: config.rules, decision, value, featureNames, ...(validFeature ? { featureName: feature.name } : {}) });
  return { ...preview, root: observed.repositoryRoot, path: observed.relativePath,
    candidate: preview.candidate ? { ...observed.parsed, architecture: preview.candidate } : null };
}
