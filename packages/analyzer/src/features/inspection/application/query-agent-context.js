const unique = (values) => [...new Set(values)].sort((left, right) => left.localeCompare(right));

function compactPolicy(context) {
  if (!context) return null;
  return {
    rules: context.rules ?? [],
    decisions: (context.decisions ?? []).map(({ id, value, module, affectedModules, origins }) => ({ id, value, module, affectedModules, origins })),
    reviews: (context.reviews ?? []).map(({ id, label, description }) => ({ id, label, description })),
    flows: (context.flows ?? []).map(({ id, from, via, to, origins }) => ({ id, from, via, to, origins })),
    policies: (context.policies ?? []).map(({ id, label, checks, origins }) => ({ id, label, checks, origins })),
  };
}

function compactCoverage(coverage, scopedRuleIds) {
  if (!coverage || typeof coverage !== "object") return coverage ?? null;
  return {
    status: coverage.status ?? null,
    rules: (coverage.rules ?? []).filter(({ ruleId }) => !scopedRuleIds || scopedRuleIds.has(ruleId))
      .map(({ ruleId, status, configuration, executors = [] }) => ({
      ruleId,
      status,
      enabled: configuration?.enabled ?? null,
      severity: configuration?.severity ?? null,
      excepted: configuration?.excepted ?? null,
      exceptions: configuration?.excepted ? configuration.exceptions : [],
      executors: executors.map(({ executor, status: executorStatus }) => ({ id: executor.rule, status: executorStatus })),
    })),
    reviews: (coverage.reviews ?? []).map(({ id, label, status }) => ({ id, label, status })),
  };
}

