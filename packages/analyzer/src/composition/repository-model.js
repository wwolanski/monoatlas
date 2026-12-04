import { resolveArchitecturePolicyModel } from "#src/composition/policy-effects.js";
import { resolveRuleApplications } from "#src/composition/rule-applications.js";
import { composeSystemRuleApplications } from "#src/composition/system-rule-applications.js";
import { getControlCoverage } from "#src/domain/architecture/control-coverage.js";
import { getArchitectureOptions } from "#src/domain/architecture/decision-options.js";
import { importRuleScopesForPath } from "#src/domain/architecture/import-model.js";
import { resolveArchitecturePath, getNodeInspection } from "#src/domain/architecture/node-inspection.js";
import { packageContractRuleIds } from "#src/domain/architecture/package-contract-graph.js";
import { inspectPackageContract, resolvePackageRoles } from "#src/domain/architecture/package-contract.js";
import { inspectPackageContext } from "#src/domain/architecture/package-inspection.js";
import { getArchitecturePolicyInspection } from "#src/domain/architecture/policy-projection.js";
import { createPortAdapterGraph, getDeclaredPortAdapterRelations } from "#src/domain/architecture/port-adapter-relations.js";
import { createReferenceArchitecture } from "#src/domain/architecture/reference.js";
import { resolveRepositoryModel, resolveRepositoryOwner } from "#src/domain/architecture/repository-model.js";
import { resolveServerLocation } from "#src/domain/architecture/server-architecture.js";
import { serverRuleApplications } from "#src/domain/architecture/server-boundary-contract.js";
import { createServerHttp, createServerSchedule, createServerWorkers } from "#src/domain/architecture/server-runtime-config.js";
import { systemRuleIds } from "#src/domain/architecture/system-rule-applications.js";
import { lintMessageRegistry } from "#src/domain/rules/registry/message-registry.js";
import { composeRuleApplications } from "#src/domain/rules/rule-applications.js";
import { getRuleControl, isRuleExcepted } from "#src/domain/rules/rule-controls.js";

const definitions = () => Object.values(lintMessageRegistry).flatMap(Object.values);

function serverApplications(model, app) {
  const entries = serverRuleApplications(app);
  const groups = new Map();
  for (const entry of entries) {
    const unitId = entry.repositoryScope.kind === "business-unit" ? entry.repositoryScope.unitId : null;
    const key = `${entry.ruleId}:${unitId ?? "repository"}`;
    if (!groups.has(key)) groups.set(key, { ...entry, parameters: entry.parameters ? structuredClone(entry.parameters) : undefined, paths: new Set(), unitId });
    const group = groups.get(key);
    if (entry.parameters?.routes && group.parameters) group.parameters.routes = [...new Map(
      [...(group.parameters.routes ?? []), ...entry.parameters.routes].map((route) => [JSON.stringify(route), route])).values()];
    for (const targetPath of entry.paths) group.paths.add(targetPath);
  }
  const sources = [...groups.values()].map((entry) => {
    const ruleId = entry.ruleId;
    const parameters = entry.parameters ?? (ruleId === "BOUNDARY-039" ? { contract: "ports-and-adapters" }
      : ["BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-037", "BOUNDARY-038"].includes(ruleId)
        ? { activation: entry.activation }
        : ["BOUNDARY-040", "BOUNDARY-041", "BOUNDARY-042", "API-006"].includes(ruleId)
          ? { activation: "ports-and-adapters" }
          : /^BOUNDARY-0(?:4[7-9]|5[0-8])$/.test(ruleId) ? { activation: entry.activation } : {});
    const scope = entry.repositoryScope.kind === "business-unit" ? "feature" : "repository";
    const owner = entry.unitId ?? "repository";
    return {
      ruleId, scope, owner, applicability: "applicable", parameters,
      target: { id: `server:${app.id}:${entry.unitId ?? "application"}:${ruleId}`, owner: app.id, paths: [...entry.paths].sort() },
      origins: [{ kind: "server-architecture", applicationId: app.id, ...(entry.unitId ? { unitId: entry.unitId } : {}), activation: entry.activation }],
    };
  });
  const rules = { ...model.tooling.rules, ...app.rules };
  const applications = composeRuleApplications({ definitions: definitions(), sources, rules }).applications;
  return applications.map((application) => {
    const entry = entries.find(({ ruleId, repositoryScope }) => ruleId === application.ruleId &&
      (application.scope === "feature" ? repositoryScope.kind === "business-unit" && repositoryScope.unitId === application.owner
        : repositoryScope.kind === "application"));
    return { ...application, id: `${app.id}:${application.id}`,
      repositoryOwner: entry?.repositoryOwner ?? app.owner,
      repositoryScope: entry?.repositoryScope ?? { kind: "application", applicationId: app.id } };
  });
}

