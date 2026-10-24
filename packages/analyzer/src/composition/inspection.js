import { inspectRepositoryPath as inspect } from "#src/application/inspection/inspect-repository-path.js";
import { observeInspectionTarget, locateInspectionFeature } from "#src/infrastructure/repository/path-inspection.js";
import { repositoryControlCoverage } from "#src/infrastructure/repository/control-coverage.js";
import { resolveArchitecturePolicyModel, getArchitecturePolicyInspection } from "#src/composition/policy-effects.js";

function inspectArchitecturePolicies({ reference, path, kind, coverage, feature }) {
  const model = resolveArchitecturePolicyModel({ references: [reference] });
  // A repository location has no feature owner. Keep a resolver's illustrative
  // feature out of both the effective contract and its explanation.
  if (!feature) model.effects = model.effects.filter((effect) => effect.scope === "repository");
  return getArchitecturePolicyInspection(model, { path, kind, coverage });
}

/** Synchronous inspection observes repository state without executing checks or extensions. */
export function inspectRepositoryPath({ root = process.cwd(), target } = {}) {
  return inspect({ root, target }, { observeInspectionTarget, locateInspectionFeature, repositoryControlCoverage, inspectArchitecturePolicies });
}
