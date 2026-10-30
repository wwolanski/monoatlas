import { resolveRepositoryModel, resolveRepositoryOwner } from "#src/domain/architecture/repository-model.js";
import { createReferenceArchitecture } from "#src/domain/architecture/reference.js";
import { resolveArchitecturePath, getNodeInspection } from "#src/domain/architecture/node-inspection.js";
import { getArchitectureOptions } from "#src/domain/architecture/decision-options.js";
import { resolveArchitecturePolicyModel } from "#src/composition/policy-effects.js";
import { resolveRuleApplications } from "#src/composition/rule-applications.js";
import { inspectPackageContract, resolvePackageRoles } from "#src/domain/architecture/package-contract.js";
import { packageContractRuleIds } from "#src/domain/architecture/package-contract-graph.js";
import { composeRuleApplications } from "#src/domain/rules/rule-applications.js";
import { lintMessageRegistry } from "#src/domain/rules/registry/message-registry.js";
import { inspectPackageContext } from "#src/domain/architecture/package-inspection.js";

function packageApplications(model, pkg) {
  const sources = (pkg.policy.enabled ? packageContractRuleIds(pkg) : []).map((ruleId) => ({
    ruleId, scope: "repository", owner: "repository", applicability: "applicable",
    target: { id: `package:${pkg.id}:contract`, owner: pkg.name, paths: [pkg.root] },
    origins: [{ kind: "package-contract", packageId: pkg.id }],
  }));
  return composeRuleApplications({ definitions: Object.values(lintMessageRegistry).flatMap(Object.values),
    sources, rules: model.tooling.rules }).applications.map((application) => ({ ...application,
    repositoryOwner: pkg.owner, repositoryScope: { kind: "package", packageId: pkg.id } }));
}

/** Resolve each application's catalog in isolation; attach qualified identity at the boundary. */
export function getRepositoryModelReference(config) {
  const model = resolveRepositoryModel(config);
  return { ...model, packages: model.packages.map((pkg) => ({ ...pkg,
    ruleApplications: packageApplications(model, pkg) })), applications: model.applications.map((app) => {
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
      ruleApplications: ruleApplications.filter(({ owner, ruleId }) =>
        !["API-007", "DEPS-016"].includes(ruleId) && (owner === "repository" || app.units.some(({ id }) => id === owner))) };
  }) };
}

/** Same read-only projection in Node, CLI and the browser; execution is always not-run. */
export function inspectRepositoryModelPath(config, path, { directories = null } = {}) {
  const reference = getRepositoryModelReference(config);
  reference.packages = reference.packages.map((pkg) => ({ ...pkg, observedRoles: resolvePackageRoles(pkg, directories) }));
  const location = resolveRepositoryOwner(reference, path);
  const pkg = reference.packages.find(({ id }) => id === location.packageId);
  const app = reference.applications.find(({ id }) => id === location.applicationId);
  const unitReference = app?.references.find((item) => item.nodes.some((node) => node.owner === location.unitId)) ?? app?.references[0];
  const match = unitReference ? resolveArchitecturePath(unitReference, path, "unknown") : null;
  const node = match?.node ?? null;
  const ruleApplications = [...(app?.ruleApplications ?? []), ...(pkg?.ruleApplications ?? [])].filter((application) =>
    application.target.paths.some((target) => target === "." || path === target || path.startsWith(`${target}/`)));
  const packageInspection = pkg ? inspectPackageContext({ name: pkg.name, path: pkg.root, role: location.role,
    boundary: location.role ? `${pkg.root}/${pkg.observedRoles[location.role]}` : pkg.root,
    enabled: pkg.policy.enabled, enforcePublicImports: pkg.policy.enforcePublicImports,
    allowedDependencies: pkg.policy.allowedDependencies }) : null;
  if (packageInspection) packageInspection.context.rules.push(...ruleApplications.map(({ ruleId }) => ruleId)
    .filter((ruleId) => !packageInspection.context.rules.includes(ruleId)));
  return { apiVersion: "repoatlas.repository-path-inspection/v1", fingerprint: reference.fingerprint, ...location, path, boundaryPath: location.path,
    profile: app?.profile ?? null, node: node ?? packageInspection?.node ?? null, module: node?.module ?? null,
    context: packageInspection?.context ?? (node ? getNodeInspection(node, unitReference.decisionRecord, unitReference.policyBindings, unitReference.flows, unitReference.presetRecord) : null),
    options: node ? getArchitectureOptions(unitReference, node, location.unitId ? { featureName: location.unitId } : {}) : null,
    ruleApplications, ...(pkg ? { package: { ...inspectPackageContract(pkg), layout: pkg.policy.layout,
      roles: pkg.observedRoles, roleActivation: pkg.policy.layout === "auto" && directories === null ? "unobserved" : "observed" } } : {}),
    analysis: { status: "not-run" }, coverage: null };
}
