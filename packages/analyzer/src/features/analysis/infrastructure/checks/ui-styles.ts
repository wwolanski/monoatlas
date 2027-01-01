import fs from "node:fs";
import path from "node:path";

import type { UiStyleEvidence, UiStyleObservation } from "#src/features/analysis/domain/ui-style-report.types.js";
import type { UiStyleApplication } from "#src/features/analysis/infrastructure/checks/ui-styles.types.js";
import { evaluateStyleIntegrity } from "#src/features/architecture/index.js";
import type { StyleIntegrityContract, StyleIntegrityScope } from "#src/features/architecture/index.js";
import { isIgnoredPath } from "#src/features/configuration/index.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { parseStyleIntegrityFacts } from "#src/features/repository/styles.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { architectureMessages } from "#src/features/rules/index.js";

interface UiStylesInput {
  root: string; files: readonly string[]; applications: readonly UiStyleApplication[];
  contracts: readonly StyleIntegrityContract[]; ignores?: readonly string[]; publicStyles?: readonly string[];
  unknown?: readonly string[]; auditScopes?: readonly StyleIntegrityScope[]; ownerScopes?: readonly StyleIntegrityScope[];
  ownerRelationships?: readonly { from: string; to: string }[];
  moduleProfiles?: Readonly<Record<string, { convention?: string; unknown?: readonly string[] }>>;
  resolveTarget: (file: string, specifier: string) => string | null;
}
const within = (file: string, paths: readonly string[]) => paths.some((parent) => parent === "." || file === parent || file.startsWith(`${parent}/`));
const definitions = new Map(Object.values(architectureMessages).map((definition) => [definition.code, definition]));

