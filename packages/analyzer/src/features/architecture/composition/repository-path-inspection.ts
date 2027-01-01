import { packagePortOptions } from "#src/features/architecture/composition/package-port-applications.js";
import { packageApplications } from "#src/features/architecture/composition/repository-owner-applications.js";
import { inputApplications, resolvePathRuleApplications } from "#src/features/architecture/composition/repository-path-policy.js";
import { inspectServerPath } from "#src/features/architecture/composition/repository-server-options.js";
import { sourceLintApplications } from "#src/features/architecture/composition/source-lint-applications.js";
import { resolveUiPolicies } from "#src/features/architecture/composition/ui-policy.js";
import { getArchitectureOptions } from "#src/features/architecture/domain/decision-options.js";
import { importRuleScopesForPath } from "#src/features/architecture/domain/import-model.js";
import type { ControlCoverage } from "#src/features/architecture/domain/model.types.js";
import { resolveArchitecturePath, getNodeInspection } from "#src/features/architecture/domain/node-inspection.js";
import { inspectPackageContract, resolvePackageRoleSelection } from "#src/features/architecture/domain/package-contract.js";
import { matchPackageLayer, packageFeaturePolicy } from "#src/features/architecture/domain/package-layers.js";
import { declaredPackagePorts, packagePortReference } from "#src/features/architecture/domain/package-ports.js";
import { getArchitecturePolicyInspection } from "#src/features/architecture/domain/policy-projection.js";
import { createPortAdapterGraph, getDeclaredPortAdapterRelations } from "#src/features/architecture/domain/port-adapter-relations.js";
import { getPortableArchitectureOptions } from "#src/features/architecture/domain/portable-options.js";
import { resolveRepositoryOwner } from "#src/features/architecture/domain/repository-model.js";
import type { OwnerArchitectureChoiceProjection, RepositoryModel, RepositoryModelReference, RepositoryRuleApplication, ResolvedRepositoryApplication } from "#src/features/architecture/domain/repository-model.types.js";
import { inspectPackageContext } from "#src/features/inspection/index.js";
import { projectWorkspaceRuleInspection } from "#src/features/inspection/rules.js";
import type { RuleApplication } from "#src/features/rules/index.js";
import type { composeRuleApplications } from "#src/features/rules/index.js";

type Rules = NonNullable<Parameters<typeof composeRuleApplications>[0]["rules"]>;
type InspectedRule = RepositoryRuleApplication & RuleApplication & { origins: readonly { kind: string }[] };
type InspectedOwner<T> = Omit<T, "ruleApplications"> & { ruleApplications: readonly InspectedRule[] };
type InspectionReference = Omit<RepositoryModelReference, "applications" | "packages"> & {
  applications: readonly InspectedOwner<RepositoryModelReference["applications"][number]>[];
  packages: readonly InspectedOwner<RepositoryModelReference["packages"][number]>[];
  operationApplications?: readonly InspectedRule[];
};
interface PathProjectionOptions {
  directories?: readonly string[] | null;
  resolveCoverage?: ((input: { path: string; rules: Record<string, unknown>; relatedRules: readonly string[]; ruleApplications: readonly RuleApplication[]; tooling: RepositoryModel["tooling"]; architecture: ResolvedRepositoryApplication["architecture"] }) => ControlCoverage | null) | null;
  sourceFileFacts?: { readonly testOnly?: boolean; readonly toolingConfig?: boolean };
}

function ownerChoicesFor(projection: OwnerArchitectureChoiceProjection | undefined, unitId: string | null = null, feature: string | null = null) {
  if (!projection) return null;
  return { ...projection, choices: projection.choices.filter((choice) =>
    (choice.owner.kind !== "business-unit" || choice.owner.unitId === unitId) && (choice.owner.kind !== "package" || !choice.owner.feature || choice.owner.feature === feature)) };
}

