import type { PortAdapterBinding, PortAdapterContract, PortAdapterGraph, PortAdapterLocation } from "#src/features/architecture/domain/import-boundaries.types.js";
import type { LegacyPortBindingEntry, PortRealizationEvidence, PortRealizationFinding, PortRealizationInput, PortRealizationOwner, PortRealizationResult, PortRealizationRule, PortRealizationRuleAssessment, PortRealizationStatus, PortRealizationUnknown } from "#src/features/architecture/domain/port-realization.types.js";

const inside = (parent: string, candidate: string) => candidate === parent || candidate.startsWith(`${parent}/`);
const scopedPath = (owner: PortRealizationOwner, path: string | undefined) => typeof path === "string" && inside(owner.path, path);
const operational = (contract: PortAdapterContract) => contract.status === "operational";

function ownerUnknown(graph: PortAdapterGraph, owner: PortRealizationOwner) {
  return (graph.unknown ?? []).filter((item) => item.file && scopedPath(owner, item.file) ||
    item.location?.file && scopedPath(owner, item.location.file));
}

const portUseUnknownReasons = new Set([
  "unresolved-application-port-use",
  "unresolved-composition-call",
  "unresolved-composition-target-ports",
  "unsupported-optional-composition-call",
  "unsupported-or-dynamic-composition-binding",
]);

function ruleAssessment(ruleId: PortRealizationRule, status: PortRealizationStatus, paths: readonly string[], evidence: readonly PortRealizationEvidence[], reason?: string): PortRealizationRuleAssessment {
  return { ruleId, status, paths: [...new Set(paths)].sort(), evidence, ...(reason ? { reason } : {}) };
}

function declarationEvidence(contract: PortAdapterContract): PortRealizationEvidence {
  return { relation: contract.status === "operational" ? "operational-port-declaration" : "type-only-port-directory-declaration",
    port: contract.id, site: contract.location, status: contract.status, ...(contract.reason ? { reason: contract.reason } : {}) };
}

function scopeBoundaryPath(graph: PortAdapterGraph, owner: PortRealizationOwner): string {
  return (graph.boundaries ?? []).find((boundary) => boundary.owner === owner.id && boundary.nodeId === "feature.ports-dir")?.path ?? owner.path;
}

function bindingMatchesLegacyEntry(binding: PortAdapterBinding, entry: LegacyPortBindingEntry): boolean {
  return binding.location.file === entry.file && binding.entries?.includes(entry.export) === true;
}

type OwnerPortFacts = {
  owner: PortRealizationOwner;
  graph: PortAdapterGraph;
  contracts: PortAdapterContract[];
  activeContracts: PortAdapterContract[];
  legacyOperational: NonNullable<PortAdapterGraph["symbols"]>[number][];
  operationalIds: Set<string>;
  hasOperationalContract: boolean;
  relevantUnknown: ReturnType<typeof ownerUnknown>;
  boundaryPath: string;
};

function assessDeclaration(facts: OwnerPortFacts, findings: PortRealizationFinding[], unknown: PortRealizationUnknown[]): PortRealizationRuleAssessment {
  const { graph, contracts, activeContracts, legacyOperational, relevantUnknown, boundaryPath } = facts;
  if (graph.portContracts === undefined) {
    if (legacyOperational.length > 0) {
      const evidence = legacyOperational.map((symbol) => ({ relation: "legacy-operational-port-symbol", port: symbol.id,
        site: symbol.location, status: "operational" }));
      return ruleAssessment("API-027", "observed", legacyOperational.map((symbol) => symbol.file), evidence);
    }
    const reason = "Operational port declarations were not collected for this graph version.";
    unknown.push({ ruleId: "API-027", path: boundaryPath, reason, evidence: [] });
    return ruleAssessment("API-027", "unknown", [boundaryPath], [], reason);
  }
  if (activeContracts.length > 0 || legacyOperational.length > 0) {
    const evidence = activeContracts.map(declarationEvidence).concat(legacyOperational.map((symbol) => ({
      relation: "operational-port-symbol", port: symbol.id, site: symbol.location, status: "operational",
    })));
    return ruleAssessment("API-027", "observed", activeContracts.map(({ file }) => file).concat(legacyOperational.map(({ file }) => file)), evidence);
  }
  const typeDeclarations = contracts.map(declarationEvidence);
  const blocked = relevantUnknown.filter((item) => !item.file || item.file === boundaryPath || inside(boundaryPath, item.file));
  if (graph.status !== "observed" || blocked.length > 0) {
    const reason = blocked[0]?.reason ?? "Port declarations could not be completely observed.";
    unknown.push({ ruleId: "API-027", path: boundaryPath, reason,
      evidence: blocked.map((item) => ({ relation: "unresolved-port-declaration", ...(item.file ? { site: { file: item.file, line: item.line, column: item.column } } : {}), reason: item.reason })) });
    return ruleAssessment("API-027", "unknown", [boundaryPath], typeDeclarations, reason);
  }
  const path = contracts[0]?.file ?? boundaryPath;
  const site = contracts[0]?.location;
  const reason = contracts.length > 0
    ? "The declared types in the ports boundary do not expose an operational contract."
    : "No operational port contract was found in the owned ports boundary.";
  const evidence = contracts.length > 0 ? typeDeclarations : [{ relation: "complete-port-boundary-without-contract", status: "absent" }];
  findings.push({ ruleId: "API-027", path, ...(site?.line !== undefined ? { line: site.line } : {}),
    ...(site?.column !== undefined ? { column: site.column } : {}), details: reason, evidence });
  return ruleAssessment("API-027", "observed", [path], evidence);
}