function evaluateUiStyleApplication(input: UiStylesInput, application: UiStyleApplication,
  facts: ReturnType<typeof parseStyleIntegrityFacts>[], publicStyles: Set<string>): {
  diagnostics: ReturnType<typeof createDiagnostic>[];
  evidence: UiStyleEvidence[];
} {
  const diagnostics: ReturnType<typeof createDiagnostic>[] = [];
  const evidence: UiStyleEvidence[] = [];
  const { ruleId, scope, rules } = application;
  const control = getRuleControl(rules, ruleId);
  const relevant = facts.filter((fact) => within(fact.file, scope.paths) && !within(fact.file, scope.excludedPaths ?? []));
  const sourceScopes = application.styleSourceScopes ?? [];
  const inSourceScope = (file: string, source: StyleIntegrityScope) => within(file, source.paths) && !within(file, source.excludedPaths ?? []);
  const supplyFacts = new Set(facts.filter((fact) => relevant.includes(fact) || within(fact.file, application.styleSources ?? []) || sourceScopes.some((source) => inSourceScope(fact.file, source))));
  const excludedSupplies = new Set<string>();
  let supplyExpanded = true;
  while (supplyExpanded) {
    supplyExpanded = false;
    for (const fact of supplyFacts) for (const edge of fact.imports) {
      const target = edge.target && facts.find((item) => item.file === edge.target);
      if (target && !supplyFacts.has(target)) {
        const excluded = sourceScopes.some((source) => within(target.file, source.excludedPaths ?? [])) &&
          !sourceScopes.some((source) => inSourceScope(target.file, source)) && !relevant.includes(target);
        if (excluded) excludedSupplies.add(target.file);
        else { supplyFacts.add(target); supplyExpanded = true; }
      }
    }
  }
  const paths = relevant.map((fact) => fact.file).filter((file) => isRuleEnabled(rules, ruleId, file, { root: input.root })).sort();
  const exportProfileUnknown = ["STYLE-007", "STYLE-016", "STYLE-017"].includes(ruleId) ? application.exportProfileUnknown ?? [] : [];
  const unknown = [...input.unknown ?? [], ...application.unknown ?? [], ...exportProfileUnknown,
    ...(ruleId === "STYLE-008" ? [...excludedSupplies].map((file) => `${file}: Imported stylesheet falls outside the declared supplier scope.`) : [])];
  const kinds: Record<string, readonly string[]> = {
    "STYLE-007": ["module-resolution", "module-read", "module-exports", "stylesheet-profile"],
    "STYLE-008": ["custom-property", "module-resolution", "stylesheet-import", "stylesheet-profile"],
    "STYLE-010": ["attribute"], "STYLE-011": ["custom-property"], "STYLE-012": ["container"],
    "STYLE-013": ["attribute"], "STYLE-014": ["custom-property"], "STYLE-015": ["container"],
    "STYLE-016": ["module-resolution", "module-read", "module-exports", "stylesheet-import", "stylesheet-profile"],
    "STYLE-017": ["module-resolution", "module-read", "module-exports", "class-group", "stylesheet-profile"],
  };
  const moduleTargets = new Set(relevant.filter((fact) => fact.file.endsWith(".module.css")).map((fact) => fact.file));
  const evidenceFacts = ruleId === "STYLE-016" ? facts.filter((fact) => relevant.includes(fact) || fact.moduleReads.some((read) => !!read.target && moduleTargets.has(read.target)) || fact.imports.some((edge) => !!edge.target && moduleTargets.has(edge.target))) : ruleId === "STYLE-007" || ruleId === "STYLE-017" ? facts.filter((fact) => relevant.includes(fact) || relevant.some((source) => source.moduleReads.some((read) => read.target === fact.file))) : ruleId === "STYLE-008" ? [...supplyFacts] : relevant;
  const affectsEvidence = (fact: typeof facts[number], item: typeof fact.unknown[number]) => {
    if (!(kinds[ruleId] ?? []).includes(item.kind)) return false;
    if (ruleId !== "STYLE-016" || item.kind !== "module-read") return true;
    const dynamic = fact.moduleReads.filter((read) => read.key === null && read.line === item.line && read.column === item.column);
    return !dynamic.length || dynamic.some((read) => !read.target || moduleTargets.has(read.target));
  };
  for (const fact of evidenceFacts) for (const item of fact.unknown.filter((item) => affectsEvidence(fact, item))) unknown.push(`${fact.file}:${item.line}:${item.column}: ${item.reason}`);
  collectApplicationStyleUnknowns(input, application, facts, relevant, sourceScopes, inSourceScope, ruleId, unknown);
  if (!paths.length) unknown.push("No eligible production files were observed for this application.");
  const scopedFacts = ruleId === "STYLE-008" ? [...supplyFacts] : facts;
  const complete = unknown.length === 0;
  const uncertainModules = findUncertainStyleModules(ruleId, evidenceFacts, moduleTargets, kinds, affectsEvidence);
  const completeForFindings = ruleId === "STYLE-016"
    ? !input.unknown?.length && !application.unknown?.length && !exportProfileUnknown.length && !evidenceFacts.some((fact) => relevant.includes(fact) && fact.unknown.some((item) => ["stylesheet-import", "module-resolution"].includes(item.kind)))
    : complete;
  if (control.enabled && exportProfileUnknown.length === 0) {
    const findings = evaluateStyleIntegrity({ facts: scopedFacts, scope, ruleId, convention: application.convention,
      externalSupplies: application.externalSupplies, complete: completeForFindings, uncertainModules: [...uncertainModules], publicStyles: [...publicStyles], contracts: input.contracts, moduleProfiles: input.moduleProfiles });
    for (const finding of findings) if (isRuleEnabled(rules, ruleId, finding.file, { root: input.root })) diagnostics.push(createDiagnostic({
      ruleId, capability: definitions.get(ruleId)?.capability ?? `repository.${ruleId}`,
      provider: { id: "monoatlas", rule: "style-policy", version: "1" },
      severity: control.severity ?? (ruleId === "STYLE-016" || ruleId === "STYLE-017" ? "warning" : "error"),
      certainty: "deterministic", location: { file: finding.file, line: finding.line, column: finding.column },
      message: finding.detail, evidence: { ruleApplicationId: application.id, owner: scope.owner, ...(finding.contract ? { contract: finding.contract } : {}) }, fix: { available: false, automatic: false },
    }));
  }
  evidence.push({ applicationId: application.id, ruleId, owner: scope.owner, paths,
    coverage: complete && control.enabled ? "observed" : "unknown", unknown: [...new Set(unknown)] });
  return { diagnostics, evidence };
}

