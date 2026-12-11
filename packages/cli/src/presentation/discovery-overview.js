const sample = (entries = [], project, limit = 8) => entries.slice(0, limit).map(project);
const ids = (entries, limit) => sample(entries, ({ id }) => id, limit);
const decision = ({ id, value, source }) => ({ id, value, source });
const location = ({ name, qualifiedName, path, line }) => ({ name, qualifiedName, path, line });
const availableValues = (entry) => sample(entry.options.filter(({ available }) => available), ({ value }) => value);

function catalogOverview(value) {
  return {
    blueprints: Object.keys(value.blueprints),
    decisions: Object.fromEntries(Object.entries(value.decisions).map(([id, entry]) => [id, {
      scope: entry.scope, default: entry.default, choices: Object.keys(entry.options),
    }])),
    extensions: Object.fromEntries(Object.entries(value.extensions).map(([id, entry]) => [id, {
      scope: entry.scope, default: entry.default,
    }])),
    presets: Object.fromEntries(Object.entries(value.presets).map(([id, entry]) => [id, {
      version: entry.version, choices: Object.keys(entry.options),
    }])),
  };
}

function inspectionOverview(value) {
  const relatedRules = value.context?.rules ?? [];
  return {
    status: value.status, path: value.path, existence: value.existence, owner: value.owner, scope: value.scope,
    boundaryPath: value.boundaryPath, role: value.role,
    node: value.node && { path: value.node.path, role: value.node.role, presence: value.node.presence },
    module: value.module, analysis: value.analysis,
    decisions: sample(value.context?.decisions, decision, 16),
    presets: sample(value.context?.presets, ({ module, preset, version, status }) => ({ module, preset, version, status })),
    ruleCount: relatedRules.length, rules: relatedRules.slice(0, 16),
  };
}

function optionsOverview(value) {
  const { options } = value;
  return {
    status: value.status, path: value.path, owner: value.owner, scope: value.scope, analysis: value.analysis,
    decisionCount: options?.decisions.length ?? 0,
    decisions: sample(options?.decisions, (entry) => ({
      id: entry.id, scope: entry.scope, current: entry.current?.value, available: availableValues(entry),
    }), 32),
    extensions: sample(options?.extensions, (entry) => ({
      id: entry.id, current: entry.current?.enabled, available: availableValues(entry),
    })),
    presets: sample(options?.presets, (entry) => ({
      module: entry.module,
      current: entry.current ? `${entry.current.preset}@${entry.current.version}` : null,
      available: sample(entry.options.filter(({ available }) => available), ({ value, version }) => `${value}@${version}`),
    })),
  };
}

function previewOverview(value) {
  return {
    status: value.status, path: value.path, scope: value.repositoryScope, request: value.request, outcome: value.outcome,
    execution: value.execution, counts: value.counts,
    configurationChanges: sample(value.configurationChanges, ({ path, operation }) => ({ path, operation })),
    conflicts: sample(value.conflicts, ({ code, message, choices }) => ({ code, message, choices })),
  };
}

function contextOverview(value) {
  if (value.candidates) {
    return { status: value.status, query: value.query, reason: value.reason,
      candidateCount: value.candidates.length, candidates: sample(value.candidates, location) };
  }
  const { boundary, verification } = value;
  return {
    status: value.status, query: value.query, owner: value.owner?.owner, scope: value.owner?.scope,
    boundary: boundary && { path: boundary.path, role: boundary.role, module: boundary.module },
    declaration: value.declaration ? location(value.declaration) : null,
    declarations: sample(value.declarations, location),
    publicEntries: sample(value.publicEntries, ({ key, source }) => ({ key, source })),
    consumerCount: value.consumers.length, consumers: value.consumers.slice(0, 5),
    verification: {
      status: verification.status,
      applicableRules: sample(verification.applicableRules, ({ ruleId }) => ruleId, 12),
      relatedTests: verification.relatedTests.slice(0, 5),
      testing: verification.testing && {
        status: verification.testing.status,
        suites: sample(verification.testing.suites, ({ id, provenance, variants }) => ({ id, provenance, variants: ids(variants) })),
        gates: ids(verification.testing.gates),
      },
    },
  };
}

function referenceOverview(value) {
  if (value.apiVersion === "monoatlas.repository-model/v1") {
    const owner = ({ id, root }) => ({ id, root });
    return {
      analysis: value.analysis,
      applicationCount: value.applications.length,
      applications: sample(value.applications, ({ id, root, profile, units }) => ({
        id, root, profile, unitCount: units.length, units: sample(units, ({ id, path }) => ({ id, path }), 5),
      }), 5),
      packages: sample(value.packages, owner), technical: sample(value.technical, owner),
      unmanaged: sample(value.unmanaged, ({ workspaceId, root }) => ({ workspaceId, root })),
    };
  }
  return {
    profile: value.profile, blueprint: value.architecture.blueprint,
    decisions: sample(value.decisionRecord.filter(({ active }) => active), decision, 16),
    nodeCount: value.nodes.length, paths: sample(value.nodes, ({ path }) => path, 16),
  };
}

export function testingInspectionOverview(value, full = false) {
  const suites = value.system?.suites ?? value.suites ?? [];
  const gates = value.system?.gates ?? [];
  return {
    status: value.status, scope: value.file?.path ?? "repository",
    inventory: {
      files: value.files.length,
      executable: value.files.filter(({ executable }) => executable).length,
    },
    staticAnalysis: {
      status: value.static?.status,
      diagnostics: value.static?.diagnostics?.length ?? 0,
      unknown: value.static?.unknown?.length ?? 0,
      limitations: value.static?.limitations?.length ?? 0,
    },
    execution: value.static?.execution?.status ?? "not-run",
    suiteCount: suites.length,
    suites: sample(suites, ({ id, owner, runner, variants }) => ({
      id, owner, runner, variants: ids(variants, full ? Infinity : 8),
    }), full ? Infinity : 12),
    gateCount: gates.length,
    gates: ids(gates, full ? Infinity : 8),
  };
}

export function discoveryOverview(command, value) {
  if (command === "decisions" && value.apiVersion === "monoatlas.architecture-decisions/v1") return catalogOverview(value);
  if (command === "inspect" && value.apiVersion === "monoatlas.repository-path-inspection/v1") return inspectionOverview(value);
  if (command === "options" && value.apiVersion === "monoatlas.repository-path-inspection/v1") return optionsOverview(value);
  if (command === "options" && value.apiVersion === "monoatlas.decision-preview/v1") return previewOverview(value);
  if (command === "context" && value.apiVersion === "monoatlas.agent-context/v1") return contextOverview(value);
  if (command === "reference" && ["monoatlas.repository-model/v1", "monoatlas.reference/v2"].includes(value.apiVersion)) return referenceOverview(value);
  if (command === "tests" && value.operation === "inspect" && Array.isArray(value.files)) return testingInspectionOverview(value);
}