function assessUse(facts: OwnerPortFacts, findings: PortRealizationFinding[], unknown: PortRealizationUnknown[]): PortRealizationRuleAssessment {
  const { owner, graph, activeContracts, legacyOperational, operationalIds, hasOperationalContract, relevantUnknown } = facts;
  if (!hasOperationalContract) return ruleAssessment("API-028", "not-applicable", [], [], "No operational port contract is available to consume.");
  if (graph.uses === undefined) {
    const reason = "Production port-use facts were not collected for this graph version.";
    const evidence = activeContracts.map(declarationEvidence);
    unknown.push({ ruleId: "API-028", path: activeContracts[0]?.file ?? legacyOperational[0]?.file, reason, evidence });
    return ruleAssessment("API-028", "unknown", activeContracts.map((contract) => contract.file).concat(legacyOperational.map(({ file }) => file)), evidence, reason);
  }
  const uses = graph.uses.filter((use) => use.owner === owner.id && operationalIds.has(use.port));
  const production = uses.filter((use) => use.context === "production" && (use.kind === "invocation" || use.kind === "forwarding") && use.status === "observed");
  const unresolvedUseFacts = relevantUnknown.filter((item) => portUseUnknownReasons.has(item.reason ?? ""));
  const inboundRelations = (graph.relations ?? []).filter((relation) => relation.kind === "binding" &&
    activeContracts.some((contract) => contract.direction === "in" && contract.id === relation.target) &&
    (graph.symbols ?? []).some((symbol) => symbol.id === relation.source && symbol.owner === owner.id &&
      symbol.responsibilities.includes("inbound-adapter")));
  const indeterminate = uses.filter((use) => use.status === "unknown" || use.context === "unknown");
  if (production.length > 0 || inboundRelations.length > 0) {
    const evidence: PortRealizationEvidence[] = production.map((use) => ({ relation: `production-port-${use.kind}`, port: use.port,
      ...(use.sourceSymbol ? { source: use.sourceSymbol } : {}), ...(use.candidateSymbol ? { candidate: use.candidateSymbol } : {}),
      site: use.site, status: use.status, ...(use.reason ? { reason: use.reason } : {}) }));
    evidence.push(...inboundRelations.map((relation) => ({ relation: "production-inbound-port-adapter-binding", port: relation.target,
      source: relation.source, site: relation.location, status: relation.recognition })));
    return ruleAssessment("API-028", "observed", production.map((use) => use.site.file).concat(inboundRelations.map(({ location }) => location.file)), evidence);
  }
  if (indeterminate.length > 0 || unresolvedUseFacts.length > 0) {
    const reason = indeterminate[0]?.reason ?? unresolvedUseFacts[0]?.reason ?? "Production port use could not be completely observed.";
    const evidence = indeterminate.map((use) => ({ relation: `unresolved-port-${use.kind}`, port: use.port,
      ...(use.sourceSymbol ? { source: use.sourceSymbol } : {}), site: use.site, status: use.status, reason: use.reason ?? reason }));
    const unknownPath = activeContracts[0]?.file ?? legacyOperational[0]?.file;
    unknown.push({ ruleId: "API-028", path: unknownPath, reason, evidence });
    return ruleAssessment("API-028", "unknown", activeContracts.map((contract) => contract.file).concat(legacyOperational.map(({ file }) => file)), evidence, reason);
  }
  const declaration = activeContracts[0] ?? legacyOperational[0];
  const evidence = activeContracts.map(declarationEvidence).concat(legacyOperational.map((symbol) => ({
    relation: "operational-port-symbol", port: symbol.id, site: symbol.location, status: "operational",
  })), uses.map((use) => ({ relation: `non-production-port-${use.kind}`, port: use.port,
    ...(use.candidateSymbol ? { candidate: use.candidateSymbol } : {}), site: use.site, status: use.status })));
  const reason = "No operational port contract has a production invocation or forwarded use.";
  if (declaration) findings.push({ ruleId: "API-028", path: declaration.file, line: declaration.location.line, column: declaration.location.column,
    details: reason, evidence });
  return ruleAssessment("API-028", "observed", activeContracts.map((item) => item.file).concat(legacyOperational.map(({ file }) => file)), evidence);
}