function collectApplicationStyleUnknowns(input: UiStylesInput, application: UiStyleApplication,
  facts: ReturnType<typeof parseStyleIntegrityFacts>[], relevant: ReturnType<typeof parseStyleIntegrityFacts>[],
  sourceScopes: readonly StyleIntegrityScope[], inSourceScope: (file: string, source: StyleIntegrityScope) => boolean,
  ruleId: string, unknown: string[]): void {
  const operationByRule: Record<string, [string, string]> = {
    "STYLE-010": ["attribute", "read"], "STYLE-011": ["custom-property", "read"], "STYLE-012": ["container", "read"],
    "STYLE-013": ["attribute", "write"], "STYLE-014": ["custom-property", "write"], "STYLE-015": ["container", "write"],
  };
  const operation = operationByRule[ruleId];
  if (operation) for (const fact of relevant) for (const entry of fact.domContracts) {
    if (entry.kind !== operation[0] || entry.operation !== operation[1]) continue;
    const candidates = input.contracts.filter((contract) => contract.kind === entry.kind && contract.name === entry.name &&
      (contract.owner === application.scope.owner && within(fact.file, contract.paths) && !within(fact.file, contract.excludedPaths ?? []) || contract.affects.some((affected) => affected.owner === application.scope.owner && within(fact.file, affected.paths) && !within(fact.file, affected.excludedPaths ?? []))));
    const local = candidates.filter((contract) => contract.owner === application.scope.owner && within(fact.file, contract.paths) && !within(fact.file, contract.excludedPaths ?? []));
    if ((local.length ? local : candidates).length > 1) unknown.push(`${fact.file}:${entry.line}:${entry.column}: Ambiguous ${entry.kind} contract for ${entry.name}.`);
  }
  if (ruleId === "STYLE-007" || ruleId === "STYLE-017") for (const fact of relevant) for (const read of fact.moduleReads) {
    if (read.target && !facts.some((target) => target.file === read.target)) unknown.push(`${fact.file}:${read.line}:${read.column}: Resolved stylesheet ${read.target} is outside the observed inventory.`);
  }
  if (ruleId === "STYLE-008") for (const source of application.styleSources ?? []) {
    if (!facts.some((fact) => within(fact.file, [source]))) unknown.push(`${source}: Declared stylesheet source is outside the observed inventory.`);
  }
  if (ruleId === "STYLE-008") for (const source of sourceScopes) {
    if (!facts.some((fact) => inSourceScope(fact.file, source))) unknown.push(`${source.owner}: Declared stylesheet source is outside the observed inventory.`);
  }
  if (["STYLE-007", "STYLE-016", "STYLE-017"].includes(ruleId)) {
    const targets = ruleId === "STYLE-016" ? relevant.filter((fact) => fact.file.endsWith(".module.css")).map((fact) => fact.file)
      : relevant.flatMap((fact) => fact.moduleReads.map((read) => read.target).filter((target): target is string => !!target));
    for (const target of new Set(targets)) {
      const profile = input.moduleProfiles?.[target];
      if (input.moduleProfiles && !profile) unknown.push(`${target}: No resolved CSS Module export profile for this owner.`);
      else {
        unknown.push(...(profile?.unknown ?? []).map((reason) => `${target}: ${reason}`));
        const convention = profile?.convention ?? application.convention ?? "as-is";
        if (convention !== "as-is" && facts.find((fact) => fact.file === target)?.moduleExports.some(({ name }) => !/^[A-Za-z0-9_-]+$/.test(name))) {
          unknown.push(`${target}: CSS Module export convention is not recognized for non-ASCII names.`);
        }
      }
    }
  }
 }

function findUncertainStyleModules(ruleId: string, evidenceFacts: ReturnType<typeof parseStyleIntegrityFacts>[],
  moduleTargets: Set<string>, kinds: Record<string, readonly string[]>,
  affectsEvidence: (fact: ReturnType<typeof parseStyleIntegrityFacts>, item: ReturnType<typeof parseStyleIntegrityFacts>["unknown"][number]) => boolean): Set<string> {
  const uncertainModules = new Set<string>();
  if (ruleId === "STYLE-016") for (const fact of evidenceFacts) {
    const affected = new Set([...fact.moduleReads.map((read) => read.target), ...fact.imports.map((edge) => edge.target)].filter((target): target is string => !!target && moduleTargets.has(target)));
    if (moduleTargets.has(fact.file) && fact.unknown.some((item) => (kinds[ruleId] ?? []).includes(item.kind))) uncertainModules.add(fact.file);
    for (const item of fact.unknown.filter((entry) => affectsEvidence(fact, entry))) {
      const dynamic = fact.moduleReads.filter((read) => read.key === null && read.line === item.line && read.column === item.column);
      if (dynamic.length) markDynamicModules(dynamic, moduleTargets, uncertainModules);
      else for (const target of affected) uncertainModules.add(target);
    }
  }
  return uncertainModules;
}

function markDynamicModules(reads: ReturnType<typeof parseStyleIntegrityFacts>["moduleReads"],
  moduleTargets: Set<string>, uncertainModules: Set<string>): void {
  for (const read of reads) {
    if (read.target && moduleTargets.has(read.target)) uncertainModules.add(read.target);
  }
}

