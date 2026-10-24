import { createResolverContext } from "#src/repository/resolver-context.js";
import path from "node:path";
import { getArchitectureOptions } from "#src/domain/architecture/decision-options.js";
import { repositoryControlCoverage } from "#src/infrastructure/repository/control-coverage.js";
import { createReferenceArchitecture } from "#src/domain/architecture/reference.js";
import { getNodeInspection, resolveArchitecturePath } from "#src/domain/architecture/node-inspection.js";
import { readRepositoryConfig } from "#src/infrastructure/configuration/load-config.js";
import { resolveRepositoryConfig } from "#src/domain/configuration/repository-config.js";
import { featureForFile } from "#src/repository/module-specifier-resolver.js";
import { normalizeRepositoryTarget, observeRepositoryPath } from "#src/repository/inspect-path.js";
import { resolveRepositoryRoot } from "#src/workspace/repository-root.js";

function unsupportedArchitecture(architecture) {
  if (architecture === undefined || architecture === null) return "no-profile";
  if (typeof architecture !== "object" || Array.isArray(architecture)) return null;
  if (architecture.profile !== undefined && architecture.profile !== "feature-layered") return "unsupported-profile";
  if (architecture.version !== undefined && architecture.version !== 2 && Number.isInteger(architecture.version)) return "unsupported-version";
  return null;
}

/** Inspect architectural intent and path existence; never run checks or repository code. */
export function inspectRepositoryPath({ root = process.cwd(), target } = {}) {
  if (typeof target !== "string" || target.trim() === "") {
    throw Object.assign(new TypeError("inspectRepositoryPath requires a non-empty target path."), { stage: "inspection", code: "INVALID_PATH" });
  }
  const repositoryRoot = resolveRepositoryRoot(root);
  const absoluteTarget = normalizeRepositoryTarget(repositoryRoot, path.resolve(root, target));
  const existence = observeRepositoryPath(repositoryRoot, absoluteTarget);
  const configPath = path.join(repositoryRoot, ".repoatlas/config.yaml");
  const configExistence = observeRepositoryPath(repositoryRoot, configPath);
  if (configExistence.exists && configExistence.kind !== "file") {
    throw new TypeError(`Configuration path "${configPath}" must be a regular file.`);
  }
  const { directory, parsed } = readRepositoryConfig(repositoryRoot);
  const unsupported = unsupportedArchitecture(parsed?.architecture);
  const result = {
    apiVersion: "repoatlas.path-inspection/v1",
    root: repositoryRoot,
    path: path.relative(repositoryRoot, absoluteTarget).split(path.sep).join("/") || ".",
    status: unsupported,
    existence,
    architecture: parsed?.architecture ? { profile: parsed.architecture.profile ?? "feature-layered", version: parsed.architecture.version ?? null } : null,
    feature: null,
    node: null,
    module: null,
    context: { rules: [], reviews: [], decisions: [], presets: [], policies: [], flows: [] },
    analysis: { status: "not-run" },
    options: null,
    coverage: null,
  };
  if (unsupported && unsupported !== "no-profile") return result;
  const config = resolveRepositoryConfig(parsed, directory);
  if (!config.architecture) return result;
  result.architecture = { profile: config.architecture.profile, version: config.architecture.version };
  const resolverContext = createResolverContext();
  const feature = featureForFile(absoluteTarget, config, repositoryRoot, resolverContext);
  // Unrecognized names are not feature instances and must not enter the resolver.
  const validFeature = feature && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(feature.name) &&
    !(absoluteTarget === feature.root && existence.exists && existence.kind !== "directory");
  const reference = createReferenceArchitecture({ architecture: config.architecture, paths: config.paths, ...(validFeature ? { featureName: feature.name } : {}) });
  const match = resolveArchitecturePath(reference, result.path, existence.exists ? existence.kind : "unknown");
  result.status = match.kind === "declared" && !existence.exists ? "missing-declared" : match.kind;
  if (!validFeature && feature) return { ...result, status: "unrecognized" };
  result.feature = validFeature ? { name: feature.name, path: path.relative(repositoryRoot, feature.root).split(path.sep).join("/") } : null;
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
  return result;
}