function assessBinding(facts: OwnerPortFacts, boundary063Entries: readonly LegacyPortBindingEntry[], findings: PortRealizationFinding[], unknown: PortRealizationUnknown[]): PortRealizationRuleAssessment {
  const { owner, graph, activeContracts, legacyOperational, operationalIds, hasOperationalContract } = facts;
  const relevantBindings = (graph.bindings ?? []).filter((binding) => binding.owner === owner.id &&
    binding.ports.some((port) => operationalIds.has(port)) && scopedPath(owner, binding.location.file));
  const compositionSymbols = new Set((graph.symbols ?? []).filter((symbol) => symbol.owner === owner.id &&
    symbol.responsibilities.includes("composition")).map(({ id }) => id));
  const relevantBindingUses = graph.uses?.filter((use) => use.owner === owner.id && use.context === "production" &&
    (use.kind === "invocation" || use.kind === "forwarding") && compositionSymbols.has(use.sourceSymbol ?? "") && operationalIds.has(use.port)) ?? [];
  const inboundPoints = (graph.adapterPoints ?? []).filter((point) => point.owner === owner.id && point.direction === "in" &&
    point.ports.some((port) => operationalIds.has(port)) && scopedPath(owner, point.file));
  if (!hasOperationalContract || relevantBindings.length === 0 && relevantBindingUses.length === 0 && inboundPoints.length === 0) {
    return ruleAssessment("BOUNDARY-077", "not-applicable", [], [], "No production required port binding was observed.");
  }
  if (graph.bindings === undefined) {
    const reason = "Required production port bindings were not collected for this graph version.";
    const useEvidence = relevantBindingUses.map((use) => ({ relation: `production-port-${use.kind}`, port: use.port,
      ...(use.sourceSymbol ? { source: use.sourceSymbol } : {}), site: use.site }));
    const pointEvidence = inboundPoints.flatMap((point) => point.ports.filter((port) => operationalIds.has(port)).map((port) => ({
      relation: "unresolved-inbound-port-adapter-binding", port, source: point.symbolId, site: point.location,
      status: point.status, ...(point.reason ? { reason: point.reason } : {}),
    })));
    const evidence = [...useEvidence, ...pointEvidence];
    const paths = [...new Set([...relevantBindingUses.map((use) => use.site.file), ...inboundPoints.map(({ file }) => file)])];
    for (const path of paths) {
      const siteEvidence = evidence.filter(({ site }) => site?.file === path);
      unknown.push({ ruleId: "BOUNDARY-077", path, reason, evidence: siteEvidence });
    }
    return ruleAssessment("BOUNDARY-077", "unknown", paths.length > 0 ? paths : [activeContracts[0]?.file ?? legacyOperational[0]?.file ?? owner.path], evidence, reason);
  }
  const evidence: PortRealizationEvidence[] = [];
  const paths: string[] = [];
  let uncertain = false;
  for (const binding of relevantBindings) {
    const site: PortAdapterLocation = binding.location;
    const bindingEvidence: PortRealizationEvidence = { relation: `required-port-binding-${binding.status}`,
      port: binding.ports[0], source: binding.composition, ...(binding.candidates[0] ? { candidate: binding.candidates[0].symbolId } : {}),
      site, status: binding.status, ...(binding.reason ? { reason: binding.reason } : {}) };
    evidence.push(bindingEvidence);
    paths.push(site.file);
    if (binding.status === "unknown") {
      uncertain = true;
      unknown.push({ ruleId: "BOUNDARY-077", path: site.file, reason: binding.reason ?? "Required port binding is unresolved.", evidence: [bindingEvidence] });
    } else if (binding.status === "missing" || binding.status === "mismatched") {
      if (boundary063Entries.some((entry) => bindingMatchesLegacyEntry(binding, entry))) continue;
      findings.push({ ruleId: "BOUNDARY-077", path: site.file, line: site.line, column: site.column,
        details: binding.status === "missing" ? "A required operational port has no compatible provider at this production binding."
          : "A production binding supplies an implementation for a different operational port.", evidence: [bindingEvidence] });
    }
  }
  for (const point of inboundPoints) {
    for (const port of point.ports.filter((item) => operationalIds.has(item))) {
      const relation = (graph.relations ?? []).find((item) => item.kind === "binding" && item.source === point.symbolId && item.target === port);
      const pointEvidence: PortRealizationEvidence = { relation: relation ? "inbound-port-adapter-binding" : `inbound-port-adapter-${point.status}`,
        port, source: point.symbolId, site: point.location, status: point.status, ...(point.reason ? { reason: point.reason } : {}) };
      evidence.push(pointEvidence);
      paths.push(point.file);
      if (point.status === "unknown") {
        uncertain = true;
        unknown.push({ ruleId: "BOUNDARY-077", path: point.file, reason: point.reason ?? "Inbound adapter relationship is unresolved.", evidence: [pointEvidence] });
      } else if (point.status === "invalid" || point.status === "declared" && !relation) {
        findings.push({ ruleId: "BOUNDARY-077", path: point.file, line: point.location.line, column: point.location.column,
          details: "The observed inbound adapter does not declare a compatible implementation relationship to its operational port.", evidence: [pointEvidence] });
      }
    }
  }
  const boundUseKeys = new Set(relevantBindings.map((binding) => JSON.stringify([binding.composition, binding.location.file,
    binding.location.line, binding.location.column, binding.ports[0]])));
  const unassociated = relevantBindingUses.filter((use) => !boundUseKeys.has(JSON.stringify([use.sourceSymbol, use.site.file,
    use.site.line, use.site.column, use.port])));
  if (unassociated.length > 0) {
    uncertain = true;
    for (const use of unassociated) unknown.push({ ruleId: "BOUNDARY-077", path: use.site.file,
      reason: "A production composition invocation has no corresponding required binding fact.", evidence: [{
        relation: `unmatched-production-port-${use.kind}`, port: use.port, source: use.sourceSymbol, site: use.site,
      }] });
  }
  return ruleAssessment("BOUNDARY-077", uncertain ? "unknown" : "observed", paths, evidence,
    uncertain ? "At least one required production port binding could not be resolved." : undefined);
}

