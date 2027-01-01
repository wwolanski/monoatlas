import type { ArchitectureNodeInspection } from "#src/features/architecture/index.js";
import type { ContextDeclaration, ContextImporter } from "#src/features/inspection/application/ports/out/types/inspection-port.js";
import type { PathSelectionDecision } from "#src/features/repository/selection.js";

function registryOrigin(origin: unknown): boolean {
  return typeof origin === "object" && origin !== null && "kind" in origin && origin.kind === "registry";
}

type AgentDeclaration = Pick<ContextDeclaration, "name" | "qualifiedName" | "path" | "overloads"> & {
  readonly id?: string;
  readonly line?: number;
  readonly kind?: string;
};
type AgentImport = Pick<ContextImporter, "path"> & Partial<ContextImporter>;
type AgentRuleApplication = {
  readonly ruleId: string;
  readonly summary?: string;
  readonly applicability: string;
  readonly target?: { readonly paths?: readonly string[] };
  readonly importSource?: unknown;
  readonly unresolvedInputs?: readonly unknown[];
  readonly origins?: readonly unknown[];
  readonly controls?: { readonly enabled?: boolean | null; readonly severity?: string | null };
};
type AgentCoverage = {
  readonly status?: string;
  readonly rules?: readonly {
    readonly ruleId: string;
    readonly status?: string;
    readonly configuration?: { readonly enabled?: boolean | null; readonly severity?: string | null;
      readonly excepted?: boolean | null; readonly exceptions?: readonly string[] };
    readonly executors?: readonly { readonly executor: { readonly rule: string }; readonly status: string }[];
  }[];
  readonly reviews?: readonly { readonly id: string; readonly label: string; readonly status: string }[];
};
type AgentSymbol = { readonly id: string; readonly owner?: string; readonly file: string; readonly name: string;
  readonly responsibilities?: readonly string[]; readonly location?: unknown };
type AgentPortGraph = {
  readonly status?: string;
  readonly boundaries?: readonly { readonly path: string; readonly role: string; readonly responsibility?: string }[];
  readonly symbols?: readonly AgentSymbol[];
  readonly relations?: readonly { readonly source: string; readonly target: string; readonly kind: string;
    readonly location?: unknown; readonly provenance?: string; readonly recognition?: unknown }[];
  readonly bindings?: readonly { readonly owner?: string; readonly composition: string; readonly operation: string;
    readonly entries?: readonly unknown[]; readonly parameter?: unknown; readonly dependency?: unknown; readonly ports?: readonly string[];
    readonly location?: unknown; readonly status?: string; readonly candidates?: readonly { readonly symbolId: string }[];
    readonly reason?: string; readonly repositoryOwner?: unknown }[];
  readonly adapterPoints?: readonly { readonly symbolId: string; readonly file: string; readonly name: string;
    readonly location?: unknown; readonly status: string; readonly ports?: readonly string[] }[];
  readonly unknown?: readonly (string | { readonly reason?: string; readonly code?: string })[];
};
type AgentInspection = {
  readonly status?: string;
  readonly path?: string | null;
  readonly owner?: unknown;
  readonly scope?: unknown;
  readonly applicationId?: string | null;
  readonly packageId?: string | null;
  readonly unitId?: string | null;
  readonly role?: string | null;
  readonly boundaryPath?: string | null;
  readonly module?: string | null;
  readonly node?: { readonly module?: string | null; readonly role?: string | null } | null;
  readonly context?: Partial<ArchitectureNodeInspection> | null;
  readonly package?: { readonly contract?: { readonly entries?: Readonly<Record<string, {
    readonly source?: string; readonly kind?: string; readonly capabilities?: readonly string[] }>> } | null } | null;
  readonly portsAndAdapters?: AgentPortGraph | null;
  readonly ruleApplications?: readonly AgentRuleApplication[];
  readonly coverage?: AgentCoverage | null;
};
interface AgentContextQueryInput {
  readonly inspection?: AgentInspection | null;
  readonly fileSelection?: PathSelectionDecision | null;
  readonly selectionLimitations?: readonly string[];
  readonly target?: string | null;
  readonly symbol?: string | null;
  readonly declarations?: readonly AgentDeclaration[];
  readonly importers?: readonly AgentImport[];
  readonly relatedModules?: readonly unknown[];
  readonly tests?: readonly (string | { readonly path: string })[];
  readonly portsAndAdapters?: AgentPortGraph | null;
  readonly testing?: unknown;
  readonly publicEntries?: readonly unknown[] | null;
  readonly impact?: unknown;
  readonly sourceLimitations?: readonly (string | { readonly path?: string; readonly file?: string; readonly message?: string;
    readonly reason?: string; readonly code?: string })[];
}

const unique = (values: Iterable<string>): string[] => [...new Set(values)].sort((left, right) => left.localeCompare(right));

function compactPolicy(context: Partial<ArchitectureNodeInspection> | null | undefined) {
  if (!context) return null;
  return {
    rules: context.rules ?? [],
    decisions: (context.decisions ?? []).map((decision) => ({
      id: decision.id, value: decision.value, module: decision.module, affectedModules: decision.affectedModules,
      origins: "origins" in decision ? decision.origins : undefined,
    })),
    reviews: (context.reviews ?? []).map(({ id, label, description }) => ({ id, label, description })),
    flows: (context.flows ?? []).map(({ id, from, via, to, origins }) => ({ id, from, via, to, origins })),
    policies: (context.policies ?? []).map(({ id, label, checks, origins }) => ({ id, label, checks, origins })),
  };
}

