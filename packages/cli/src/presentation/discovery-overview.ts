import { getUiPresentationDecisionOptions } from "@monoatlas/analyzer/architecture";

import { isRecord } from "#cli/presentation/json-view.js";

type Fields = Record<string, unknown>;

// Project only the fields used for display from the selected command's JSON.
function fields(value: unknown): Fields {
  return isRecord(value) ? value : {};
}

function rows(value: unknown): Fields[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function entries(value: unknown): [string, Fields][] {
  return Object.entries(fields(value)).map(([key, item]) => [key, fields(item)]);
}

function list(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function sample<T>(value: unknown, project: (entry: Fields) => T, limit = 8): T[] {
  return list(value).slice(0, limit).map(entry => project(fields(entry)));
}

const ids = (entries: unknown, limit?: number) => sample(entries, ({ id }) => id, limit);
const decision = ({ id, value, source }: Fields) => ({ id, value, source });
const location = ({ name, qualifiedName, path, line, overloads }: Fields) => ({
  name, qualifiedName, path, line,
  ...(Array.isArray(overloads) ? { overloadCount: overloads.length, overloads: overloads.slice(0, 8) } : {}),
});
export function displayValue(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value) ?? "undefined";
}

const choices = (entry: Fields) => rows(entry.options).filter(({ available }) => available);
const availableValues = (entry: Fields) => sample(choices(entry), ({ value }) => value);

function catalogOverview(value: Fields) {
  return {
    blueprints: Object.keys(fields(value.blueprints)),
    decisions: Object.fromEntries(entries(value.decisions).map(([id, entry]) => [id, {
      scope: entry.scope, default: entry.default, choices: Object.keys(fields(entry.options)),
    }])),
    extensions: Object.fromEntries(entries(value.extensions).map(([id, entry]) => [id, {
      scope: entry.scope, default: entry.default,
    }])),
    presets: Object.fromEntries(entries(value.presets).map(([id, entry]) => [id, {
      version: entry.version, choices: Object.keys(fields(entry.options)),
    }])),
  };
}

export function inspectionOverview(value: Fields): ReturnType<typeof projectInspectionOverview> {
  return projectInspectionOverview(value);
}

function projectInspectionOverview(value: Fields) {
  const context = fields(value.context);
  const relatedRules = list(context.rules);
  const node = fields(value.node);
  return {
    status: value.status, path: value.path, existence: value.existence, owner: value.owner, scope: value.scope,
    fileSelection: value.fileSelection, selectionLimitations: value.selectionLimitations,
    boundaryPath: value.boundaryPath, role: value.role,
    node: value.node ? { path: node.path, role: node.role, presence: node.presence } : value.node == null ? value.node : undefined,
    module: value.module, analysis: value.analysis,
    decisions: sample(context.decisions, decision, 16),
    uiContracts: sample(value.uiContracts, (contract) => contract, 32),
    presets: sample(context.presets, ({ module, preset, version, status }) => ({ module, preset, version, status })),
    ruleCount: relatedRules.length, rules: relatedRules.slice(0, 16),
  };
}

export function optionsOverview(value: Fields): ReturnType<typeof projectOptionsOverview> {
  return projectOptionsOverview(value);
}

function projectOptionsOverview(value: Fields) {
  const options = fields(value.options);
  const structuredDecisions = getUiPresentationDecisionOptions()
    .filter(({ id }) => options.apiVersion !== "monoatlas.server-architecture-options/v1" || id === "typed-switch-exhaustiveness")
    .map(({ id, label, description, schema, example }) => ({
      id, label, description, schema, example,
      selection: "explicit structured declaration; example must be adapted to this owner and scope",
    }));
  return {
    status: value.status, path: value.path, owner: value.owner, scope: value.scope, analysis: value.analysis,
    decisionCount: list(options.decisions).length,
    decisions: sample(options.decisions, (entry) => ({
      id: entry.id, scope: entry.scope, current: fields(entry.current).value, available: availableValues(entry),
    }), 32),
    extensions: sample(options.extensions, (entry) => ({
      id: entry.id, current: fields(entry.current).enabled, available: availableValues(entry),
    })),
    presets: sample(options.presets, (entry) => ({
      module: entry.module,
      current: entry.current ? `${displayValue(fields(entry.current).preset)}@${displayValue(fields(entry.current).version)}` : null,
      available: sample(choices(entry), ({ value, version }) => `${displayValue(value)}@${displayValue(version)}`),
    })),
    structuredDecisions,
  };
}

function previewOverview(value: Fields) {
  return {
    status: value.status, path: value.path, scope: value.repositoryScope, request: value.request, outcome: value.outcome,
    execution: value.execution, counts: value.counts,
    configurationChanges: sample(value.configurationChanges, ({ path, operation }) => ({ path, operation })),
    conflicts: sample(value.conflicts, ({ code, message, choices }) => ({ code, message, choices })),
  };
}

function contextOverview(value: Fields) {
  if (value.candidates) {
    return { status: value.status, query: value.query, reason: value.reason,
      candidateCount: list(value.candidates).length, candidates: sample(value.candidates, location) };
  }
  const boundary = fields(value.boundary);
  const verification = fields(value.verification);
  const testing = fields(verification.testing);
  return {
    status: value.status, query: value.query, owner: fields(value.owner).owner, scope: fields(value.owner).scope,
    fileSelection: value.fileSelection, selectionLimitations: value.selectionLimitations,
    boundary: value.boundary && { path: boundary.path, role: boundary.role, module: boundary.module },
    declaration: value.declaration ? location(fields(value.declaration)) : null,
    declarations: sample(value.declarations, location),
    publicEntries: sample(value.publicEntries, ({ key, source }) => ({ key, source })),
    consumerCount: list(value.consumers).length, consumers: list(value.consumers).slice(0, 5),
    verification: {
      status: verification.status,
      applicableRules: sample(verification.applicableRules, ({ ruleId }) => ruleId, 12),
      relatedTests: list(verification.relatedTests).slice(0, 5),
      testing: verification.testing && {
        status: testing.status,
        suites: sample(testing.suites, ({ id, provenance, variants }) => ({ id, provenance, variants: ids(variants) })),
        gates: ids(testing.gates),
      },
    },
  };
}

function referenceOverview(value: Fields) {
  if (value.apiVersion === "monoatlas.repository-model/v1") {
    const owner = ({ id, root }: Fields) => ({ id, root });
    return {
      analysis: value.analysis,
      applicationCount: list(value.applications).length,
      applications: sample(value.applications, ({ id, root, profile, units }) => ({
        id, root, profile, unitCount: list(units).length, units: sample(units, ({ id, path }) => ({ id, path }), 5),
      }), 5),
      packages: sample(value.packages, owner), technical: sample(value.technical, owner),
      unmanaged: sample(value.unmanaged, ({ workspaceId, root }) => ({ workspaceId, root })),
    };
  }
  return {
    profile: value.profile, blueprint: fields(value.architecture).blueprint,
    decisions: sample(rows(value.decisionRecord).filter(({ active }) => active), decision, 16),
    nodeCount: list(value.nodes).length, paths: sample(value.nodes, ({ path }) => path, 16),
  };
}

export function testingInspectionOverview(value: Fields, full = false): ReturnType<typeof projectTestingInspectionOverview> {
  return projectTestingInspectionOverview(value, full);
}

function projectTestingInspectionOverview(value: Fields, full = false) {
  const system = fields(value.system);
  const analysis = fields(value.static);
  const plans = rows(value.suitePlans);
  const suites = rows(system.suites ?? value.suites).filter(({ id }) =>
    !value.selectedPath || plans.some((plan) => plan.suiteId === id));
  const gates = rows(system.gates).filter(({ id }) =>
    !value.selectedPath || plans.some((plan) => list(plan.gates).includes(id)));
  return {
    status: value.status, scope: value.selectedPath ?? fields(value.file).path ?? "repository",
    ...(value.selectedPath ? { selectedPath: value.selectedPath, matchCount: value.matchCount, suitePlans: value.suitePlans } : {}),
    policyVersion: system.apiVersion === "monoatlas.testing-system/v3" ? "v3" : "v2",
    inventory: {
      files: list(value.files).length,
      executable: rows(value.files).filter(({ executable }) => executable).length,
    },
    staticAnalysis: {
      status: analysis.status,
      diagnostics: list(analysis.diagnostics).length,
      unknown: list(analysis.unknown).length,
      limitations: list(analysis.limitations).length,
    },
    execution: fields(analysis.execution).status ?? "not-run",
    ...(Object.hasOwn(system, "vitestPolicy") ? { vitestPolicy: system.vitestPolicy,
      vitestExecutionPolicy: value.vitestExecutionPolicy ?? null } : {}),
    suiteCount: suites.length,
    suites: sample(suites, ({ id, owner, runner, variants }) => ({
      id, owner, runner, variants: ids(variants, full ? Infinity : 8),
    }), full ? Infinity : 12),
    gateCount: gates.length,
    gates: ids(gates, full ? Infinity : 8),
  };
}

export function discoveryOverview(command: string, value: Fields): Fields | undefined {
  if (command === "decisions" && value.apiVersion === "monoatlas.architecture-decisions/v1") return catalogOverview(value);
  if (command === "inspect" && value.apiVersion === "monoatlas.repository-path-inspection/v1") return inspectionOverview(value);
  if (command === "options" && value.apiVersion === "monoatlas.repository-path-inspection/v1") return optionsOverview(value);
  if (command === "options" && value.apiVersion === "monoatlas.decision-preview/v1") return previewOverview(value);
  if (command === "context" && value.apiVersion === "monoatlas.agent-context/v1") return contextOverview(value);
  if (command === "reference" && ["monoatlas.repository-model/v1", "monoatlas.reference/v2"].includes(String(value.apiVersion))) return referenceOverview(value);
  if (command === "tests" && value.operation === "inspect" && Array.isArray(value.files)) return testingInspectionOverview(value);
}