function preparePathInspection(input: RepositoryModel, path: string, { directories = null, resolveCoverage = null, sourceFileFacts }: PathProjectionOptions) {
  const reference = input as InspectionReference;
  const inspectionReference = { ...reference,
    packages: reference.packages.map((pkg) => {
      const roleResolution = resolvePackageRoleSelection(pkg, directories);
      const observed = { ...pkg, roleResolution, observedRoles: roleResolution.roles };
      if (!pkg.ruleApplications || pkg.policy.layout !== "auto" || !roleResolution.roles.infrastructure) return observed;
      const resolved = [...packageApplications(reference, observed),
        ...sourceLintApplications({ ...reference, applications: [], packages: [observed] })];
      const updated = new Set(resolved.map(item => item.id));
      return { ...observed, ruleApplications: [...pkg.ruleApplications.filter(item => !updated.has(item.id)), ...resolved] };
    }) };
  const location = resolveRepositoryOwner(inspectionReference, path);
  const inside = (root: string) => root === "." || path === root || path.startsWith(`${root}/`);
  const uiContracts = (reference.uiContracts ?? resolveUiPolicies(reference).catalog).filter((contract) =>
    contract.paths.some(inside) && !contract.excludedPaths?.some(inside) ||
    contract.affects.some((scope) => scope.paths.some(inside) && !scope.excludedPaths?.some(inside)));
  const pkg = inspectionReference.packages.find(({ id }) => id === location.packageId);
  const feature = location.scope.kind === "package" ? location.scope.feature : undefined;
  const selectedPolicy = pkg && packageFeaturePolicy(pkg.policy, feature);
  const packageRoles = pkg && feature ? selectedPolicy!.layers : pkg?.roleResolution.roles ?? {};
  const packagePorts = pkg ? packagePortReference(pkg, feature) : null;
  const app = inspectionReference.applications.find(({ id }) => id === location.applicationId);
  const inputs = inputApplications(inspectionReference, path, location, app);
  const sourceFile = !sourceFileFacts?.testOnly && !sourceFileFacts?.toolingConfig;
  return { reference, inspectionReference, location, uiContracts, pkg, feature, selectedPolicy, packageRoles, packagePorts, app, inputs, sourceFile, path, directories, resolveCoverage };
}

function resolveClientOrPackageContext({ inspectionReference, location, pkg, feature, packageRoles, app, path }: ReturnType<typeof preparePathInspection>) {
  const unitReference = app?.references.find((item) => item.nodes.some((node) => node.owner === location.unitId)) ?? app?.references[0];
  const match = unitReference ? resolveArchitecturePath(unitReference, path, "unknown") : null;
  const node = match?.node ?? null;
  const packagePolicies = inspectionReference.applications.filter(({ profile }) => profile.id === "react-client")
    .flatMap(({ references = [] }) => references.flatMap(({ policyBindings = [] }) => policyBindings))
    .filter((policy) => policy.checks.every((check) => check.kind === "review") &&
      policy.origins.length > 0 && policy.origins.every((origin) => origin.kind === "blueprint") &&
      ((location.role !== null && policy.modules.includes(location.role)) || policy.nodeIds?.includes(`feature.${location.role}`)));
  const layer = pkg && matchPackageLayer(Object.entries(packageRoles), pkg.root === "." ? path : path.slice(pkg.root.length + 1));
  const packageInspection = pkg ? inspectPackageContext({ name: pkg.name, path: pkg.root, role: location.role, feature: feature,
    boundary: layer ? (pkg.root === "." ? layer.directory : `${pkg.root}/${layer.directory}`) : location.path,
    layout: pkg.policy.layout, enabled: pkg.policy.enabled, enforcePublicImports: pkg.policy.enforcePublicImports,
    allowedDependencies: pkg.policy.allowedDependencies, roleResolution: pkg.roleResolution }, packagePolicies) : null;
  const repositoryOrigin = (origin: { kind: string; scope?: string }) => origin.kind === "blueprint" || origin.scope === "repository";
  const context = packageInspection?.context ?? (node && unitReference ? getNodeInspection(node,
    location.unitId ? unitReference.decisionRecord : unitReference.decisionRecord.filter((entry) => entry.scope === "repository"),
    location.unitId ? unitReference.policyBindings : unitReference.policyBindings.map((entry) =>
      ({ ...entry, origins: entry.origins.filter(repositoryOrigin) })).filter((entry) => entry.origins.length),
    location.unitId ? unitReference.flows : unitReference.flows.map((entry) =>
      ({ ...entry, origins: entry.origins.filter(repositoryOrigin) })).filter((entry) => entry.origins.length),
    location.unitId ? unitReference.presetRecord : []) : null);
  const relatedRules = [...new Set([...(context?.rules ?? []), ...(unitReference?.nodes ?? [])
    .filter((boundary) => path === boundary.path || path.startsWith(`${boundary.path}/`))
    .flatMap((boundary) => boundary.rules ?? [])])];
  return { unitReference, node, packageInspection, context, relatedRules };
}