function compactCoverage(coverage: AgentCoverage | null | undefined, scopedRuleIds: Set<string> | null) {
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

interface CandidateResult {
  apiVersion: "monoatlas.agent-context/v1";
  status: "ambiguous" | "not-found";
  query: { target: string | null; symbol: string };
  candidates: Pick<AgentDeclaration, "name" | "qualifiedName" | "path" | "line" | "kind">[];
  fileSelection?: PathSelectionDecision | null;
  limitations: string[];
}

/** Build a compact, serializable context from repository observations. */
export function queryAgentContext(input: AgentContextQueryInput = {}): CandidateResult | ReturnType<typeof resolvedContext> {
  const { target, symbol, declarations = [], fileSelection, selectionLimitations = [] } = input;
  const matches = symbol ? declarations.filter((entry) => entry.name === symbol || entry.qualifiedName === symbol) : [];
  if (symbol && matches.length !== 1) {
    return {
      apiVersion: "monoatlas.agent-context/v1",
      status: matches.length ? "ambiguous" : "not-found",
      query: { target: target ?? null, symbol },
      candidates: matches.map(({ name, qualifiedName, path, line, kind }) => ({ name, qualifiedName, path, line, kind })),
      ...(fileSelection ? { fileSelection } : {}),
      limitations: [...selectionLimitations],
    };
  }

  return resolvedContext(input, matches[0] ?? null);
}

function projectPortContext(graph: NonNullable<AgentContextQueryInput["portsAndAdapters"]>, path: string | null,
  declaration: AgentDeclaration | null) {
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
    .sort((left, right) => (roleOrder.get(left.responsibilities?.[0] ?? "") ?? 9) - (roleOrder.get(right.responsibilities?.[0] ?? "") ?? 9))
    .map(({ id, owner: symbolOwner, file, name, responsibilities, location }) =>
      ({ id, owner: symbolOwner, file, name, responsibilities, location }));
  return { relatedRelations, relatedBindings, relatedIds, relatedSymbols };
}

function projectRuleContext(inspection: AgentContextQueryInput["inspection"], path: string | null) {
  const targetSpecificity = (application: AgentRuleApplication) => Math.max(0, ...(application.target?.paths ?? [])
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
      reason: application.origins?.length && application.origins.every(registryOrigin)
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
  return { policy, scopedRuleIds, applicableRules, unresolvedRules, visibleRules };
}

function packageEntries(inspection: AgentContextQueryInput["inspection"]) {
  return inspection?.package?.contract?.entries
    ? Object.entries(inspection.package.contract.entries).map(([key, entry]) => ({ key,
      source: entry.source, kind: entry.kind, capabilities: entry.capabilities }))
    : [];
}

function renderPortContext(graph: AgentContextQueryInput["portsAndAdapters"],
  { relatedRelations, relatedBindings, relatedIds, relatedSymbols }: ReturnType<typeof projectPortContext>) {
  return {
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
    };
}

function contextLimitations(selectionLimitations: AgentContextQueryInput["selectionLimitations"] = [],
  sourceLimitations: AgentContextQueryInput["sourceLimitations"] = []) {
  const limitations = [...selectionLimitations, ...sourceLimitations].slice(0, 8).map((entry) => typeof entry === "string" ? entry :
    { path: entry.path ?? entry.file ?? null, reason: entry.message ?? entry.reason ?? entry.code ?? "unresolved-import" });
  if (!sourceLimitations.some((entry) => typeof entry !== "string" && entry.code === "static-import-evidence")) {
    limitations.unshift("Static import and relation evidence does not establish runtime calls or execution success.");
  }
  return limitations;
}

function contextOwner(inspection: AgentContextQueryInput["inspection"]) {
  return inspection ? {
    status: inspection.status,
    owner: inspection.owner ?? null,
    scope: inspection.scope ?? null,
    applicationId: inspection.applicationId ?? null,
    packageId: inspection.packageId ?? null,
    unitId: inspection.unitId ?? null,
    role: inspection.role ?? null,
  } : null;
}

function resolvedContext({ inspection, target, symbol = null, declarations = [], importers = [], relatedModules = [],
  tests = [], portsAndAdapters = null, testing = null, publicEntries = null, impact = null, sourceLimitations = [],
  fileSelection = null, selectionLimitations = [],
}: AgentContextQueryInput, declaration: AgentDeclaration | null) {
  const path = declaration?.path ?? inspection?.path ?? target ?? null;
  const owner = contextOwner(inspection);
  const node = inspection?.node ?? null;
  const graph = portsAndAdapters ?? inspection?.portsAndAdapters;
  const portContext = graph ? projectPortContext(graph, path, declaration) : {
    relatedRelations: [], relatedBindings: [], relatedIds: new Set<string>(), relatedSymbols: [],
  };
  const declaredEntries = publicEntries ?? packageEntries(inspection);
  const { policy, visibleRules, applicableRules, unresolvedRules } = projectRuleContext(inspection, path);
  const limitations = contextLimitations(selectionLimitations, sourceLimitations);

  return {
    apiVersion: "monoatlas.agent-context/v1",
    status: inspection?.status === "declared" || declaration ? "resolved" : inspection?.status ?? "unmanaged",
    query: { target: target ?? null, symbol: symbol ?? null },
    ...(fileSelection ? { fileSelection } : {}),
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
    portsAndAdapters: renderPortContext(graph, portContext),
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