function serverReference(model, app) {
  const requirements = serverApplications(model, app);
  const activations = serverRuleApplications(app);
  return { ...app, references: [], policy: null, ruleApplications: requirements,
    server: { profile: app.architecture.profile, version: app.architecture.version, architecture: app.architecture,
      roles: app.roles, activations, requirements,
      effects: activations.map((activation) => ({
        id: JSON.stringify(["server-effect", app.id, app.workspaceId, activation.ruleId,
          activation.repositoryScope.unitId ?? null, activation.activation]),
        definitionId: `server:${activation.ruleId}`,
        ruleId: activation.ruleId,
        owner: activation.repositoryOwner,
        scope: activation.repositoryScope,
        module: activation.module ?? "server-architecture",
        affects: activation.affects ?? (Object.hasOwn(app.roles, activation.activation) ? [activation.activation] : Object.keys(app.roles)),
        paths: [...activation.paths],
        checks: [{ rule: activation.ruleId }],
        activation: activation.activation,
        execution: { status: "not-run" },
      })) } };
}

const serverMechanismOptions = [
  { id: "fastify", label: "HTTP", description: "Declare Fastify route and module registration.", create: createServerHttp,
    rule: (id) => /^(?:HTTP|SERVER)-/.test(id) || ["BOUNDARY-058", "TOOLING-010"].includes(id) },
  { id: "schedule", label: "Schedule", description: "Declare scheduled jobs and their application startup.", create: createServerSchedule,
    rule: (id) => id.startsWith("SCHEDULE-") },
  { id: "workers", label: "Workers", description: "Declare workers, logical queues and their application startup.", create: createServerWorkers,
    rule: (id) => id.startsWith("WORKER-") },
];

function applicationMechanismOptions(app, tooling, system) {
  const decisions = [];
  const choices = [];
  const systemUsesHttp = Boolean(system?.scaffolding && Object.values(system.operations).some(({ owner }) => owner === app.id));
  for (const { id, label, description, create, rule } of serverMechanismOptions) {
    const current = Boolean(app.architecture[id]);
    const affects = ["app-bootstrap", "app-assembly"];
    const reason = id === "fastify" && systemUsesHttp ? {
      code: "system-http-required", message: "The system scaffold requires HTTP for operations owned by this application.",
    } : null;
    decisions.push({ id, label, description, module: id, scope: "application",
      current: { value: current, source: "architecture" }, affects,
      options: [false, true].map((value) => ({ value, available: value || reason === null, reasons: !value && reason ? [reason] : [] })) });
    choices.push({ id, label, description, current, source: "architecture", options: [false, true].map((value) => {
      if (!value && reason) return { value, source: "architecture", description: reason.message, ruleApplications: [] };
      const architecture = { ...app.architecture };
      if (value) architecture[id] ??= create(architecture);
      else delete architecture[id];
      const ruleApplications = serverApplications({ tooling }, { ...app, architecture }).filter(({ ruleId }) => rule(ruleId))
        .map(({ id, ruleId, controls, applicability }) => ({ id, ruleId, controls, applicability }));
      return { value, source: "architecture", description: value ? description : `Leave ${label.toLowerCase()} undeclared for this application.`, ruleApplications };
    }) });
  }
  return { decisions, choices };
}