/** Collect static facts once for the supplied production inventory, then evaluate each selected owner. */
export function checkUiStyles(input: UiStylesInput): { diagnostics: ReturnType<typeof createDiagnostic>[]; evidence: UiStyleEvidence[]; styles: UiStyleObservation[] } {
  const files = input.files.filter((file) => /\.(?:css|scss|sass|less|styl|html|[cm]?[jt]sx?)$/.test(file) && !isIgnoredPath(file, input.ignores ?? []));
  const facts = files.map((file) => parseStyleIntegrityFacts(fs.readFileSync(path.resolve(input.root, file), "utf8"), file,
    (specifier) => input.resolveTarget(file, specifier)));
  const publicStyles = new Set(input.publicStyles ?? []);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const fact of facts) if (publicStyles.has(fact.file)) for (const edge of fact.imports) {
      if (edge.target && !publicStyles.has(edge.target)) { publicStyles.add(edge.target); expanded = true; }
    }
  }
  const applicationResults = input.applications.map((application) => evaluateUiStyleApplication(input, application, facts, publicStyles));
  const diagnostics = applicationResults.flatMap((result) => result.diagnostics);
  const evidence = applicationResults.flatMap((result) => result.evidence);
  const styles: UiStyleObservation[] = [];
  const auditScopes = input.auditScopes ?? [];
  const ownerFor = (file: string) => {
    const matching = (input.ownerScopes ?? auditScopes).filter((scope) => within(file, scope.paths) && !within(file, scope.excludedPaths ?? []));
    return matching.length === 1 ? matching[0].owner : null;
  };
  const graphUnknown = [...input.unknown ?? [], ...facts.flatMap((fact) => fact.unknown
    .filter((item) => ["stylesheet-import", "module-resolution", "stylesheet-profile"].includes(item.kind))
    .map((item) => `${fact.file}:${item.line}:${item.column}: ${item.reason}`))];
  for (const fact of facts.filter((item) => item.file.endsWith(".css") && auditScopes.some((scope) => within(item.file, scope.paths) && !within(item.file, scope.excludedPaths ?? [])) && ownerFor(item.file))) {
    const edges = facts.flatMap((source) => source.imports.filter((edge) => edge.target === fact.file).map(() => source.file));
    const importers = [...new Set(edges)].sort();
    const publicStyle = publicStyles.has(fact.file);
    const reasons = [...graphUnknown, ...(publicStyle ? ["Public styles can have consumers outside the observed inventory."] : [])];
    styles.push({ kind: "stylesheet-importers", path: fact.file, owner: ownerFor(fact.file) ?? undefined, importers, importEdges: edges.length, publicStyle,
      coverage: reasons.length ? "unknown" : "observed", unknown: [...new Set(reasons)] });
    for (const duplicate of fact.duplicateDeclarations) styles.push({ kind: "repeated-declaration", path: fact.file, owner: ownerFor(fact.file) ?? undefined,
      selector: duplicate.selector, property: duplicate.property, value: duplicate.value, line: duplicate.line, column: duplicate.column, firstLine: duplicate.firstLine, firstColumn: duplicate.firstColumn,
      coverage: "observed", unknown: [] });
  }
  const occurrences = facts.flatMap((fact) => {
    const owner = ownerFor(fact.file);
    return owner ? fact.domContracts.map((entry) => ({ ...entry, file: fact.file, owner })) : [];
  });
  const names = new Set(occurrences.map((entry) => `${entry.kind}:${entry.name}`));
  for (const identity of names) {
    const matching = occurrences.filter((entry) => `${entry.kind}:${entry.name}` === identity);
    const producers = matching.filter((entry) => entry.operation === "write");
    const readers = matching.filter((entry) => entry.operation === "read");
    const related = (left: string, right: string) => left !== right && (!input.ownerRelationships || input.ownerRelationships.some((edge) => edge.from === left && edge.to === right || edge.from === right && edge.to === left));
    const paired = matching.filter((entry) => entry.operation === "write" ? readers.some((other) => related(entry.owner, other.owner)) : producers.some((other) => related(entry.owner, other.owner)));
    if (!paired.some((entry) => auditScopes.some((scope) => scope.owner === entry.owner && within(entry.file, scope.paths) && !within(entry.file, scope.excludedPaths ?? []))) || input.contracts.some((contract) => `${contract.kind}:${contract.name}` === identity)) continue;
    styles.push({ kind: "contract-candidate", name: paired[0].name, contractKind: paired[0].kind,
      occurrences: paired.map(({ file, line, column, operation, owner }) => ({ file, line, column, operation, owner })),
      coverage: "unknown", unknown: [...new Set([...graphUnknown, input.ownerRelationships ? "Matching names do not prove a shared DOM contract." : "The dependency relationship between these owners has not been established."])] });
  }
  return { diagnostics, evidence, styles };
}
