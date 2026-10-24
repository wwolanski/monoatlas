import { inspectRepositoryPath as inspect } from "#src/application/inspection/inspect-repository-path.js";
import { observeInspectionTarget, locateInspectionFeature } from "#src/infrastructure/repository/path-inspection.js";
import { repositoryControlCoverage } from "#src/infrastructure/repository/control-coverage.js";

/** Synchronous inspection observes repository state without executing checks or extensions. */
export function inspectRepositoryPath({ root = process.cwd(), target } = {}) {
  return inspect({ root, target }, { observeInspectionTarget, locateInspectionFeature, repositoryControlCoverage });
}