function serverOptions(app, location, ruleApplications, tooling, system) {
  const unit = location.unit;
  const current = unit ? app.architecture.modules[unit.id].portsAndAdapters : null;
  const scope = unit
    ? { kind: "business-unit", applicationId: app.id, unitId: unit.id }
    : { kind: "application", applicationId: app.id };
  const candidate = unit ? { ...app, architecture: { ...app.architecture, modules: {
    ...app.architecture.modules, [unit.id]: { ...app.architecture.modules[unit.id], portsAndAdapters: true },
  } } } : null;
  const enabledPorts = candidate ? serverApplications({ tooling }, candidate).filter((application) =>
    ["BOUNDARY-039", "BOUNDARY-040", "BOUNDARY-041", "BOUNDARY-042", "API-006"].includes(application.ruleId) &&
    (application.repositoryScope.unitId === unit.id || application.ruleId === "BOUNDARY-042"))
    .map(({ id, ruleId, controls, applicability }) => ({ id, ruleId, controls, applicability })) : [];
  const mechanisms = unit ? null : applicationMechanismOptions(app, tooling, system);
  return {
    apiVersion: "repoatlas.server-architecture-options/v1",
    decisions: unit ? [{
      id: "portsAndAdapters",
      label: "Ports and adapters",
      description: "Activate port dependencies, technical API/storage, adapter privacy and adapter declaration requirements for this module.",
      module: "ports-and-adapters",
      scope: "business-unit",
      current: { value: current, source: "architecture" },
      affects: ["application", "infrastructure", "composition", "presentation"],
      options: [false, true].map((value) => ({ value, available: true, reasons: [] })),
    }] : mechanisms.decisions,
    options: {
      scope,
      choices: unit ? [{
        id: "portsAndAdapters",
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
      }] : mechanisms.choices,
    },
    context: { path: location.path, role: location.role, module: location.role ?? "server-architecture" },
    controls: ruleApplications,
  };
}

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
  const systemRuleApplications = composeSystemRuleApplications(model);
  const withSystemApplications = (entry, ownerId) => ({ ...entry,
    ruleApplications: [...(entry.ruleApplications ?? []), ...systemRuleApplications.filter((application) =>
      application.repositoryScope.kind === "application" ? application.repositoryScope.applicationId === ownerId
        : application.repositoryScope.packageId === ownerId)] });
  return { ...model, ...(model.system ? { system: { ...model.system, ruleApplications: systemRuleApplications } } : {}),
    packages: model.packages.map((pkg) => withSystemApplications({ ...pkg,
      ruleApplications: packageApplications(model, pkg) }, pkg.id)),
    applications: model.applications.map((app) => {
    if (app.support === "contract-only") return withSystemApplications({ ...app, references: [], policy: null, ruleApplications: [] }, app.id);
    if (app.profile.id === "node-server") return withSystemApplications(serverReference(model, app), app.id);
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
    return withSystemApplications({ ...app, references, policy,
      ruleApplications: ruleApplications.filter(({ owner, ruleId }) =>
        !["API-007", "DEPS-016", ...systemRuleIds].includes(ruleId) && (owner === "repository" || app.units.some(({ id }) => id === owner))) }, app.id);
  }) };
}

/** Same read-only projection in Node, CLI and the browser; execution is always not-run. */
export function inspectRepositoryModelPath(config, path, { directories = null, resolveCoverage = null } = {}) {
  const reference = getRepositoryModelReference(config);
  return inspectRepositoryModelReference(reference, path, { directories, resolveCoverage });
}

