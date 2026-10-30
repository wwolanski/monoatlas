import { getArchitectureOptions } from "#src/domain/architecture/decision-options.js";
import { createReferenceArchitecture } from "#src/domain/architecture/reference.js";
import { getNodeInspection, resolveArchitecturePath } from "#src/domain/architecture/node-inspection.js";
import { resolveRepositoryConfig } from "#src/domain/configuration/repository-config.js";
import { createPortAdapterGraph, getDeclaredPortAdapterRelations } from "#src/domain/architecture/port-adapter-relations.js";
import { inspectPackageContext } from "#src/domain/architecture/package-inspection.js";

function unsupportedArchitecture(architecture) {
  if (architecture === undefined || architecture === null) return "no-profile";
  if (typeof architecture !== "object" || Array.isArray(architecture)) return null;
  if (architecture.profile !== undefined && architecture.profile !== "feature-layered") return "unsupported-profile";
  if (architecture.version !== undefined && architecture.version !== 2 && Number.isInteger(architecture.version)) return "unsupported-version";
  return null;
}

/**
 * Inspect architectural intent without executing checks or repository code.
 * @param {object} input Starting root and requested target path.
 * @param {object} operations Synchronous observation, feature lookup and coverage projection.
 * Observation validates the target and returns its canonical repository-relative
 * address, existence and raw configuration. Feature lookup uses a fresh resolver.
 */
export function inspectRepositoryPath({ root, target }, { observeInspectionTarget, locateInspectionFeature, locateInspectionPackage, observePackageRoleDirectories, repositoryControlCoverage, inspectArchitecturePolicies, inspectPackageApplications, inspectRepositoryModelPath }) {
  const { repositoryRoot, absoluteTarget, existence, directory, parsed, relativePath } = observeInspectionTarget({ root, target });
  if (parsed?.configVersion === 2) return { ...inspectRepositoryModelPath(parsed, relativePath,
    { directories: observePackageRoleDirectories?.(repositoryRoot, parsed) ?? null }), root: repositoryRoot, existence };
  const unsupported = unsupportedArchitecture(parsed?.architecture);
  const result = {
    apiVersion: "repoatlas.path-inspection/v3",
    root: repositoryRoot,
    path: relativePath,
    status: unsupported,
    existence,
    architecture: parsed?.architecture ? { profile: parsed.architecture.profile ?? "feature-layered", version: parsed.architecture.version ?? null } : null,
    feature: null,
    package: null,
    node: null,
    module: null,
    context: { rules: [], reviews: [], decisions: [], presets: [], policies: [], flows: [] },
    analysis: { status: "not-run" },
    portsAndAdapters: createPortAdapterGraph(),
    options: null,
    coverage: null,
    policy: null,
    applications: null,
  };
  if (unsupported && unsupported !== "no-profile") return result;
  const config = resolveRepositoryConfig(parsed, directory);
  const packageContext = locateInspectionPackage?.({ absoluteTarget, repositoryRoot, config });
  if (packageContext) {
    const reference = config.architecture ? createReferenceArchitecture({ architecture: config.architecture, paths: config.paths }) : null;
    const { node, context } = inspectPackageContext(packageContext, reference?.policyBindings);
    result.package = packageContext;
    result.node = node;
    result.context = context;
    result.status = result.path === node.path ? existence.exists ? "declared" : "missing-declared" : "within-boundary";
    result.applications = inspectPackageApplications({ config, packageContext, path: result.path });
    result.coverage = repositoryControlCoverage({ config, rules: context.rules, reviews: context.reviews, path: result.path, ruleApplications: result.applications });
    return result;
  }
  if (!config.architecture) return result;
  result.architecture = { profile: config.architecture.profile, version: config.architecture.version };
  const { feature, validFeature, path: featurePath } = locateInspectionFeature({ absoluteTarget, repositoryRoot, existence, config });
  const reference = createReferenceArchitecture({ architecture: config.architecture, paths: config.paths, ...(validFeature ? { featureName: feature.name } : {}) });
  const match = resolveArchitecturePath(reference, result.path, existence.exists ? existence.kind : "unknown");
  result.status = match.kind === "declared" && !existence.exists ? "missing-declared" : match.kind;
  if (!validFeature && feature) return { ...result, status: "unrecognized" };
  result.feature = validFeature ? { name: feature.name, path: featurePath } : null;
  if (validFeature) result.portsAndAdapters = getDeclaredPortAdapterRelations(reference);
  result.node = match.node;
  if (match.node) {
    const owner = match.node.module ?? match.node.role;
    result.module = reference.moduleRecord.find((module) => module.id === owner && (validFeature || module.scope === "repository")) ?? null;
    // Repository locations must not inherit an invented example feature's choices.
    const repositoryOrigin = (origin) => origin.kind === "blueprint" || origin.scope === "repository";
    const policies = validFeature ? reference.policyBindings : reference.policyBindings
      .map((policy) => ({ ...policy, origins: policy.origins.filter(repositoryOrigin) })).filter((policy) => policy.origins.length);
    const flows = validFeature ? reference.flows : reference.flows
      .map((flow) => ({ ...flow, origins: flow.origins.filter(repositoryOrigin) })).filter((flow) => flow.origins.length);
    result.context = getNodeInspection(match.node, validFeature ? reference.decisionRecord : reference.decisionRecord.filter((decision) => decision.scope === "repository"), policies, flows, validFeature ? reference.presetRecord : []);
    result.options = getArchitectureOptions(reference, match.node, validFeature ? { featureName: feature.name } : {});
    result.coverage = repositoryControlCoverage({ config, rules: result.context.rules, reviews: result.context.reviews, path: result.path });
  }
  const globalStateRoot = `${config.paths.source}/app/state`;
  if (!match.node && !validFeature && (result.path === globalStateRoot || result.path.startsWith(`${globalStateRoot}/`))) {
    // The optional global-state extension removes its path nodes while disabled.
    // Keep its catalog choices discoverable from the enclosing app boundary.
    const app = reference.nodes.find((node) => node.nodeId === "repository.app");
    if (app) result.options = getArchitectureOptions(reference, app);
  }
  result.policy = inspectArchitecturePolicies({ reference, path: result.path,
    kind: ["file", "directory"].includes(existence.kind) ? existence.kind : "unknown", coverage: result.coverage,
    feature: Boolean(validFeature), rules: config.rules });
  result.applications = result.policy.applications;
  delete result.policy.applications;
  return result;
}