/** Build a compact, serializable context from repository observations. */
export function queryAgentContext({ inspection, target, symbol = null, declarations = [], importers = [], relatedModules = [], tests = [], portsAndAdapters = null, testing = null, publicEntries = null, impact = null, sourceLimitations = [] } = {}) {
  const matches = symbol ? declarations.filter((entry) => entry.name === symbol || entry.qualifiedName === symbol) : [];
  if (symbol && matches.length !== 1) {
    return {
      apiVersion: "monoatlas.agent-context/v1",
      status: matches.length ? "ambiguous" : "not-found",
      query: { target: target ?? null, symbol },
      candidates: matches.map(({ name, qualifiedName, path, line, kind }) => ({ name, qualifiedName, path, line, kind })),
    };
  }

  const declaration = matches[0] ?? null;
  const path = declaration?.path ?? inspection?.path ?? target ?? null;
  const owner = inspection ? {
    status: inspection.status,
    owner: inspection.owner ?? null,
    scope: inspection.scope ?? null,
    applicationId: inspection.applicationId ?? null,
    packageId: inspection.packageId ?? null,
    unitId: inspection.unitId ?? null,
    role: inspection.role ?? null,
  } : null;
  const node = inspection?.node ?? null;
  const graph = portsAndAdapters ?? inspection?.portsAndAdapters;
  // The graph also recognizes JSDoc typedefs that the general symbol index can omit.
  const portIds = new Set((graph?.symbols ?? []).filter((entry) =>
    entry.file === path && (!declaration || entry.name === declaration.name)).map((entry) => entry.id));
  const relatedRelations = (graph?.relations ?? []).filter((relation) => portIds.has(relation.source) || portIds.has(relation.target));
  const directIds = new Set(relatedRelations.flatMap(({ source, target: relatedTarget }) => [source, relatedTarget]));
  const queriedIds = new Set([...portIds, ...directIds]);
  const relatedBindings = (graph?.bindings ?? []).filter((binding) =>
    binding.ports?.some((portId) => portIds.has(portId)) ||
    portIds.has(binding.operation) || portIds.has(binding.composition) ||
    (binding.candidates ?? []).some(({ symbolId }) => portIds.has(symbolId)));
  for (const binding of relatedBindings) {
    queriedIds.add(binding.composition);
    queriedIds.add(binding.operation);
    (binding.ports ?? []).forEach((portId) => queriedIds.add(portId));
    (binding.candidates ?? []).forEach(({ symbolId }) => queriedIds.add(symbolId));
  }
  const adapterIds = new Set((graph?.adapterPoints ?? []).filter((point) => point.ports?.some((id) => portIds.has(id)))
    .map(({ symbolId }) => symbolId));
  const compositionRelations = (graph?.relations ?? []).filter((relation) => relation.kind === "composition" &&
    typeof relation.provenance === "string" && relation.provenance.startsWith("passes-adapter:") &&
    adapterIds.has(relation.provenance.slice("passes-adapter:".length)) &&
    (directIds.has(relation.source) || directIds.has(relation.target)));
  relatedRelations.push(...compositionRelations);
  const relatedIds = new Set([...queriedIds, ...compositionRelations.flatMap(({ source, target: relatedTarget }) => [source, relatedTarget])]);
  const roleOrder = new Map([["outbound-port", 0], ["application-entry", 1], ["outbound-adapter", 2], ["composition", 3]]);
  const relatedSymbols = (graph?.symbols ?? []).filter((entry) => relatedIds.has(entry.id))
    .sort((left, right) => (roleOrder.get(left.responsibilities?.[0]) ?? 9) - (roleOrder.get(right.responsibilities?.[0]) ?? 9))
    .map(({ id, owner: symbolOwner, file, name, responsibilities, location }) =>
      ({ id, owner: symbolOwner, file, name, responsibilities, location }));
  const declaredEntries = publicEntries ?? (inspection?.package?.contract?.entries
    ? Object.entries(inspection.package.contract.entries).map(([key, entry]) => ({ key,
      source: entry.source, kind: entry.kind, capabilities: entry.capabilities }))
    : []);
  const targetSpecificity = (application) => Math.max(0, ...(application.target?.paths ?? [])
    .filter((candidate) => candidate === "." || path === candidate || path?.startsWith(`${candidate}/`))
    .map((candidate) => candidate.length));
  const scopedRuleIds = Array.isArray(inspection?.context?.rules) ? new Set(inspection.context.rules) : null;
  const rules = [...(inspection?.ruleApplications ?? [])]
    .filter(({ ruleId }) => !scopedRuleIds || scopedRuleIds.has(ruleId)).sort((left, right) =>
    targetSpecificity(right) - targetSpecificity(left)).map((application) => ({
    ruleId: application.ruleId,
    summary: application.summary,
    applicability: application.applicability,
    ...(application.importSource ? { importSource: application.importSource } : {}),
    ...(application.applicability === "unknown" ? {
      unresolvedInputs: application.unresolvedInputs ?? [],
      reason: application.origins?.length && application.origins.every((origin) => origin.kind === "registry")
        ? "Only a catalog entry is available. MonoAtlas cannot confirm that the rule applies here."
        : "MonoAtlas could not resolve the conditions that determine whether the rule applies here.",
    } : {}),
    enabled: application.controls?.enabled ?? null,
    severity: application.controls?.severity ?? null,
    excepted: inspection?.coverage?.rules?.find((entry) => entry.ruleId === application.ruleId)?.configuration?.excepted ?? null,
  }));
  const applicableRules = rules.filter((rule) => rule.applicability === "applicable");
  const unresolvedRules = rules.filter((rule) => rule.applicability === "unknown");
  const visibleRules = scopedRuleIds && new Set(scopedRuleIds);
  const inScope = new Set([...applicableRules, ...unresolvedRules].map((rule) => rule.ruleId));
  for (const rule of rules) if (!inScope.has(rule.ruleId)) visibleRules?.delete(rule.ruleId);
  const policy = compactPolicy(inspection?.context);
  if (policy && visibleRules) policy.rules = policy.rules.filter((id) => visibleRules.has(id));
  const limitations = sourceLimitations.slice(0, 6).map((entry) => typeof entry === "string" ? entry :
    { path: entry.path ?? entry.file ?? null, reason: entry.message ?? entry.reason ?? entry.code ?? "unresolved-import" });
  if (!sourceLimitations.some((entry) => entry?.code === "static-import-evidence")) {
    limitations.unshift("Static import and relation evidence does not establish runtime calls or execution success.");
  }

  return {
    apiVersion: "monoatlas.agent-context/v1",
    status: inspection?.status === "declared" || declaration ? "resolved" : inspection?.status ?? "unmanaged",
    query: { target: target ?? null, symbol: symbol ?? null },
    declaration,
    declarations: declaration ? [declaration] : declarations,
    owner,
    boundary: {
      path: inspection?.boundaryPath ?? inspection?.path ?? null,
      module: inspection?.module ?? node?.module ?? null,
      role: inspection?.role ?? node?.role ?? null,
      context: policy,
    },
    publicEntries: declaredEntries,
    portsAndAdapters: {
      status: graph?.status ?? "not-run",
      boundaries: (graph?.boundaries ?? []).map(({ path: boundaryPath, role, responsibility }) =>
        ({ path: boundaryPath, role, responsibility })),
      symbols: relatedSymbols,
      relations: relatedRelations.map(({ kind, source, target: relatedTarget, location, provenance, recognition }) =>
        ({ kind, source, target: relatedTarget, location, provenance, recognition })),
      bindings: relatedBindings.map(({ owner: bindingOwner, composition, operation, entries, parameter, dependency,
        ports, location, status: bindingStatus, candidates, reason, repositoryOwner }) => ({
        owner: bindingOwner, composition, operation, parameter,
        ...(entries ? { entries } : {}), ...(dependency ? { dependency } : {}), ports, location,
        status: bindingStatus, candidates, ...(reason ? { reason } : {}),
        ...(repositoryOwner ? { repositoryOwner } : {}),
      })),
      adapterPoints: (graph?.adapterPoints ?? []).filter((point) => relatedIds.has(point.symbolId)).map(({ symbolId, file: adapterFile, name, location, status: adapterStatus, ports }) =>
        ({ symbolId, file: adapterFile, name, location, status: adapterStatus, ports })),
      uncertainty: {
        status: graph?.unknown?.length ? "partial" : graph?.status ?? "not-run",
        unresolvedFacts: graph?.unknown?.length ?? 0,
        reasons: unique((graph?.unknown ?? []).map((entry) => typeof entry === "string" ? entry : entry.reason ?? entry.code ?? "unresolved-fact")).slice(0, 6),
      },
    },
    consumers: unique(importers.filter((entry) => entry.path !== path).map((entry) => entry.path)),
    consumerEvidence: importers.filter((entry) => entry.path !== path).slice(0, 30),
    relatedModules: relatedModules.slice(0, 20),
    impact,
    verification: {
      coverage: compactCoverage(inspection?.coverage, visibleRules),
      applicableRules,
      unresolvedRules,
      relatedTests: unique(tests.map((entry) => typeof entry === "string" ? entry : entry.path)),
      testing,
      status: "not-run",
    },
    limitations,
  };
}
