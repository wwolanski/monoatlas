
import type { OwnerHttpRuntimeOptionPreview } from "#src/features/architecture/composition/inspection-public-contract.types.js";
import { projectHttpRuntimeOptionValues, projectHttpRuntimeOptionsDefinition } from "#src/features/architecture/composition/owner-architecture-choices.js";
import { httpDecisionIdByField, httpDecisionKeys } from "#src/features/architecture/domain/architecture-choice-ids.js";
import { httpRuntimeOptionRuleIds, previewHttpRuntimeOptions } from "#src/features/architecture/domain/http-runtime-options.js";
import { getNodeInspection } from "#src/features/architecture/domain/node-inspection.js";
import { authoredConfigurationPath } from "#src/features/architecture/domain/owner-architecture-config.js";
import { getPortableArchitectureOptions } from "#src/features/architecture/domain/portable-options.js";
import type { resolveRepositoryOwner} from "#src/features/architecture/domain/repository-model.js";
import { readRepositoryConfiguration, resolveRepositoryModel, validateRepositoryModelConfig } from "#src/features/architecture/domain/repository-model.js";
import type { OwnerArchitectureChoiceProjection, OwnerHttpRuntimeOptionId, ServerArchitectureOptions, RepositoryScope, RepositoryModel, RepositoryModelReference, RepositoryRuleApplication, ResolvedRepositoryApplication, ServerArchitectureConfig } from "#src/features/architecture/domain/repository-model.types.js";
import { resolveServerLocation, serverGuideRole } from "#src/features/architecture/domain/server-architecture.js";
import { createServerHttp, createServerSchedule, createServerWorkers } from "#src/features/architecture/domain/server-runtime-config.js";
import { matchesSourceLintFile } from "#src/features/architecture/domain/source-lint.js";
import { projectWorkspaceRuleInspection } from "#src/features/inspection/rules.js";
import { composeServerRuleApplications } from "#src/features/rules/applications.js";
import { compareRuleApplications } from "#src/features/rules/index.js";
import type { RuleApplication } from "#src/features/rules/index.js";

type ServerApp = ResolvedRepositoryApplication & { architecture: ServerArchitectureConfig };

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


type InspectionOptions = Parameters<typeof projectWorkspaceRuleInspection>[1];
export function inspectServerPath({ app, pkg, reference, inspectionReference, path, location, uiContracts, inputs, sourceFile, resolveCoverage, ownerChoices }: {
  app: Omit<RepositoryModelReference["applications"][number], "ruleApplications"> & { ruleApplications: readonly (RepositoryRuleApplication & RuleApplication)[] }; pkg: InspectionOptions["pkg"]; reference: RepositoryModelReference; inspectionReference: InspectionOptions["reference"];
  path: string; location: ReturnType<typeof resolveRepositoryOwner>; uiContracts: NonNullable<RepositoryModelReference["uiContracts"]>;
  inputs: readonly (RepositoryRuleApplication & RuleApplication)[]; sourceFile: boolean; resolveCoverage: InspectionOptions["resolveCoverage"]; ownerChoices: OwnerArchitectureChoiceProjection | null;
}): ReturnType<typeof projectWorkspaceRuleInspection> {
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
      ownerChoices: ownerChoices,
      ruleApplications, server: { ...app.server!, effects }, analysis: { status: "not-run" }, coverage: null },
    { reference: inspectionReference, app, pkg, resolveCoverage, relatedRules: rules });
}
