import { resolveRepositoryModel, resolveRepositoryOwner } from "#src/domain/architecture/repository-model.js";
import { createReferenceArchitecture } from "#src/domain/architecture/reference.js";
import { resolveArchitecturePath, getNodeInspection } from "#src/domain/architecture/node-inspection.js";
import { getArchitectureOptions } from "#src/domain/architecture/decision-options.js";
import { resolveArchitecturePolicyModel } from "#src/composition/policy-effects.js";
import { resolveRuleApplications } from "#src/composition/rule-applications.js";

/** Resolve each application's catalog in isolation; attach qualified identity at the boundary. */
export function getRepositoryModelReference(config) {
  const model = resolveRepositoryModel(config);
  return { ...model, applications: model.applications.map((app) => {
    if (app.support === "contract-only") return { ...app, references: [], policy: null, ruleApplications: [] };
    const paths = { source: app.paths.source, features: app.paths.units, tests: app.paths.tests, packages: null, tsconfig: null };
    const references = (app.units.length ? app.units.map(({ id }) => id) : [null]).map((unitId) =>
      createReferenceArchitecture({ architecture: app.architecture, paths, ...(unitId ? { featureName: unitId } : {}) }));
    const rules = { ...model.tooling.rules, ...app.rules };
    const qualify = (owner) => owner === "repository" ? app.owner : { kind: "business-unit", applicationId: app.id, unitId: owner, workspaceId: app.workspaceId };
    const policy = resolveArchitecturePolicyModel({ references });
    const qualifyScope = (owner) => owner === "repository" ? { kind: "application", applicationId: app.id } : { kind: "business-unit", applicationId: app.id, unitId: owner };
    policy.boundaries = policy.boundaries.map((boundary) => ({ ...boundary, repositoryOwner: qualify(boundary.owner), repositoryScope: qualifyScope(boundary.owner) }));
    policy.effects = policy.effects.map((effect) => ({ ...effect, instanceId: `${app.id}:${effect.instanceId}`,
      repositoryOwner: qualify(effect.owner), repositoryScope: qualifyScope(effect.owner) }));
    const ruleApplications = resolveRuleApplications({ references, rules }).applications.map((application) => ({ ...application,
      id: `${app.id}:${application.id}`, repositoryOwner: qualify(application.owner),
      target: { ...application.target, paths: application.target.paths.map((path) => path === "." ? app.root : path) },
      repositoryScope: qualifyScope(application.owner) }));
    // A reference's example feature is only an illustration when the owner declares no units.
    if (!app.units.length) {
      for (const reference of references) {
        reference.nodes = reference.nodes.filter(({ owner }) => owner === "repository");
        reference.decisionRecord = reference.decisionRecord.filter(({ scope }) => scope === "repository");
        reference.extensionRecord = reference.extensionRecord.filter(({ scope }) => scope === "repository");
        reference.moduleRecord = reference.moduleRecord.filter(({ scope }) => scope === "repository");
        reference.presetRecord = [];
        for (const key of ["policyBindings", "flows"]) reference[key] = reference[key]
          .map((entry) => ({ ...entry, origins: entry.origins.filter((origin) => origin.kind === "blueprint" || origin.scope === "repository") }))
          .filter((entry) => entry.origins.length);
      }
      policy.boundaries = policy.boundaries.filter(({ owner }) => owner === "repository");
      policy.effects = policy.effects.filter(({ owner }) => owner === "repository");
      const declaredPaths = new Set(policy.boundaries.map(({ path }) => path));
      policy.nodes = policy.nodes.filter(({ path }) => declaredPaths.has(path));
      policy.effects = policy.effects.map((effect) => ({ ...effect, locations: effect.locations.filter(({ path }) => declaredPaths.has(path)) }));
    }
    return { ...app, references, policy,
      ruleApplications: ruleApplications.filter(({ owner }) => owner === "repository" || app.units.some(({ id }) => id === owner)) };
  }) };
}

/** Same read-only projection in Node, CLI and the browser; execution is always not-run. */
export function inspectRepositoryModelPath(config, path) {
  const reference = getRepositoryModelReference(config);
  const location = resolveRepositoryOwner(reference, path);
  const app = reference.applications.find(({ id }) => id === location.applicationId);
  const unitReference = app?.references.find((item) => item.nodes.some((node) => node.owner === location.unitId)) ?? app?.references[0];
  const match = unitReference ? resolveArchitecturePath(unitReference, path, "unknown") : null;
  const node = match?.node ?? null;
  const ruleApplications = (app?.ruleApplications ?? []).filter((application) =>
    application.target.paths.some((target) => target === "." || path === target || path.startsWith(`${target}/`)));
  return { apiVersion: "repoatlas.repository-path-inspection/v1", fingerprint: reference.fingerprint, ...location, path, boundaryPath: location.path,
    profile: app?.profile ?? null, node, module: node?.module ?? null,
    context: node ? getNodeInspection(node, unitReference.decisionRecord, unitReference.policyBindings, unitReference.flows, unitReference.presetRecord) : null,
    options: node ? getArchitectureOptions(unitReference, node, location.unitId ? { featureName: location.unitId } : {}) : null,
    ruleApplications, analysis: { status: "not-run" }, coverage: null };
}
