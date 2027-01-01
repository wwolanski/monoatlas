import { projectOwnerArchitectureChoices } from "#src/features/architecture/composition/owner-architecture-choices.js";
import { packagePortApplications } from "#src/features/architecture/composition/package-port-applications.js";
import { resolveArchitecturePolicyModel } from "#src/features/architecture/composition/policy-effects.js";
import { portableRuleApplications } from "#src/features/architecture/composition/portable-rule-applications.js";
import { entryLintRules, moduleApplications, packageApplications, repositoryWideApplications } from "#src/features/architecture/composition/repository-owner-applications.js";
import { inspectRepositoryModelReference } from "#src/features/architecture/composition/repository-path-inspection.js";
import { resolveUiPolicies } from "#src/features/architecture/composition/ui-policy.js";
import { isArchitectureDefaultsConfig } from "#src/features/architecture/domain/architecture-defaults.js";
import type { ArchitectureInput, ArchitecturePolicyModel, ControlCoverage, DecisionReferenceArchitecture } from "#src/features/architecture/domain/model.types.js";
import { hasAuthoredArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { createReferenceArchitecture } from "#src/features/architecture/domain/reference.js";
import { resolveRepositoryModel, resolveRepositoryOwner } from "#src/features/architecture/domain/repository-model.js";
import type { RepositoryModel, RepositoryOwner, RepositoryScope, RepositoryModelReference, RepositoryRuleApplication, ResolvedRepositoryApplication, ServerArchitectureConfig } from "#src/features/architecture/domain/repository-model.types.js";
import { serverRuleApplications } from "#src/features/architecture/domain/server-boundary-contract.js";
import { systemRuleIds } from "#src/features/architecture/domain/system-rule-applications.js";
import { testingExecutionPolicyRuleIds, vitestExecutionPolicyRuleIds } from "#src/features/architecture/domain/testing-system.js";
import type { ConfigurationMount } from "#src/features/configuration/sources.js";
import type { projectWorkspaceRuleInspection } from "#src/features/inspection/rules.js";
import { composeServerRuleApplications, composeSystemRuleApplications, resolveRuleApplications } from "#src/features/rules/applications.js";
import type { RuleApplication } from "#src/features/rules/index.js";
import type { composeRuleApplications } from "#src/features/rules/index.js";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type MutableReference = Mutable<DecisionReferenceArchitecture>;
type ServerApp = ResolvedRepositoryApplication & { architecture: ServerArchitectureConfig };
type Rules = NonNullable<Parameters<typeof composeRuleApplications>[0]["rules"]>;
interface ConfigurationProjection {
  readonly authoredConfiguration?: unknown;
  readonly configurationMounts?: readonly ConfigurationMount[];
}
interface ProjectionOptions extends ConfigurationProjection {
  ownerConfigurationVersion?: number;
  directories?: readonly string[] | null;
  resolveCoverage?: ((input: { path: string; rules: Record<string, unknown>; relatedRules: readonly string[];
    ruleApplications: readonly RuleApplication[]; tooling: RepositoryModel["tooling"];
    architecture: ResolvedRepositoryApplication["architecture"] }) => ControlCoverage | null) | null;
}

function serverReference(model: RepositoryModel, app: ServerApp) {
  const requirements = composeServerRuleApplications(model, app);
  const activations = serverRuleApplications(app);
  const ruleApplications = [...requirements, ...moduleApplications(model, app), ...portableRuleApplications(model, { application: app })];
  return { ...app, references: [], policy: null, ruleApplications,
    server: { profile: app.architecture.profile, version: app.architecture.version, architecture: app.architecture,
      roles: app.roles, activations,
      effects: requirements.map((requirement) => ({
        id: JSON.stringify(["server-effect", requirement.id]),
        definitionId: `server:${requirement.ruleId}`,
        ruleId: requirement.ruleId,
        ruleApplicationId: requirement.id,
        owner: requirement.repositoryOwner,
        scope: requirement.repositoryScope,
        module: requirement.module,
        affects: requirement.affects,
        paths: requirement.paths,
        parameters: requirement.parameters,
        origins: requirement.origins,
        checks: [{ rule: requirement.ruleId }],
        activation: requirement.activation,
        execution: requirement.execution,
      })) } };
}

/** Resolve each application's catalog in isolation; attach qualified identity at the boundary. */
export function getRepositoryModelReference(config: unknown, { ownerConfigurationVersion, ...sources }: ProjectionOptions = {}): RepositoryModelReference {
  return projectModelReference(config, resolveRepositoryModel(config), ownerConfigurationVersion, undefined, sources);
}

function removeIllustrativeUnits(references: MutableReference[]) {
  for (const reference of references) {
    reference.nodes = reference.nodes.filter(({ owner }) => owner === "repository");
    reference.decisionRecord = reference.decisionRecord.filter(({ scope }) => scope === "repository");
    reference.extensionRecord = reference.extensionRecord.filter(({ scope }) => scope === "repository");
    reference.moduleRecord = reference.moduleRecord.filter(({ scope }) => scope === "repository");
    reference.presetRecord = [];
    for (const key of ["policyBindings", "flows"] as const) Object.assign(reference, { [key]: reference[key]
      .map((entry) => ({ ...entry, origins: entry.origins.filter((origin) => origin.kind === "blueprint" || origin.scope === "repository") }))
      .filter((entry) => entry.origins.length) });
  }
}

// A path projection omits unrelated owners’ applications and effects. Only a
// full projection promises populated references for every owner.
export function projectModelReference(config: unknown, model: RepositoryModel, ownerConfigurationVersion?: number, targetPath?: undefined,
  sources?: ConfigurationProjection): RepositoryModelReference;
export function projectModelReference(config: unknown, model: RepositoryModel, ownerConfigurationVersion: number | undefined, targetPath: string,
  sources?: ConfigurationProjection): RepositoryModel;
export function projectModelReference(config: unknown, model: RepositoryModel, ownerConfigurationVersion?: number, targetPath?: string,
  { authoredConfiguration, configurationMounts }: ConfigurationProjection = {}): RepositoryModel {
  const target = targetPath === undefined ? null : resolveRepositoryOwner(model, targetPath);
  const choiceSource = isArchitectureDefaultsConfig(authoredConfiguration) ? authoredConfiguration : config;
  const v4 = isArchitectureDefaultsConfig(choiceSource) || ownerConfigurationVersion === 4;
  const choices = projectOwnerArchitectureChoices({ applications: model.applications, packages: model.packages,
    config: choiceSource, mounts: configurationMounts,
    authored: v4 || hasAuthoredArchitecture(config) || ownerConfigurationVersion === 2 || ownerConfigurationVersion === 3 });
  const choicesByApplication = new Map(model.applications.map((app, index) => [app.id, choices.applications[index]]));
  const choicesByPackage = new Map(model.packages.map((pkg, index) => [pkg.id, choices.packages[index]]));
  const executionPolicyRuleIds = new Set<string>([...testingExecutionPolicyRuleIds, ...vitestExecutionPolicyRuleIds]);
  const systemRuleApplications = composeSystemRuleApplications(model)
    .filter(({ ruleId }) => !executionPolicyRuleIds.has(ruleId));
  const { operationApplications, sourceApplications, realizationApplications } = repositoryWideApplications(model, choices, targetPath);
  const withSystemApplications = <T extends { workspaceId: string; ruleApplications?: readonly Pick<RepositoryRuleApplication, "id" | "ruleId">[] }>(entry: T, ownerId: string) => ({ ...entry,
    ruleApplications: [...(entry.ruleApplications ?? []),
      ...(sourceApplications.get(entry.workspaceId) ?? []),
      ...(realizationApplications.get(entry.workspaceId) ?? []),
      ...operationApplications.filter(({ repositoryOwner }) => "workspaceId" in repositoryOwner && repositoryOwner.workspaceId === entry.workspaceId),
      ...uiApplications.filter((application) =>
      application.repositoryScope.kind === "application" || application.repositoryScope.kind === "business-unit" ? application.repositoryScope.applicationId === ownerId
        : application.repositoryScope.kind === "package" && application.repositoryScope.packageId === ownerId),
      ...systemRuleApplications.filter((application) =>
      application.repositoryScope.kind === "application" ? application.repositoryScope.applicationId === ownerId
        : application.repositoryScope.kind === "package" && application.repositoryScope.packageId === ownerId)] });
  const uiPolicies = resolveUiPolicies(model);
  const uiApplications = uiPolicies.applications;
  const rootOperations = operationApplications.filter(({ repositoryOwner }) => !("applicationId" in repositoryOwner) && !("packageId" in repositoryOwner));
  const projection = { ...model, ...(v4 ? { ownerConfigurationVersion: 4 as const } : {}), uiContracts: uiPolicies.catalog, ...(rootOperations.length ? { operationApplications: rootOperations } : {}), ...(model.system ? { system: { ...model.system, ruleApplications: systemRuleApplications } } : {}),
    packages: model.packages.map((pkg) => target && target.packageId !== pkg.id ? pkg : withSystemApplications({ ...pkg, ownerChoices: choicesByPackage.get(pkg.id),
      ruleApplications: [...packageApplications(model, pkg), ...portableRuleApplications(model, { pkg }), ...packagePortApplications(pkg, model.tooling.rules as Rules)] }, pkg.id)),
    applications: model.applications.map((app) => {
    const selected = !target || target.applicationId === app.id;
    // Packages inherit review bindings from client blueprints. Keep those
    // references, but only project effects and rule applications for the owner.
    if (!selected && (!target.packageId || app.profile.id !== "react-client" || app.support === "contract-only")) return app;
    if (app.support === "contract-only") return withSystemApplications({ ...app, ownerChoices: choicesByApplication.get(app.id), references: [], policy: null, ruleApplications: [] }, app.id);
    if (app.profile.id === "node-server") {
      const server = serverReference(model, app as ServerApp);
      const projected = withSystemApplications({ ...server, ownerChoices: choicesByApplication.get(app.id) }, app.id);
      return { ...projected, server: { ...projected.server, requirements: projected.ruleApplications } };
    }
    const paths = { source: app.paths.source, features: app.paths.units, tests: app.paths.tests, packages: null, tsconfig: null };
    const references = (app.units.length ? app.units.map(({ id }) => id) : [null]).map((unitId) =>
      createReferenceArchitecture({ architecture: app.architecture as ArchitectureInput, paths, ...(unitId ? { featureName: unitId } : {}) }));
    if (!selected) {
      if (!app.units.length) removeIllustrativeUnits(references);
      return { ...app, references };
    }
    const rules = { ...model.tooling.rules as Rules, ...app.rules };
    const qualify = (owner: string): RepositoryOwner => owner === "repository" ? app.owner : { kind: "business-unit", applicationId: app.id, unitId: owner, workspaceId: app.workspaceId };
    const policy: Mutable<ArchitecturePolicyModel> = resolveArchitecturePolicyModel({ references });
    const qualifyScope = (owner: string): RepositoryScope => owner === "repository" ? { kind: "application", applicationId: app.id } : { kind: "business-unit", applicationId: app.id, unitId: owner };
    policy.boundaries = policy.boundaries.map((boundary) => ({ ...boundary, repositoryOwner: qualify(boundary.owner), repositoryScope: qualifyScope(boundary.owner) }));
    policy.effects = policy.effects.map((effect) => ({ ...effect, instanceId: `${app.id}:${effect.instanceId}`,
      repositoryOwner: qualify(effect.owner), repositoryScope: qualifyScope(effect.owner) }));
    const ruleApplications = resolveRuleApplications({ references, rules }).applications.map((application) => ({ ...application,
      id: `${app.id}:${application.id}`, repositoryOwner: qualify(application.owner),
      target: { ...application.target, paths: application.target.paths.map((path) => path === "." ? app.root : path) },
      repositoryScope: qualifyScope(application.owner) }));
    if (!app.units.length) {
      removeIllustrativeUnits(references);
      policy.boundaries = policy.boundaries.filter(({ owner }) => owner === "repository");
      policy.effects = policy.effects.filter(({ owner }) => owner === "repository");
      const declaredPaths = new Set(policy.boundaries.map(({ path }) => path));
      policy.nodes = policy.nodes.filter(({ path }) => declaredPaths.has(path));
      policy.effects = policy.effects.map((effect) => ({ ...effect, locations: effect.locations.filter(({ path }) => declaredPaths.has(path)) }));
      for (const application of ruleApplications) {
        application.target.paths = application.target.paths.filter((path) => path === app.root || declaredPaths.has(path));
      }
    }
    return withSystemApplications({ ...app, ownerChoices: choicesByApplication.get(app.id), references, policy,
      ruleApplications: [...moduleApplications(model, app, ruleApplications), ...ruleApplications.filter(({ owner, ruleId }) =>
        !["API-007", "DEPS-016", "API-001", "API-005", "API-024", ...entryLintRules, ...systemRuleIds].includes(ruleId) && (owner === "repository" || app.units.some(({ id }) => id === owner)))] }, app.id);
  }) };
  return projection;
}

/** Same read-only projection in Node, CLI and the browser; execution is always not-run. */
export function inspectRepositoryModelPath(config: unknown, path: string, { directories = null, resolveCoverage = null, ownerConfigurationVersion, ...sources }: ProjectionOptions = {}): ReturnType<typeof projectWorkspaceRuleInspection> {
  const reference = projectModelReference(config, resolveRepositoryModel(config), ownerConfigurationVersion, path, sources);
  return inspectRepositoryModelReference(reference, path, { directories, resolveCoverage });
}