function inspectClientOrPackagePath(prepared: ReturnType<typeof preparePathInspection>): ReturnType<typeof projectWorkspaceRuleInspection> {
  const { reference, inspectionReference, location, uiContracts, pkg, feature, selectedPolicy, packageRoles, packagePorts, app, inputs, sourceFile, path, directories, resolveCoverage } = prepared;
  const { unitReference, node, packageInspection, context, relatedRules } = resolveClientOrPackageContext(prepared);
  const importScopes = importRuleScopesForPath(unitReference ?? null, node, path);
  const ruleApplications = resolvePathRuleApplications({
    applications: [...(app?.ruleApplications ?? []), ...(pkg?.ruleApplications ?? []), ...(reference.operationApplications ?? []), ...inputs],
    hasPackage: Boolean(pkg), hasApplication: Boolean(app), unitId: location.unitId, path, sourceFile, relatedRules, importScopes,
  });
  if (packageInspection) packageInspection.context.rules.push(...ruleApplications.map(({ ruleId }) => ruleId)
    .filter((ruleId) => !packageInspection.context.rules.includes(ruleId)));
  const rules = { ...inspectionReference.tooling.rules as Rules, ...(app?.rules as Rules ?? {}) };
  const coverage = resolveCoverage?.({ path, ruleApplications, rules, relatedRules, tooling: inspectionReference.tooling, architecture: app?.architecture ?? null }) ?? null;
  let options = pkg ? packagePortOptions(pkg, location, ruleApplications, rules) : node && unitReference ? getArchitectureOptions(unitReference, node, location.unitId ? { featureName: location.unitId } : {}) : null;
  if (!options && app && unitReference && !location.unitId && (path === `${app.paths.source}/app/state` || path.startsWith(`${app.paths.source}/app/state/`))) {
    const applicationNode = unitReference.nodes.find((entry) => entry.nodeId === "repository.app");
    if (applicationNode) options = getArchitectureOptions(unitReference, applicationNode);
  }
  const policy = app?.policy ? getArchitecturePolicyInspection(app.policy, { path, coverage }) : null;
  const portable = pkg ? selectedPolicy?.portable ?? null : null;
  const portableOptions = pkg && (pkg.policy.layout !== "feature-layered" || feature)
    ? getPortableArchitectureOptions(portable, "package", pkg.policy.layout) : null;
  return projectWorkspaceRuleInspection({ apiVersion: "monoatlas.repository-path-inspection/v1", fingerprint: reference.fingerprint, ...location, uiContracts, path, boundaryPath: location.path,
    profile: app?.profile ?? null, node: node ?? packageInspection?.node ?? null, module: node?.module ?? null,
    context: context ? { ...context, rules: [...new Set([...context.rules, ...ruleApplications
      .filter(application => application.target.module === "source-lint").map(application => application.ruleId)])] } : null,
    options, policy, portableOptions,
    ownerChoices: pkg ? ownerChoicesFor(pkg.ownerChoices, null, feature) : ownerChoicesFor(app?.ownerChoices, location.unitId),
    portsAndAdapters: packagePorts ? declaredPackagePorts(packagePorts) : location.unitId && unitReference ? getDeclaredPortAdapterRelations(unitReference) : createPortAdapterGraph(),
    ruleApplications, ...(pkg ? { package: { ...inspectPackageContract(pkg), layout: pkg.policy.layout,
      portsAndAdapters: Boolean(packagePorts), portsAndAdaptersLayout: selectedPolicy!.portsAndAdaptersLayout ?? null,
      roles: packageRoles, roleActivation: pkg.policy.layout === "auto" && directories === null ? "unobserved" : "observed",
      roleResolution: { ...pkg.roleResolution, roles: packageRoles } } } : {}),
    analysis: { status: "not-run" }, coverage },
  { reference: inspectionReference, app, pkg, resolveCoverage, relatedRules });
}

/** Inspect one path using an already resolved repository reference. */
export function inspectRepositoryModelReference(input: RepositoryModel, path: string, options: PathProjectionOptions = {}): ReturnType<typeof projectWorkspaceRuleInspection> {
  const prepared = preparePathInspection(input, path, options);
  const { app, pkg, reference, inspectionReference, location, uiContracts, inputs, sourceFile, resolveCoverage } = prepared;
  if (app?.profile.id === "node-server") {
    return inspectServerPath({ app, pkg, reference, inspectionReference, path, location, uiContracts, inputs, sourceFile, resolveCoverage,
      ownerChoices: ownerChoicesFor(app.ownerChoices, location.unitId) });
  }
  return inspectClientOrPackagePath(prepared);
}
