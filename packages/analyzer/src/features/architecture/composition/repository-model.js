import { projectHttpRuntimeOptionValues, projectHttpRuntimeOptionsDefinition, projectOwnerArchitectureChoices } from "#src/features/architecture/composition/owner-architecture-choices.js";
import { packagePortApplications, packagePortOptions } from "#src/features/architecture/composition/package-port-applications.js";
import { resolveArchitecturePolicyModel } from "#src/features/architecture/composition/policy-effects.js";
import { httpDecisionIdByField, httpDecisionKeys } from "#src/features/architecture/domain/architecture-choice-ids.js";
import { getArchitectureOptions } from "#src/features/architecture/domain/decision-options.js";
import { httpRuntimeOptionRuleIds, previewHttpRuntimeOptions } from "#src/features/architecture/domain/http-runtime-options.js";
import { importRuleScopesForPath } from "#src/features/architecture/domain/import-model.js";
import { resolveArchitecturePath, getNodeInspection } from "#src/features/architecture/domain/node-inspection.js";
import { operationSource, operationTargets } from "#src/features/architecture/domain/operation-contracts/applications.js";
import { authoredConfigurationPath, hasAuthoredArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { packageContractRuleIds } from "#src/features/architecture/domain/package-contract-graph.js";
import { inspectPackageContract, resolvePackageRoleSelection } from "#src/features/architecture/domain/package-contract.js";
import { matchPackageLayer, packageFeaturePolicy } from "#src/features/architecture/domain/package-layers.js";
import { declaredPackagePorts, packagePortReference } from "#src/features/architecture/domain/package-ports.js";
import { getArchitecturePolicyInspection } from "#src/features/architecture/domain/policy-projection.js";
import { createPortAdapterGraph, getDeclaredPortAdapterRelations } from "#src/features/architecture/domain/port-adapter-relations.js";
import { createReferenceArchitecture } from "#src/features/architecture/domain/reference.js";
import { readRepositoryConfiguration, resolveRepositoryModel, resolveRepositoryOwner, validateRepositoryModelConfig } from "#src/features/architecture/domain/repository-model.js";
import { resolveServerLocation, serverGuideRole } from "#src/features/architecture/domain/server-architecture.js";
import { serverRuleApplications } from "#src/features/architecture/domain/server-boundary-contract.js";
import { createServerHttp, createServerSchedule, createServerWorkers } from "#src/features/architecture/domain/server-runtime-config.js";
import { systemRuleIds } from "#src/features/architecture/domain/system-rule-applications.js";
import { resolveTestingSystem } from "#src/features/architecture/domain/testing-system.js";
import { CONFIG_FILE_NAME, isConfigFragmentPath } from "#src/features/configuration/domain/repository-config.js";
import { projectWorkspaceRuleInspection } from "#src/features/inspection/composition/workspace-rule-inspection.js";
import { getControlCoverage } from "#src/features/inspection/domain/control-coverage.js";
import { inspectPackageContext } from "#src/features/inspection/domain/package-inspection.js";
import { resolveRuleApplications } from "#src/features/rules/composition/rule-applications.js";
import { composeServerRuleApplications } from "#src/features/rules/composition/server-rule-applications.js";
import { composeSystemRuleApplications } from "#src/features/rules/composition/system-rule-applications.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { compareRuleApplications, composeRuleApplications } from "#src/features/rules/domain/rule-applications.js";
import { getRuleControl, isRuleExcepted } from "#src/features/rules/domain/rule-controls.js";

const definitions = () => Object.values(lintMessageRegistry).flatMap(Object.values);

function serverReference(model, app) {
  const requirements = composeServerRuleApplications(model, app);
  const activations = serverRuleApplications(app);
  return { ...app, references: [], policy: null, ruleApplications: requirements,
    server: { profile: app.architecture.profile, version: app.architecture.version, architecture: app.architecture,
      roles: app.roles, activations, requirements,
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
export function previewRepositoryHttpRuntimeOptions(config, applicationId, proposed) {
  const declaredOptions = Object.entries(proposed ?? {});
  const internalProposed = Object.fromEntries(declaredOptions.map(([id, value]) => [httpDecisionKeys[id] ?? id, value]));
  const internalConfig = readRepositoryConfiguration(config);
  const model = resolveRepositoryModel(internalConfig);
  const app = model.applications.find(({ id }) => id === applicationId);
  const http = app?.profile.id === "node-server" ? app.architecture.fastify : undefined;
  const field = `applications.${applicationId}.architecture.extensions.http.decisions`;
  if (!http) return { apiVersion: "monoatlas.owner-http-runtime-preview/v1", version: 1, changes: [], ruleApplications: null, target: null, issues: [{
    field, code: "http-runtime-inactive", message: "Choose a server application with HTTP enabled.",
  }] };

  const candidate = structuredClone(internalConfig);
  candidate.applications[applicationId].architecture.fastify.options = internalProposed;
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
  const optionRules = (sourceModel, owner) => ({ apiVersion: "monoatlas.rule-applications/v1",
    applications: composeServerRuleApplications(sourceModel, owner).filter(({ ruleId }) => httpRuntimeOptionRuleIds.includes(ruleId)) });
  const after = candidateModel.applications.find(({ id }) => id === applicationId);
  const preview = previewHttpRuntimeOptions(http.options, internalProposed);
  const canonicalOptions = projectHttpRuntimeOptionsDefinition().options;
  const canonicalId = (id) => httpDecisionIdByField[id] ?? id;
  const changes = preview.changes.map((change) => {
    const id = canonicalId(change.id);
    return { ...change, id, path: `applications.${applicationId}.architecture.extensions.http.decisions.${id}`,
      definition: canonicalOptions[id] ?? change.definition };
  });
  const optionIssues = preview.issues.map((issue) => {
    const parts = issue.field.split(".");
    const keyIndex = parts.findIndex((part) => Object.values(httpDecisionKeys).includes(part));
    if (keyIndex >= 0) parts[keyIndex] = canonicalId(parts[keyIndex]);
    const suffix = parts.slice(keyIndex >= 0 ? keyIndex : 0).join(".");
    return { ...issue, field: `applications.${applicationId}.architecture.extensions.http.decisions.${suffix}` };
  });
  return { ...preview, apiVersion: "monoatlas.owner-http-runtime-preview/v1", changes, issues: [...issues, ...optionIssues], target,
    ruleApplications: compareRuleApplications(optionRules(model, app), optionRules(candidateModel, after)) };
}

const serverMechanismOptions = [
  { id: "http", key: "fastify", module: "http", label: "HTTP", description: "Declare Fastify route and module registration.", create: createServerHttp },
  { id: "schedule", key: "schedule", module: "schedule", label: "Schedule", description: "Declare scheduled jobs and their application startup.", create: createServerSchedule },
  { id: "workers", key: "workers", module: "workers", label: "Workers", description: "Declare workers, logical queues and their application startup.", create: createServerWorkers },
];

function httpDisableReasons(app, model) {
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

function applicationMechanismOptions(app, model) {
  const decisions = [];
  const choices = [];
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
      if (value) architecture[key] ??= create(architecture);
      else delete architecture[key];
      const candidate = { ...app, architecture };
      const ruleApplications = composeServerRuleApplications(model, candidate).filter((entry) => entry.module === module)
        .map(({ id, ruleId, controls, applicability }) => ({ id, ruleId, controls, applicability }));
      return { value, source: "architecture", description: value ? description : `Leave ${label.toLowerCase()} undeclared for this application.`, ruleApplications };
    }) });
  }
  return { decisions, choices };
}