/** Inspect one path using an already resolved repository reference. */
export function inspectRepositoryModelReference(reference, path, { directories = null, resolveCoverage = null } = {}) {
  const inspectionReference = directories === null ? reference : { ...reference,
    packages: reference.packages.map((pkg) => ({ ...pkg, observedRoles: resolvePackageRoles(pkg, directories) })) };
  const location = resolveRepositoryOwner(inspectionReference, path);
  const pkg = inspectionReference.packages.find(({ id }) => id === location.packageId);
  const packageRoles = pkg ? pkg.observedRoles ?? resolvePackageRoles(pkg, directories) : null;
  const app = inspectionReference.applications.find(({ id }) => id === location.applicationId);
  if (app?.profile.id === "node-server") {
    const ruleApplications = app.ruleApplications.filter((application) => application.target.paths.some((target) =>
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
    return { apiVersion: "repoatlas.repository-path-inspection/v1", fingerprint: reference.fingerprint,
      ...location, path, role, boundaryPath: serverLocation.entryRole ? path : location.path, profile: app.profile, node, module: node?.module ?? null,
      context: node ? getNodeInspection(node, [], [], [], []) : null,
      options: serverOptions(app, { ...serverLocation, role, path: boundary }, ruleApplications, inspectionReference.tooling, inspectionReference.system),
      ruleApplications, server: { ...app.server, effects }, analysis: { status: "not-run" }, coverage: null };
  }
  const unitReference = app?.references.find((item) => item.nodes.some((node) => node.owner === location.unitId)) ?? app?.references[0];
  const match = unitReference ? resolveArchitecturePath(unitReference, path, "unknown") : null;
  const node = match?.node ?? null;
  const packagePolicies = inspectionReference.applications.filter(({ profile }) => profile.id === "react-client")
    .flatMap(({ references = [] }) => references.flatMap(({ policyBindings = [] }) => policyBindings))
    .filter((policy) => policy.checks.every((check) => check.kind === "review") &&
      policy.origins.length > 0 && policy.origins.every((origin) => origin.kind === "blueprint") &&
      (policy.modules.includes(location.role) || policy.nodeIds?.includes(`feature.${location.role}`)));
  const packageInspection = pkg ? inspectPackageContext({ name: pkg.name, path: pkg.root, role: location.role,
    boundary: location.role ? (pkg.root === "." ? packageRoles[location.role] : `${pkg.root}/${packageRoles[location.role]}`) : pkg.root,
    enabled: pkg.policy.enabled, enforcePublicImports: pkg.policy.enforcePublicImports,
    allowedDependencies: pkg.policy.allowedDependencies }, packagePolicies) : null;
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
  const ruleApplications = [...(app?.ruleApplications ?? []), ...(pkg?.ruleApplications ?? [])].filter((application) =>
    application.target.paths.some((target) => target === "." || path === target || path.startsWith(`${target}/`)) &&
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
  let options = node ? getArchitectureOptions(unitReference, node, location.unitId ? { featureName: location.unitId } : {}) : null;
  if (!options && app && !location.unitId && (path === `${app.paths.source}/app/state` || path.startsWith(`${app.paths.source}/app/state/`))) {
    const applicationNode = unitReference.nodes.find((entry) => entry.nodeId === "repository.app");
    if (applicationNode) options = getArchitectureOptions(unitReference, applicationNode);
  }
  const policy = app?.policy ? getArchitecturePolicyInspection(app.policy, { path, coverage }) : null;
  return { apiVersion: "repoatlas.repository-path-inspection/v1", fingerprint: reference.fingerprint, ...location, path, boundaryPath: location.path,
    profile: app?.profile ?? null, node: node ?? packageInspection?.node ?? null, module: node?.module ?? null,
    context, options, policy,
    portsAndAdapters: location.unitId ? getDeclaredPortAdapterRelations(unitReference) : createPortAdapterGraph(),
    ruleApplications, ...(pkg ? { package: { ...inspectPackageContract(pkg), layout: pkg.policy.layout,
      roles: packageRoles, roleActivation: pkg.policy.layout === "auto" && directories === null ? "unobserved" : "observed" } } : {}),
    analysis: { status: "not-run" }, coverage };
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
