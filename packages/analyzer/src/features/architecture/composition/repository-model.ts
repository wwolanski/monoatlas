import { extensionRealizationRuleIds, extensionRuleApplications } from "#src/features/architecture/composition/extension-rule-applications.js";
import type { OwnerHttpRuntimeOptionPreview } from "#src/features/architecture/composition/inspection-public-contract.types.js";
import { projectHttpRuntimeOptionValues, projectHttpRuntimeOptionsDefinition, projectOwnerArchitectureChoices } from "#src/features/architecture/composition/owner-architecture-choices.js";
import { packagePortApplications, packagePortOptions } from "#src/features/architecture/composition/package-port-applications.js";
import { resolveArchitecturePolicyModel } from "#src/features/architecture/composition/policy-effects.js";
import { portableRuleApplications } from "#src/features/architecture/composition/portable-rule-applications.js";
import { sourceLintApplications } from "#src/features/architecture/composition/source-lint-applications.js";
import { resolveUiPolicies } from "#src/features/architecture/composition/ui-policy.js";
import { httpDecisionIdByField, httpDecisionKeys } from "#src/features/architecture/domain/architecture-choice-ids.js";
import { isArchitectureDefaultsConfig } from "#src/features/architecture/domain/architecture-defaults.js";
import { getArchitectureOptions } from "#src/features/architecture/domain/decision-options.js";
import { featurePublicEntryPaths } from "#src/features/architecture/domain/feature-public-entrypoints.js";
import { httpRuntimeOptionRuleIds, previewHttpRuntimeOptions } from "#src/features/architecture/domain/http-runtime-options.js";
import { importRuleScopesForPath } from "#src/features/architecture/domain/import-model.js";
import type { ArchitectureNodeInspection, ArchitectureInput, ArchitecturePolicyModel, ControlCoverage, DecisionReferenceArchitecture } from "#src/features/architecture/domain/model.types.js";
import { resolveArchitecturePath, getNodeInspection } from "#src/features/architecture/domain/node-inspection.js";
import { operationSource, operationTargets } from "#src/features/architecture/domain/operation-contracts/applications.js";
import { authoredConfigurationPath, hasAuthoredArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { packageContractRuleIds } from "#src/features/architecture/domain/package-contract-graph.js";
import { inspectPackageContract, resolvePackageRoleSelection } from "#src/features/architecture/domain/package-contract.js";
import { packageFeatureRuleIds } from "#src/features/architecture/domain/package-feature-boundaries.js";
import { matchPackageLayer, packageFeaturePolicy } from "#src/features/architecture/domain/package-layers.js";
import { declaredPackagePorts, packagePortReference } from "#src/features/architecture/domain/package-ports.js";
import { packageApiPaths, packagePrivacyRules } from "#src/features/architecture/domain/package-public-api.js";
import { packageSharedRoots, packageSharedRules } from "#src/features/architecture/domain/package-shared-boundaries.js";
import { getArchitecturePolicyInspection } from "#src/features/architecture/domain/policy-projection.js";
import { createPortAdapterGraph, getDeclaredPortAdapterRelations } from "#src/features/architecture/domain/port-adapter-relations.js";
import { getPortableArchitectureOptions } from "#src/features/architecture/domain/portable-options.js";
import { createReferenceArchitecture } from "#src/features/architecture/domain/reference.js";
import { readRepositoryConfiguration, resolveRepositoryModel, resolveRepositoryOwner, validateRepositoryModelConfig } from "#src/features/architecture/domain/repository-model.js";
import type { OwnerHttpRuntimeOptionId, ServerArchitectureOptions, OwnerArchitectureChoiceProjection, RepositoryModel, RepositoryModelConfig, RepositoryModelInspection, RepositoryOwner, RepositoryScope, RepositoryModelReference, RepositoryRuleApplication, ResolvedRepositoryApplication, ServerArchitectureConfig } from "#src/features/architecture/domain/repository-model.types.js";
import { resolveServerLocation, serverGuideRole } from "#src/features/architecture/domain/server-architecture.js";
import { serverRuleApplications } from "#src/features/architecture/domain/server-boundary-contract.js";
import { createServerHttp, createServerSchedule, createServerWorkers } from "#src/features/architecture/domain/server-runtime-config.js";
import { matchesSourceLintFile } from "#src/features/architecture/domain/source-lint.js";
import { systemRuleIds } from "#src/features/architecture/domain/system-rule-applications.js";
import { resolveTestingSystem, testingExecutionPolicyRuleIds, vitestExecutionPolicyRuleIds } from "#src/features/architecture/domain/testing-system.js";
import { CONFIG_FILE_NAME, isConfigFragmentPath } from "#src/features/configuration/index.js";
import type { ConfigurationMount } from "#src/features/configuration/sources.js";
import { getControlCoverage, inspectPackageContext } from "#src/features/inspection/index.js";
import { projectWorkspaceRuleInspection } from "#src/features/inspection/rules.js";
import {
  composeServerRuleApplications, composeSystemRuleApplications, matchesVitestPolicyPath, resolveRuleApplications, resolveVitestPolicyRuleApplications,
} from "#src/features/rules/applications.js";
import { getRuleControl, isRuleExcepted } from "#src/features/rules/controls.js";
import type { RuleApplication } from "#src/features/rules/index.js";
import { compareRuleApplications, composeRuleApplications, lintMessageRegistry } from "#src/features/rules/index.js";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type MutableReference = Mutable<DecisionReferenceArchitecture>;
type ServerApp = ResolvedRepositoryApplication & { architecture: ServerArchitectureConfig };
type Source = Parameters<typeof composeRuleApplications>[0]["sources"][number];
type Rules = NonNullable<Parameters<typeof composeRuleApplications>[0]["rules"]>;
type InspectedRule = RepositoryRuleApplication & RuleApplication & { origins: readonly { kind: string }[] };
type InspectedOwner<T> = Omit<T, "ruleApplications"> & { ruleApplications: readonly InspectedRule[] };
type InspectionReference = Omit<RepositoryModelReference, "applications" | "packages"> & {
  applications: readonly InspectedOwner<RepositoryModelReference["applications"][number]>[];
  packages: readonly InspectedOwner<RepositoryModelReference["packages"][number]>[];
  operationApplications?: readonly InspectedRule[];
};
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
interface PathProjectionOptions extends ProjectionOptions {
  sourceFileFacts?: { readonly testOnly?: boolean; readonly toolingConfig?: boolean };
}

function isRegistryOrigin(origin: unknown) {
  return typeof origin === "object" && origin !== null && "kind" in origin && origin.kind === "registry";
}

const definitions = () => Object.values(lintMessageRegistry).flatMap((category) => Object.values(category));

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

/** Review a single application's HTTP settings using the same applications as inspection. */
export function previewRepositoryHttpRuntimeOptions(config: unknown, applicationId: string, proposed: Record<string, unknown>): OwnerHttpRuntimeOptionPreview {
  const declaredOptions = Object.entries(proposed ?? {});
  const internalProposed = Object.fromEntries(declaredOptions.map(([id, value]) => [httpDecisionKeys[id as keyof typeof httpDecisionKeys] ?? id, value]));
  const internalConfig = readRepositoryConfiguration(config);
  const model = resolveRepositoryModel(internalConfig);
  const app = model.applications.find(({ id }) => id === applicationId);
  const http = app?.architecture?.profile === "module-layered" ? app.architecture.fastify : undefined;
  const field = `applications.${applicationId}.architecture.extensions.http.decisions`;
  if (!http || !app) return { apiVersion: "monoatlas.owner-http-runtime-preview/v1", version: 1, changes: [], ruleApplications: null, target: null, issues: [{
    field, code: "http-runtime-inactive", message: "Choose a server application with HTTP enabled.",
  }] };

  const candidate = structuredClone(internalConfig);
  Object.assign((candidate.applications[applicationId].architecture as ServerArchitectureConfig).fastify!, { options: internalProposed });
  const issues = validateRepositoryModelConfig(candidate).map((issue) => ({ ...issue,
    field: authoredConfigurationPath(issue.field.split(".")).join("."),
    ...(issue.relatedFields ? { relatedFields: issue.relatedFields.map((field) => authoredConfigurationPath(field.split(".")).join(".")) } : {}),
  }));
  const entry = app.root === "." ? http.entry.file : `${app.root}/${http.entry.file}`;
  const target = { owner: app.owner, entry, manifest: model.workspaces[app.workspaceId].manifest };
  if (Object.keys(internalProposed).length !== declaredOptions.length) return {
    apiVersion: "monoatlas.owner-http-runtime-preview/v1", version: 1, changes: [], ruleApplications: null, target, issues: [{
      field, code: "duplicate-http-decision", message: "Declare each HTTP decision once using its canonical ID.",
    }],
  };
  if (issues.length) return { apiVersion: "monoatlas.owner-http-runtime-preview/v1", version: 1, changes: [], ruleApplications: null, target, issues };

  const candidateModel = resolveRepositoryModel(candidate);
  const optionRules = (sourceModel: RepositoryModel, owner: ResolvedRepositoryApplication) => ({ apiVersion: "monoatlas.rule-applications/v1" as const,
    applications: composeServerRuleApplications(sourceModel, owner).filter(({ ruleId }) => httpRuntimeOptionRuleIds.includes(ruleId)) });
  const after = candidateModel.applications.find(({ id }) => id === applicationId);
  const preview = previewHttpRuntimeOptions(http.options, internalProposed);
  const canonicalOptions = projectHttpRuntimeOptionsDefinition().options;
  const canonicalId = (id: string) => httpDecisionIdByField[id] ?? id;
  const changes = preview.changes.map((change) => {
    const id = canonicalId(change.id) as OwnerHttpRuntimeOptionId;
    return { ...change, id, path: `applications.${applicationId}.architecture.extensions.http.decisions.${id}`,
      definition: canonicalOptions[id] ?? change.definition };
  });
  const optionIssues = preview.issues.map((issue) => {
    const parts = issue.field.split(".");
    const keyIndex = parts.findIndex((part) => Object.values(httpDecisionKeys).some((key) => key === part));
    if (keyIndex >= 0) parts[keyIndex] = canonicalId(parts[keyIndex]);
    const suffix = parts.slice(keyIndex >= 0 ? keyIndex : 0).join(".");
    return { ...issue, field: `applications.${applicationId}.architecture.extensions.http.decisions.${suffix}` };
  });
  return { ...preview, apiVersion: "monoatlas.owner-http-runtime-preview/v1", changes, issues: [...issues, ...optionIssues], target,
    ruleApplications: compareRuleApplications(optionRules(model, app), optionRules(candidateModel, after!)) };
}

const serverMechanismOptions = [
  { id: "http", key: "fastify", module: "http", label: "HTTP", description: "Declare Fastify route and module registration.", create: createServerHttp },
  { id: "schedule", key: "schedule", module: "schedule", label: "Schedule", description: "Declare scheduled jobs and their application startup.", create: createServerSchedule },
  { id: "workers", key: "workers", module: "workers", label: "Workers", description: "Declare workers, logical queues and their application startup.", create: createServerWorkers },
] as const;

function httpDisableReasons(app: ServerApp, model: RepositoryModel) {
  const operations = Object.values(model.system?.operations ?? {});
  const reasons = [];
  if (operations.some(({ owner }) => owner === app.id)) reasons.push({
    code: "system-http-required", message: "HTTP serves system operations owned by this application.",
  });
  if (model.applications.some(({ transport }) => transport?.api === app.id)) reasons.push({
    code: "transport-http-required", message: "HTTP serves a client application that uses this API.",
  });
  if (app.architecture.logging?.requests) reasons.push({
    code: "logging-http-required", message: "Request logging uses this application's HTTP runtime.",
  });
  return reasons;
}

function applicationMechanismOptions(app: ServerApp, model: RepositoryModel) {
  const decisions: ServerArchitectureOptions["decisions"][number][] = [];
  const choices: ServerArchitectureOptions["options"]["choices"][number][] = [];
  for (const { id, key, module, label, description, create } of serverMechanismOptions) {
    const current = Boolean(app.architecture[key]);
    const affects = ["app-bootstrap", "app-assembly"];
    const reasons = id === "http" ? httpDisableReasons(app, model) : [];
    decisions.push({ id, label, description, module, scope: "application",
      current: { value: current, source: "architecture" }, affects,
      options: [false, true].map((value) => ({ value, available: value || reasons.length === 0, reasons: value ? [] : reasons })) });
    choices.push({ id, label, description, current, source: "architecture", options: [false, true].map((value) => {
      if (!value && reasons.length) return { value, source: "architecture", description: reasons.map(({ message }) => message).join(" "), ruleApplications: [] };
      const architecture = { ...app.architecture };
      if (value) { if (!architecture[key]) Object.assign(architecture, { [key]: create(architecture) }); }
      else delete architecture[key];
      const candidate = { ...app, architecture };
      const ruleApplications = composeServerRuleApplications(model, candidate).filter((entry) => entry.module === module)
        .map(({ id, ruleId, controls, applicability }) => ({ id, ruleId, controls, applicability }));
      return { value, source: "architecture", description: value ? description : `Leave ${label.toLowerCase()} undeclared for this application.`, ruleApplications };
    }) });
  }
  return { decisions, choices };
}

function serverOptions(app: ServerApp, location: ReturnType<typeof resolveServerLocation>, ruleApplications: readonly RepositoryRuleApplication[], model: RepositoryModel): ServerArchitectureOptions {
  const unit = location.unit;
  const module = unit ? app.architecture.modules[unit.id] : null;
  const current = module?.portsAndAdapters ?? null;
  const currentLayout = current ? module?.portsAndAdaptersLayout ?? "flat" : null;
  const scope: RepositoryScope = unit
    ? { kind: "business-unit", applicationId: app.id, unitId: unit.id }
    : { kind: "application", applicationId: app.id };
  const candidate: ServerApp | null = unit ? { ...app, architecture: { ...app.architecture, modules: {
    ...app.architecture.modules, [unit.id]: { ...app.architecture.modules[unit.id], portsAndAdapters: true },
  } } } : null;
  const layoutRules = (layout: "flat" | "directional") => {
    if (!candidate || !unit) return [];
    const architecture = { ...candidate.architecture, modules: { ...candidate.architecture.modules,
      [unit.id]: { ...candidate.architecture.modules[unit.id], portsAndAdaptersLayout: layout } } };
    return composeServerRuleApplications(model, { ...candidate, architecture }).filter((application) =>
      application.repositoryScope.kind === "business-unit" && application.repositoryScope.unitId === unit.id &&
      ["BOUNDARY-039", "BOUNDARY-040", "BOUNDARY-041", "BOUNDARY-042", "API-006", "BOUNDARY-059", "BOUNDARY-060",
        "BOUNDARY-061", "BOUNDARY-062", "STRUCTURE-008", "API-010"].includes(application.ruleId))
      .map(({ id, ruleId, controls, applicability }) => ({ id, ruleId, controls, applicability }));
  };
  const enabledPorts = current ? layoutRules(currentLayout!) : layoutRules("flat");
  const layoutOptions = (["flat", "directional"] as const).map((value) => ({
    value,
    available: Boolean(current),
    reasons: current ? [] : [{ code: "extension-disabled", message: "Enable ports and adapters for this module first." }],
  }));
  const mechanisms = unit ? null : applicationMechanismOptions(app, model);
  const http = unit ? null : app.architecture.fastify;
  return {
    apiVersion: "monoatlas.server-architecture-options/v1",
    decisions: unit ? [{
      id: "ports-and-adapters",
      label: "Ports and adapters",
      description: "Activate port dependencies, technical API/storage, adapter privacy and adapter declaration requirements for this module.",
      module: "ports-and-adapters",
      scope: "business-unit",
      current: { value: current, source: "architecture" },
      affects: ["application", "infrastructure", "composition", "presentation"],
      options: [false, true].map((value) => ({ value, available: true, reasons: [] })),
    }, {
      id: "ports-and-adapters-layout",
      label: "Ports and adapters layout",
      description: "Choose whether port and adapter directories stay flat or have matching in and out folders.",
      module: "ports-and-adapters",
      scope: "business-unit",
      current: { value: currentLayout, source: "architecture" },
      affects: ["application", "infrastructure"],
      options: layoutOptions,
    }] : mechanisms!.decisions,
    options: {
      scope,
      choices: unit ? [{
        id: "ports-and-adapters",
        label: "Ports and adapters",
        description: "Activate port dependencies, technical API/storage, adapter privacy and adapter declaration requirements for this module.",
        current,
        source: "architecture",
        options: [false, true].map((value) => ({
          value,
          source: "architecture",
          description: value
            ? "Require application ports for infrastructure dependencies and keep concrete adapters private."
            : "Use the module-layered role boundaries without ports-and-adapters requirements.",
          ruleApplications: value ? enabledPorts : [],
        })),
      }, {
        id: "ports-and-adapters-layout",
        label: "Ports and adapters layout",
        description: "Use the same directory split for application ports and infrastructure adapters.",
        current: currentLayout,
        source: "architecture",
        options: (["flat", "directional"] as const).map((value) => ({
          value,
          source: "architecture",
          description: value === "directional"
            ? "Place contracts and adapters under matching in/ and out/ directories."
            : "Keep ports and adapters directly under their parent directories.",
          ruleApplications: current ? layoutRules(value) : [],
        })),
      }] : mechanisms!.choices,
      ...(unit ? {} : { httpRuntime: {
        definition: projectHttpRuntimeOptionsDefinition(),
        current: projectHttpRuntimeOptionValues(http?.options),
        source: http ? "application-declaration" : "http-inactive",
      } }),
    },
    context: { path: location.path, role: location.role, module: location.role ?? "server-architecture" },
    controls: ruleApplications,
  };
}

const entryLintRules = ["API-002", "API-003", "API-004"];
function moduleApplications(model: RepositoryModel, app: ResolvedRepositoryApplication, policy: readonly RuleApplication[] = []) {
  const rules = { ...model.tooling.rules as Rules, ...app.rules as Rules };
  const names = app.architecture?.profile === "module-layered" ? [app.architecture.entries.public] :
    getRuleControl(rules, "BOUNDARY-007").options.entrypoints as string[] | undefined;
  const sourceRoot = app.paths.source;
  const sourceApplications: Source[] = sourceRoot ? ["API-022", "API-023"].map((ruleId) => ({
    ruleId, scope: "feature", owner: app.id, applicability: "applicable",
    target: { id: `application:${app.id}:workspace-imports`, owner: app.id, paths: [sourceRoot] },
    origins: [{ kind: "application-source", applicationId: app.id }],
  })) : [];
  const sourceRules = composeRuleApplications({ definitions: definitions(), sources: sourceApplications, rules }).applications.map(application => ({
    ...application, id: `${app.id}:${application.id}`, repositoryOwner: app.owner,
    repositoryScope: { kind: "application" as const, applicationId: app.id },
  }));
  const moduleRules = app.units.flatMap(unit => {
    const paths = featurePublicEntryPaths(unit.path, names);
    const privacy = app.profile.id === "react-client" ? ["API-001"] : [];
    const applicationBypass = app.profile.id === "react-client" && app.architecture?.profile === "feature-layered" &&
      Boolean(app.architecture.layers.application && app.architecture.layers.composition && app.architecture.layers.infrastructure)
      ? ["API-025"] : [];
    const sources: Source[] = [...privacy, ...applicationBypass, ...entryLintRules, "API-005", "API-024", ...(app.namedExports ? ["API-020"] : [])].map(ruleId => ({
      ruleId, scope: "feature", owner: unit.id, applicability: "applicable",
      target: { id: `module:${app.id}:${unit.id}:exports`, owner: unit.id,
        ...(ruleId === "API-005" || ruleId === "API-024" ? { paths: [unit.path], excludedPaths: paths } : { paths }) },
      origins: [{ kind: "module-entries", applicationId: app.id, unitId: unit.id },
        ...policy.filter(item => item.ruleId === ruleId && item.owner === unit.id && item.applicability === "applicable")
          .flatMap(item => item.origins)],
    }));
    return composeRuleApplications({ definitions: definitions(), sources, rules }).applications.map(application => ({
      ...application, id: `${app.id}:${application.id}`, repositoryOwner: unit.owner,
      repositoryScope: { kind: "business-unit" as const, applicationId: app.id, unitId: unit.id },
    }));
  });
  return [...sourceRules, ...moduleRules];
}

function packageApplications(model: RepositoryModel, pkg: RepositoryModel["packages"][number]) {
  const sources: Source[] = (pkg.policy.enabled ? packageContractRuleIds(pkg) : []).map((ruleId) => ({
    ruleId, scope: "repository", owner: "repository", applicability: "applicable",
    target: { id: `package:${pkg.id}:contract`, owner: pkg.name,
      paths: [ruleId === "API-015" ? model.workspaces[pkg.workspaceId].manifest! : pkg.root] },
    origins: [{ kind: "package-contract", packageId: pkg.id }],
  }));
  if (pkg.policy.enabled) {
    sources.push(...["API-022", "API-023"].map((ruleId) => ({
      ruleId, scope: "repository" as const, owner: "repository" as const, applicability: "applicable" as const,
      target: { id: `package:${pkg.id}:workspace-imports`, owner: pkg.name, paths: [pkg.root] },
      origins: [{ kind: "package-source", packageId: pkg.id }],
    })));
    const { entries, facades, privacyEntries } = packageApiPaths({ root: pkg.root, packagePolicy: pkg.policy, packageContract: pkg.contract });
    const featureLayout = pkg.policy.layout === "feature-layered";
    const moduleLayout = featureLayout || pkg.policy.layout === "layered" || pkg.policy.layout === "auto" && Boolean(pkg.observedRoles?.infrastructure);
    const add = (ruleId: string, paths: string[], excludedPaths?: string[]) => {
      if (!paths.length) return;
      sources.push({ ruleId, scope: "repository", owner: "repository", applicability: "applicable",
        target: { id: `package:${pkg.id}:features`, owner: pkg.name, paths, ...(excludedPaths ? { excludedPaths } : {}) },
        origins: [{ kind: "package-features", packageId: pkg.id }] });
    };
    for (const ruleId of [...(featureLayout ? packageFeatureRuleIds : []), ...packagePrivacyRules(pkg.policy, pkg.observedRoles)]) {
      if (ruleId === "API-001") add(ruleId, [...privacyEntries]);
      else if (["API-020", "API-021", "STRUCTURE-011", "API-025"].includes(ruleId)) add(ruleId, [...entries]);
      else if (ruleId === "BOUNDARY-073") add(ruleId, [...facades]);
      else add(ruleId, [pkg.root]);
    }
    for (const ruleId of packageSharedRules(pkg.policy, pkg.observedRoles)) add(ruleId, packageSharedRoots({ root: pkg.root, packagePolicy: pkg.policy, observedRoles: pkg.observedRoles }, ruleId));
    for (const ruleId of entryLintRules) {
      const facade = ruleId === "API-003" ? pkg.policy.facade?.explicitExports :
        ruleId === "API-004" ? pkg.policy.facade?.stableNames : undefined;
      const moduleEntries = featureLayout || moduleLayout && facade !== false;
      add(ruleId, [...new Set([...(moduleEntries ? entries : []), ...(facade ? facades : [])])]);
    }
    add("API-005", [pkg.root], [...new Set([...entries, ...facades])]);
    add("API-024", [pkg.root], [...new Set([...entries, ...facades])]);
  }
  return composeRuleApplications({ definitions: Object.values(lintMessageRegistry).flatMap((category) => Object.values(category)),
    sources, rules: model.tooling.rules as Rules }).applications.map((application) => ({ ...application,
    repositoryOwner: pkg.owner, repositoryScope: { kind: "package" as const, packageId: pkg.id } }));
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
  const operationApplications = operationTargets(model, targetPath ? [targetPath] : [], !targetPath).map((target) => {
    const { entry, location, ruleId, controls } = target;
    const source = operationSource(target) as Source;
    const [application] = composeRuleApplications({
      definitions: definitions(), sources: [source], rules: { [ruleId]: getRuleControl(controls, ruleId) },
    }).applications;
    return { ...application, repositoryOwner: target.owner, repositoryScope: location.scope, entry };
  });
  const sourceApplications = Map.groupBy(sourceLintApplications(model), application => application.workspaceId);
  const realizationApplications = Map.groupBy(extensionRuleApplications(model, choices), application => application.repositoryOwner.workspaceId);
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

function ownerChoicesFor(projection: OwnerArchitectureChoiceProjection | undefined, unitId: string | null = null, feature: string | null = null) {
  if (!projection) return null;
  return { ...projection, choices: projection.choices.filter((choice) =>
    (choice.owner.kind !== "business-unit" || choice.owner.unitId === unitId) && (choice.owner.kind !== "package" || !choice.owner.feature || choice.owner.feature === feature)) };
}

// These declarations concern a single configuration document or source root.
// They do not apply recursively to files beneath a matching directory.
function inputApplications(reference: RepositoryModelReference, path: string, location: ReturnType<typeof resolveRepositoryOwner>, app?: ResolvedRepositoryApplication) {
  const sources: Source[] = [];
  const rules = { ...reference.tooling.rules as Rules, ...(app?.rules as Rules ?? {}) };
  const policies: RuleApplication[] = [];
  if (path === CONFIG_FILE_NAME || isConfigFragmentPath(path)) {
    const fragment = path !== CONFIG_FILE_NAME;
    const ids = reference.ownerConfigurationVersion === 4 ? ["TOOLING-013", "TOOLING-014", "TOOLING-015"] : ["TOOLING-013"];
    for (const ruleId of ids) sources.push({
      ruleId, scope: "repository", owner: "repository",
      applicability: fragment ? "unknown" : "applicable",
      target: { id: `configuration:${path}`, owner: "repository", paths: [path] },
      origins: [{ kind: "configuration-document", path }],
      unresolvedInputs: fragment ? [{ source: "configuration-document", status: "unknown",
        reason: "Only documents reached by a configuration include are analyzed. The model alone does not retain include locations." }] : [],
    });
  }
  if (reference.testingSystem) {
    const system = resolveTestingSystem(reference, reference.testingSystem);
    const { owners, suites } = system;
    if (owners.some(({ testRoot }) => path.startsWith(testRoot + "/"))) {
      policies.push(...resolveVitestPolicyRuleApplications({ system, rules }).applications
        .filter((application) => matchesVitestPolicyPath(application, path)));
    }
    for (const owner of owners) {
      if (owner.management !== "managed" || !owner.sourceRoots.includes(path) || !suites.some((suite: { owner: string }) => suite.owner === owner.owner)) continue;
      sources.push({ ruleId: "TEST-037", scope: "repository", owner: "repository", applicability: "applicable",
        target: { id: `testing:${owner.owner}:${path}`, owner: owner.owner, paths: [path] },
        origins: [{ kind: "testing-system", owner: owner.owner, path: "testingSystem.owners[].sourceRoots" }] });
    }
  }
  if (sources.length) policies.push(...composeRuleApplications({ definitions: definitions(), sources, rules }).applications);
  return policies.map((application) => ({
    ...application, repositoryOwner: location.owner ?? { kind: "repository" as const }, repositoryScope: location.scope,
  }));
}

/** Inspect one path using an already resolved repository reference. */
export function inspectRepositoryModelReference(input: RepositoryModel, path: string, { directories = null, resolveCoverage = null, sourceFileFacts }: PathProjectionOptions = {}): ReturnType<typeof projectWorkspaceRuleInspection> {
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
  if (app?.profile.id === "node-server") {
    const serverApp = app as typeof app & ServerApp;
    const ruleApplications = [...app.ruleApplications, ...inputs].filter((application) =>
      (application.target.module !== "source-lint" || sourceFile && matchesSourceLintFile(application.ruleId, path)) &&
      application.target.paths.some((target) => target === "." || path === target || path.startsWith(`${target}/`)) &&
      !application.target.excludedPaths?.some((target) => path === target || path.startsWith(`${target}/`)));
    const serverLocation = resolveServerLocation(serverApp, path);
    const role = serverLocation.entryRole ?? serverLocation.role;
    const boundary = serverLocation.entryRole ? path : serverLocation.path;
    const rules = [...new Set(ruleApplications.map(({ ruleId }) => ruleId))];
    const node = location.status === "declared" ? {
      id: `${app.id}:${location.unitId ?? "application"}:${role ?? "root"}`,
      owner: location.unitId ?? "repository", module: role ?? "server-architecture", path: boundary,
      role, kind: serverLocation.entryRole ? "file" as const : "directory" as const, rules,
    } : null;
    const effects = app.server!.effects.filter((effect) => effect.paths.some((target) =>
      target === "." || path === target || path.startsWith(`${target}/`)));
    const portableOptions = location.unitId
      ? getPortableArchitectureOptions(serverApp.architecture.modules[location.unitId]?.portable ?? null, "node-server", "layered")
      : null;
    return projectWorkspaceRuleInspection({ apiVersion: "monoatlas.repository-path-inspection/v1", fingerprint: reference.fingerprint,
      ...location, uiContracts, path, role, guideRole: serverGuideRole(serverApp, path, serverLocation), boundaryPath: serverLocation.entryRole ? path : location.path, profile: app.profile, node, module: node?.module ?? null,
      context: node ? getNodeInspection({ ...node, role: node.role ?? node.module }, [], [], [], []) : null,
      options: serverOptions(serverApp, { ...serverLocation, role, path: boundary }, ruleApplications, inspectionReference),
      portableOptions,
      ownerChoices: ownerChoicesFor(app.ownerChoices, location.unitId),
      ruleApplications, server: { ...app.server!, effects }, analysis: { status: "not-run" }, coverage: null },
    { reference: inspectionReference, app, pkg, resolveCoverage, relatedRules: rules });
  }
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
  const importScopes = importRuleScopesForPath(unitReference ?? null, node, path);
  const ruleApplications = [...(app?.ruleApplications ?? []), ...(pkg?.ruleApplications ?? []), ...(reference.operationApplications ?? []), ...inputs].filter((application) =>
    (application.target.module !== "source-lint" || sourceFile && matchesSourceLintFile(application.ruleId, path)) &&
    (!pkg && ["API-001", "API-025"].includes(application.ruleId) && application.owner === location.unitId ||
      application.target.paths.some((target) => target === "." || path === target || path.startsWith(`${target}/`) ||
        extensionRealizationRuleIds.has(application.ruleId) && (path === "." || target.startsWith(`${path}/`)))) &&
    !application.target.excludedPaths?.some((target) => path === target || path.startsWith(`${target}/`)) &&
    // Registry fallbacks describe unresolved catalogue activation. They are
    // relevant here only when this boundary names the requirement; they must
    // not make unrelated paths appear to activate every architecture rule.
    (application.applicability !== "unknown" ||
      !application.origins.every((origin) => isRegistryOrigin(origin)) || relatedRules.includes(application.ruleId)))
    .map((application) => {
      if (app && ["API-001", "API-025"].includes(application.ruleId) && !application.target.paths.includes(path)) {
        return { ...application, applicability: "out-of-scope" as const };
      }
      const scope = importScopes?.get(application.ruleId);
      if (!scope || !application.origins.every((origin) => isRegistryOrigin(origin))) return application;
      return { ...application, applicability: scope.policies.length ? "applicable" as const : "out-of-scope" as const,
        unresolvedInputs: [], importSource: scope };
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

/** Resolve design-time controls for a selected repository path without execution evidence. */
export function getRepositoryDesignCoverage(config: RepositoryModelConfig, inspection: RepositoryModelInspection, rules?: readonly string[], reviews?: ArchitectureNodeInspection["reviews"]): ControlCoverage {
  const { path, ruleApplications, applicationId, context } = inspection;
  // Registry fallbacks describe the catalog at repository scope. Only concrete
  // applications and checks declared by the boundary belong in its inspector.
  const projected = rules ?? [...(context?.rules ?? []), ...(inspection.policy?.controls ?? []).map(({ ruleId }) => ruleId),
    ...ruleApplications.filter((entry) => (entry as InspectedRule).origins.some((origin) => !isRegistryOrigin(origin))).map(({ ruleId }) => ruleId)];
  const ids = [...new Set([...projected, ...ruleApplications.filter(({ target }) => target.module === "system").map(({ ruleId }) => ruleId)])];
  const configured = { ...config.tooling.rules as Rules, ...(applicationId ? config.applications[applicationId]?.rules : {}) };
  const controls = Object.fromEntries(ids.map((id) => [id, getRuleControl(configured, id)]));
  return getControlCoverage({ path, rules: ids, reviews: reviews ?? context?.reviews ?? [], definitions: definitions(),
    controls, exceptedRules: ids.filter((id) => isRuleExcepted(controls, id, path)), ruleApplications: { applications: ruleApplications as readonly InspectedRule[] } });
}