function serverOptions(app, location, ruleApplications, model) {
  const unit = location.unit;
  const module = unit ? app.architecture.modules[unit.id] : null;
  const current = module?.portsAndAdapters ?? null;
  const currentLayout = current ? module.portsAndAdaptersLayout ?? "flat" : null;
  const scope = unit
    ? { kind: "business-unit", applicationId: app.id, unitId: unit.id }
    : { kind: "application", applicationId: app.id };
  const candidate = unit ? { ...app, architecture: { ...app.architecture, modules: {
    ...app.architecture.modules, [unit.id]: { ...app.architecture.modules[unit.id], portsAndAdapters: true },
  } } } : null;
  const layoutRules = (layout) => {
    if (!candidate) return [];
    const architecture = { ...candidate.architecture, modules: { ...candidate.architecture.modules,
      [unit.id]: { ...candidate.architecture.modules[unit.id], portsAndAdaptersLayout: layout } } };
    return composeServerRuleApplications(model, { ...candidate, architecture }).filter((application) =>
      application.repositoryScope.unitId === unit.id &&
      ["BOUNDARY-039", "BOUNDARY-040", "BOUNDARY-041", "BOUNDARY-042", "API-006", "BOUNDARY-059", "BOUNDARY-060",
        "BOUNDARY-061", "BOUNDARY-062", "STRUCTURE-008", "API-010"].includes(application.ruleId))
      .map(({ id, ruleId, controls, applicability }) => ({ id, ruleId, controls, applicability }));
  };
  const enabledPorts = current ? layoutRules(currentLayout) : layoutRules("flat");
  const layoutOptions = ["flat", "directional"].map((value) => ({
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
    }] : mechanisms.decisions,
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
        options: ["flat", "directional"].map((value) => ({
          value,
          source: "architecture",
          description: value === "directional"
            ? "Place contracts and adapters under matching in/ and out/ directories."
            : "Keep ports and adapters directly under their parent directories.",
          ruleApplications: current ? layoutRules(value) : [],
        })),
      }] : mechanisms.choices,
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