/** Evaluate implementation evidence for one normalized architecture owner. */
export function evaluatePortRealization({ owner, graph, boundary063Entries = [] }: PortRealizationInput): PortRealizationResult {
  const findings: PortRealizationFinding[] = [];
  const unknown: PortRealizationUnknown[] = [];
  const contracts = graph.portContracts?.filter((contract) => contract.owner === owner.id && scopedPath(owner, contract.file)) ?? [];
  const activeContracts = contracts.filter(operational);
  const legacyOperational = (graph.symbols ?? []).filter((symbol) => symbol.owner === owner.id && scopedPath(owner, symbol.file) &&
    (symbol.responsibilities.includes("outbound-port") || symbol.responsibilities.includes("inbound-port")));
  const operationalIds = new Set([...activeContracts.map((contract) => contract.id), ...legacyOperational.map((symbol) => symbol.id)]);
  const facts: OwnerPortFacts = { owner, graph, contracts, activeContracts, legacyOperational, operationalIds,
    hasOperationalContract: operationalIds.size > 0, relevantUnknown: ownerUnknown(graph, owner), boundaryPath: scopeBoundaryPath(graph, owner) };
  const rules = [assessDeclaration(facts, findings, unknown), assessUse(facts, findings, unknown),
    assessBinding(facts, boundary063Entries, findings, unknown)];
  return { findings, unknown, rules };
}