function packageApplications(model, pkg) {
  const sources = (pkg.policy.enabled ? packageContractRuleIds(pkg) : []).map((ruleId) => ({
    ruleId, scope: "repository", owner: "repository", applicability: "applicable",
    target: { id: `package:${pkg.id}:contract`, owner: pkg.name,
      paths: [ruleId === "API-015" ? model.workspaces[pkg.workspaceId].manifest : pkg.root] },
    origins: [{ kind: "package-contract", packageId: pkg.id }],
  }));
  return composeRuleApplications({ definitions: Object.values(lintMessageRegistry).flatMap(Object.values),
    sources, rules: model.tooling.rules }).applications.map((application) => ({ ...application,
    repositoryOwner: pkg.owner, repositoryScope: { kind: "package", packageId: pkg.id } }));
}

/** Resolve each application's catalog in isolation; attach qualified identity at the boundary. */
export function getRepositoryModelReference(config, { ownerConfigurationVersion } = {}) {
  return projectModelReference(config, resolveRepositoryModel(config), ownerConfigurationVersion);
}

function removeIllustrativeUnits(references) {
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
}

export function projectModelReference(config, model, ownerConfigurationVersion, targetPath) {
  const target = targetPath === undefined ? null : resolveRepositoryOwner(model, targetPath);
  const choices = projectOwnerArchitectureChoices({ applications: model.applications, packages: model.packages,
    config, authored: hasAuthoredArchitecture(config) || ownerConfigurationVersion === 2 });
  const choicesByApplication = new Map(model.applications.map((app, index) => [app.id, choices.applications[index]]));
  const choicesByPackage = new Map(model.packages.map((pkg, index) => [pkg.id, choices.packages[index]]));
  const systemRuleApplications = composeSystemRuleApplications(model);
  const operationApplications = operationTargets(model).map((target) => {
    const { entry, location, ruleId, controls } = target;
    const source = operationSource(target);
    const [application] = composeRuleApplications({
      definitions: definitions(), sources: [source], rules: { [ruleId]: getRuleControl(controls, ruleId) },
    }).applications;
    return { ...application, repositoryOwner: target.owner, repositoryScope: location.scope, entry };
  });
  const withSystemApplications = (entry, ownerId) => ({ ...entry,
    ruleApplications: [...(entry.ruleApplications ?? []),
      ...operationApplications.filter(({ repositoryOwner }) => repositoryOwner.workspaceId === entry.workspaceId),
      ...systemRuleApplications.filter((application) =>
      application.repositoryScope.kind === "application" ? application.repositoryScope.applicationId === ownerId
        : application.repositoryScope.packageId === ownerId)] });
  const rootOperations = operationApplications.filter(({ repositoryOwner }) => !repositoryOwner.applicationId && !repositoryOwner.packageId);
  return { ...model, ...(rootOperations.length ? { operationApplications: rootOperations } : {}), ...(model.system ? { system: { ...model.system, ruleApplications: systemRuleApplications } } : {}),
    packages: model.packages.map((pkg) => target && target.packageId !== pkg.id ? pkg : withSystemApplications({ ...pkg, ownerChoices: choicesByPackage.get(pkg.id),
      ruleApplications: [...packageApplications(model, pkg), ...packagePortApplications(pkg, model.tooling.rules)] }, pkg.id)),
    applications: model.applications.map((app) => {
    const selected = !target || target.applicationId === app.id;
    // Packages inherit review bindings from client blueprints. Keep those
    // references, but only project effects and rule applications for the owner.
    if (!selected && (!target.packageId || app.profile.id !== "react-client" || app.support === "contract-only")) return app;
    if (app.support === "contract-only") return withSystemApplications({ ...app, ownerChoices: choicesByApplication.get(app.id), references: [], policy: null, ruleApplications: [] }, app.id);
    if (app.profile.id === "node-server") return withSystemApplications({ ...serverReference(model, app), ownerChoices: choicesByApplication.get(app.id) }, app.id);
    const paths = { source: app.paths.source, features: app.paths.units, tests: app.paths.tests, packages: null, tsconfig: null };
    const references = (app.units.length ? app.units.map(({ id }) => id) : [null]).map((unitId) =>
      createReferenceArchitecture({ architecture: app.architecture, paths, ...(unitId ? { featureName: unitId } : {}) }));
    if (!selected) {
      if (!app.units.length) removeIllustrativeUnits(references);
      return { ...app, references };
    }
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
      removeIllustrativeUnits(references);
      policy.boundaries = policy.boundaries.filter(({ owner }) => owner === "repository");
      policy.effects = policy.effects.filter(({ owner }) => owner === "repository");
      const declaredPaths = new Set(policy.boundaries.map(({ path }) => path));
      policy.nodes = policy.nodes.filter(({ path }) => declaredPaths.has(path));
      policy.effects = policy.effects.map((effect) => ({ ...effect, locations: effect.locations.filter(({ path }) => declaredPaths.has(path)) }));
    }
    return withSystemApplications({ ...app, ownerChoices: choicesByApplication.get(app.id), references, policy,
      ruleApplications: ruleApplications.filter(({ owner, ruleId }) =>
        !["API-007", "DEPS-016", ...systemRuleIds].includes(ruleId) && (owner === "repository" || app.units.some(({ id }) => id === owner))) }, app.id);
  }) };
}

/** Same read-only projection in Node, CLI and the browser; execution is always not-run. */
export function inspectRepositoryModelPath(config, path, { directories = null, resolveCoverage = null, ownerConfigurationVersion } = {}) {
  const reference = projectModelReference(config, resolveRepositoryModel(config), ownerConfigurationVersion, path);
  return inspectRepositoryModelReference(reference, path, { directories, resolveCoverage });
}

function ownerChoicesFor(projection, unitId = null, feature = null) {
  if (!projection) return null;
  return { ...projection, choices: projection.choices.filter((choice) =>
    (choice.owner.kind !== "business-unit" || choice.owner.unitId === unitId) && (!choice.owner.feature || choice.owner.feature === feature)) };
}

// These declarations concern a single configuration document or source root.
// They do not apply recursively to files beneath a matching directory.
function inputApplications(reference, path, app) {
  const sources = [];
  if (path === CONFIG_FILE_NAME || isConfigFragmentPath(path)) {
    const fragment = path !== CONFIG_FILE_NAME;
    sources.push({
      ruleId: "TOOLING-013", scope: "repository", owner: "repository",
      applicability: fragment ? "unknown" : "applicable",
      target: { id: `configuration:${path}`, owner: "repository", paths: [path] },
      origins: [{ kind: "configuration-document", path }],
      unresolvedInputs: fragment ? [{ source: "configuration-document", status: "unknown",
        reason: "Only documents reached by a configuration include are analyzed. The model alone does not retain include locations." }] : [],
    });
  }
  if (reference.testingSystem) {
    const { owners, suites } = resolveTestingSystem(reference, reference.testingSystem);
    for (const owner of owners) {
      if (owner.management !== "managed" || !owner.sourceRoots.includes(path) || !suites.some((suite) => suite.owner === owner.owner)) continue;
      sources.push({ ruleId: "TEST-037", scope: "repository", owner: "repository", applicability: "applicable",
        target: { id: `testing:${owner.owner}:${path}`, owner: owner.owner, paths: [path] },
        origins: [{ kind: "testing-system", owner: owner.owner, path: "testingSystem.owners[].sourceRoots" }] });
    }
  }
  if (!sources.length) return [];
  return composeRuleApplications({ definitions: definitions(), sources,
    rules: { ...reference.tooling.rules, ...(app?.rules ?? {}) } }).applications;
}

/** Inspect one path using an already resolved repository reference. */
export function inspectRepositoryModelReference(reference, path, { directories = null, resolveCoverage = null } = {}) {
  const inspectionReference = { ...reference,
    packages: reference.packages.map((pkg) => {
      const roleResolution = resolvePackageRoleSelection(pkg, directories);
      return { ...pkg, roleResolution, observedRoles: roleResolution.roles };
    }) };
  const location = resolveRepositoryOwner(inspectionReference, path);
  const pkg = inspectionReference.packages.find(({ id }) => id === location.packageId);
  const selectedPolicy = pkg && packageFeaturePolicy(pkg.policy, location.scope.feature);
  const packageRoles = pkg && location.scope.feature ? selectedPolicy.layers : pkg?.roleResolution.roles ?? null;
  const packagePorts = packagePortReference(pkg, location.scope?.feature);
  const app = inspectionReference.applications.find(({ id }) => id === location.applicationId);
  const inputs = inputApplications(inspectionReference, path, app);
  if (app?.profile.id === "node-server") {
    const ruleApplications = [...app.ruleApplications, ...inputs].filter((application) => application.target.paths.some((target) =>
      target === "." || path === target || path.startsWith(`${target}/`)));
    const serverLocation = resolveServerLocation(app, path);
    const role = serverLocation.entryRole ?? serverLocation.role;
    const boundary = serverLocation.entryRole ? path : serverLocation.path;
    const rules = [...new Set(ruleApplications.map(({ ruleId }) => ruleId))];
    const node = location.status === "declared" ? {
      id: `${app.id}:${location.unitId ?? "application"}:${role ?? "root"}`,
      owner: location.unitId ?? "repository", module: role ?? "server-architecture", path: boundary,
      role, kind: serverLocation.entryRole ? "file" : "directory", rules,
    } : null;
    const effects = app.server.effects.filter((effect) => effect.paths.some((target) =>
      target === "." || path === target || path.startsWith(`${target}/`)));
    return projectWorkspaceRuleInspection({ apiVersion: "monoatlas.repository-path-inspection/v1", fingerprint: reference.fingerprint,
      ...location, path, role, guideRole: serverGuideRole(app, path, serverLocation), boundaryPath: serverLocation.entryRole ? path : location.path, profile: app.profile, node, module: node?.module ?? null,
      context: node ? getNodeInspection(node, [], [], [], []) : null,
      options: serverOptions(app, { ...serverLocation, role, path: boundary }, ruleApplications, inspectionReference),
      ownerChoices: ownerChoicesFor(app.ownerChoices, location.unitId),
      ruleApplications, server: { ...app.server, effects }, analysis: { status: "not-run" }, coverage: null },
    { reference: inspectionReference, app, pkg, resolveCoverage, relatedRules: rules });
  }
  const unitReference = app?.references.find((item) => item.nodes.some((node) => node.owner === location.unitId)) ?? app?.references[0];
  const match = unitReference ? resolveArchitecturePath(unitReference, path, "unknown") : null;
  const node = match?.node ?? null;
  const packagePolicies = inspectionReference.applications.filter(({ profile }) => profile.id === "react-client")
    .flatMap(({ references = [] }) => references.flatMap(({ policyBindings = [] }) => policyBindings))
    .filter((policy) => policy.checks.every((check) => check.kind === "review") &&
      policy.origins.length > 0 && policy.origins.every((origin) => origin.kind === "blueprint") &&
      (policy.modules.includes(location.role) || policy.nodeIds?.includes(`feature.${location.role}`)));
  const layer = pkg && matchPackageLayer(Object.entries(packageRoles), pkg.root === "." ? path : path.slice(pkg.root.length + 1));
  const packageInspection = pkg ? inspectPackageContext({ name: pkg.name, path: pkg.root, role: location.role, feature: location.scope.feature,
    boundary: layer ? (pkg.root === "." ? layer.directory : `${pkg.root}/${layer.directory}`) : location.path,
    enabled: pkg.policy.enabled, enforcePublicImports: pkg.policy.enforcePublicImports,
    allowedDependencies: pkg.policy.allowedDependencies, roleResolution: pkg.roleResolution }, packagePolicies) : null;
  const repositoryOrigin = (origin) => origin.kind === "blueprint" || origin.scope === "repository";
  const context = packageInspection?.context ?? (node ? getNodeInspection(node,
    location.unitId ? unitReference.decisionRecord : unitReference.decisionRecord.filter((entry) => entry.scope === "repository"),
    location.unitId ? unitReference.policyBindings : unitReference.policyBindings.map((entry) =>
      ({ ...entry, origins: entry.origins.filter(repositoryOrigin) })).filter((entry) => entry.origins.length),
    location.unitId ? unitReference.flows : unitReference.flows.map((entry) =>
      ({ ...entry, origins: entry.origins.filter(repositoryOrigin) })).filter((entry) => entry.origins.length),
    location.unitId ? unitReference.presetRecord : []) : null);
  const relatedRules = [...new Set([...(context?.rules ?? []), ...(unitReference?.nodes ?? [])
    .filter((boundary) => path === boundary.path || path.startsWith(`${boundary.path}/`))
    .flatMap((boundary) => boundary.rules ?? [])])];
  const importScopes = importRuleScopesForPath(unitReference, node, path);
  const ruleApplications = [...(app?.ruleApplications ?? []), ...(pkg?.ruleApplications ?? []), ...(reference.operationApplications ?? []), ...inputs].filter((application) =>
    (application.ruleId === "API-001" || application.target.paths.some((target) => target === "." || path === target || path.startsWith(`${target}/`))) &&
    !application.target.excludedPaths?.some((target) => path === target || path.startsWith(`${target}/`)) &&
    // Registry fallbacks describe unresolved catalogue activation. They are
    // relevant here only when this boundary names the requirement; they must
    // not make unrelated paths appear to activate every architecture rule.
    (application.applicability !== "unknown" ||
      !application.origins.every((origin) => origin.kind === "registry") || relatedRules.includes(application.ruleId)))
    .map((application) => {
      const scope = importScopes?.get(application.ruleId);
      if (!scope || application.applicability !== "unknown" || !application.origins.every((origin) => origin.kind === "registry")) return application;
      return { ...application, applicability: scope.policies.length ? "applicable" : "out-of-scope",
        unresolvedInputs: [], importSource: scope };
    });
  if (packageInspection) packageInspection.context.rules.push(...ruleApplications.map(({ ruleId }) => ruleId)
    .filter((ruleId) => !packageInspection.context.rules.includes(ruleId)));
  const rules = { ...inspectionReference.tooling.rules, ...(app?.rules ?? {}) };
  const coverage = resolveCoverage?.({ path, ruleApplications, rules, relatedRules, tooling: inspectionReference.tooling, architecture: app?.architecture ?? null }) ?? null;
  let options = pkg ? packagePortOptions(pkg, location, ruleApplications, rules) : node ? getArchitectureOptions(unitReference, node, location.unitId ? { featureName: location.unitId } : {}) : null;
  if (!options && app && !location.unitId && (path === `${app.paths.source}/app/state` || path.startsWith(`${app.paths.source}/app/state/`))) {
    const applicationNode = unitReference.nodes.find((entry) => entry.nodeId === "repository.app");
    if (applicationNode) options = getArchitectureOptions(unitReference, applicationNode);
  }
  const policy = app?.policy ? getArchitecturePolicyInspection(app.policy, { path, coverage }) : null;
  return projectWorkspaceRuleInspection({ apiVersion: "monoatlas.repository-path-inspection/v1", fingerprint: reference.fingerprint, ...location, path, boundaryPath: location.path,
    profile: app?.profile ?? null, node: node ?? packageInspection?.node ?? null, module: node?.module ?? null,
    context, options, policy,
    ownerChoices: pkg ? ownerChoicesFor(pkg.ownerChoices, null, location.scope.feature) : ownerChoicesFor(app?.ownerChoices, location.unitId),
    portsAndAdapters: packagePorts ? declaredPackagePorts(packagePorts) : location.unitId ? getDeclaredPortAdapterRelations(unitReference) : createPortAdapterGraph(),
    ruleApplications, ...(pkg ? { package: { ...inspectPackageContract(pkg), layout: pkg.policy.layout,
      portsAndAdapters: Boolean(packagePorts), portsAndAdaptersLayout: selectedPolicy.portsAndAdaptersLayout ?? null,
      roles: packageRoles, roleActivation: pkg.policy.layout === "auto" && directories === null ? "unobserved" : "observed",
      roleResolution: { ...pkg.roleResolution, roles: packageRoles } } } : {}),
    analysis: { status: "not-run" }, coverage },
  { reference: inspectionReference, app, pkg, resolveCoverage, relatedRules });
}

/** Resolve design-time controls for a selected repository path without execution evidence. */
export function getRepositoryDesignCoverage(config, inspection, rules, reviews) {
  const { path, ruleApplications, applicationId, context } = inspection;
  // Registry fallbacks describe the catalog at repository scope. Only concrete
  // applications and checks declared by the boundary belong in its inspector.
  const projected = rules ?? [...(context?.rules ?? []), ...(inspection.policy?.controls ?? []).map(({ ruleId }) => ruleId),
    ...ruleApplications.filter((entry) => entry.origins.some(({ kind }) => kind !== "registry")).map(({ ruleId }) => ruleId)];
  const ids = [...new Set([...projected, ...ruleApplications.filter(({ target }) => target.module === "system").map(({ ruleId }) => ruleId)])];
  const configured = { ...config.tooling.rules, ...(applicationId ? config.applications[applicationId]?.rules : {}) };
  const controls = Object.fromEntries(ids.map((id) => [id, getRuleControl(configured, id)]));
  return getControlCoverage({ path, rules: ids, reviews: reviews ?? context?.reviews ?? [], definitions: definitions(),
    controls, exceptedRules: ids.filter((id) => isRuleExcepted(controls, id, path)), ruleApplications: { applications: ruleApplications } });
}
