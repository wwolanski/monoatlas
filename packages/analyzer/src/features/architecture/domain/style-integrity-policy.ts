import type { StyleIntegrityContract, StyleIntegrityScope } from "#src/features/architecture/domain/style-integrity-policy.types.js";

/** Browser-independent evaluation of recognized UI style facts. */
interface StyleIntegrityLocation { line: number; column: number }
interface StyleIntegrityFacts {
  file: string;
  moduleExports: readonly (StyleIntegrityLocation & { name: string })[];
  moduleReads: readonly (StyleIntegrityLocation & { key: string | null; target: string | null; binding?: string })[];
  customProperties: readonly (StyleIntegrityLocation & { name: string; operation: 'read' | 'write'; fallback: boolean; supply: boolean })[];
  domContracts: readonly (StyleIntegrityLocation & { kind: 'attribute' | 'custom-property' | 'container'; name: string; operation: 'read' | 'write' })[];
  classGroups: readonly (StyleIntegrityLocation & { classes: readonly { target: string | null; key: string }[] })[];
  declarations: readonly (StyleIntegrityLocation & { className: string; property: string; value: string; important: boolean; layer: string | null; conditions: readonly string[] })[];
  unknown: readonly { kind: string; reason: string; line: number; column: number }[];
}
interface StyleIntegrityFinding extends StyleIntegrityLocation { ruleId: string; file: string; detail: string; contract?: { owner: string; kind: StyleIntegrityContract['kind']; name: string; origin?: StyleIntegrityContract['origin'] } }
const within = (file: string, paths: readonly string[]) => paths.some((path) => path === '.' || file === path || file.startsWith(`${path}/`));
const matches = (file: string, owner: string, scopes: readonly StyleIntegrityScope[]) => scopes.some((scope) => scope.owner === owner && within(file, scope.paths) && !within(file, scope.excludedPaths ?? []));
const geometry = /^(?:(?:min-|max-)?(?:width|height)|(?:padding|margin)-(?:top|right|bottom|left|block-start|block-end|inline-start|inline-end))$/;
const camel = (name: string, dashesOnly: boolean) => {
  if (dashesOnly) return name.replace(/-+(\w)/g, (_, first: string) => first.toUpperCase());
  const words = name.match(/[A-Z]?[a-z]+|[A-Z]+(?=[A-Z][a-z]|[^A-Za-z]|$)|[A-Z]+|[0-9]+/g) ?? [];
  return words.map((word, index) => {
    const lower = word.toLowerCase();
    return index === 0 ? lower : lower[0].toUpperCase() + lower.slice(1);
  }).join("");
};
function exportNames(name: string, convention: string): string[] {
  const converted = camel(name, convention.startsWith("dashes"));
  if (convention === 'camel-case-only' || convention === 'dashes-only') return [converted];
  if (convention === 'camel-case' || convention === 'dashes') return [...new Set([name, converted])];
  return [name];
}

/** Evaluate only independently established facts; incomplete evidence is reported separately by the caller. */
export function evaluateStyleIntegrity(input: {
  facts: readonly StyleIntegrityFacts[]; scope: StyleIntegrityScope; ruleId: string;
  convention?: string; externalSupplies?: readonly string[]; complete?: boolean;
  publicStyles?: readonly string[]; contracts?: readonly StyleIntegrityContract[]; uncertainModules?: readonly string[];
  moduleProfiles?: Readonly<Record<string, { convention?: string; unknown?: readonly string[] }>>;
}): StyleIntegrityFinding[] {
  const { facts, scope, ruleId } = input;
  const inScope = facts.filter((fact) => within(fact.file, scope.paths) && !within(fact.file, scope.excludedPaths ?? []));
  const byFile = new Map(facts.map((fact) => [fact.file, fact]));
  const findings: StyleIntegrityFinding[] = [];
  const add = (file: string, location: StyleIntegrityLocation, detail: string) => findings.push({ ruleId, file, line: location.line, column: location.column, detail });
  const conventionFor = (file: string): string | null => {
    const profile = input.moduleProfiles?.[file];
    if (input.moduleProfiles && (!profile || profile.unknown?.length)) return null;
    const convention = profile?.convention ?? input.convention ?? 'as-is';
    if (convention !== 'as-is' && byFile.get(file)?.moduleExports.some(({ name }) => !/^[A-Za-z0-9_-]+$/.test(name))) return null;
    return convention;
  };
  const exportsOf = (fact: StyleIntegrityFacts, convention: string) => new Set(fact.moduleExports.flatMap(({ name }) => exportNames(name, convention)));
  if (ruleId === 'STYLE-007') for (const fact of inScope) for (const read of fact.moduleReads) {
    const target = read.target && byFile.get(read.target);
    const convention = target && conventionFor(target.file);
    if (read.binding === 'composes' || !read.key || !target || !convention || target.unknown.some((item) => ["stylesheet-profile", "module-exports", "module-resolution"].includes(item.kind))) continue;
    if (!exportsOf(target, convention).has(read.key)) add(fact.file, read, `CSS Module "${read.target}" has no export "${read.key}". Correct the key or add the intended class to the owning module.`);
  }
  if (ruleId === 'STYLE-008' && input.complete) {
    const supply = new Set(input.externalSupplies ?? []);
    for (const fact of facts) for (const entry of fact.customProperties) if (entry.operation === 'write' && entry.supply) supply.add(entry.name);
    for (const fact of inScope) for (const entry of fact.customProperties) if (entry.operation === 'read' && !entry.fallback && !supply.has(entry.name)) {
      add(fact.file, entry, `No recognized source supplies "${entry.name}". Declare it in this owner or add a fallback.`);
    }
  }
  if (ruleId === 'STYLE-016' && input.complete) for (const fact of inScope) {
    if (!fact.file.endsWith('.module.css') || input.publicStyles?.includes(fact.file) || input.uncertainModules?.includes(fact.file) || fact.unknown.some((item) => ['module-exports', 'stylesheet-profile', 'module-resolution'].includes(item.kind))) continue;
    const convention = conventionFor(fact.file);
    if (!convention) continue;
    const reads = facts.flatMap((source) => source.moduleReads.filter((read) => read.target === fact.file));
    if (reads.some((read) => read.key === null)) continue;
    const used = new Set(reads.flatMap((read) => read.binding === 'composes' && read.key ? exportNames(read.key, convention) : [read.key]));
    for (const entry of fact.moduleExports) for (const name of exportNames(entry.name, convention)) if (!used.has(name)) {
      add(fact.file, entry, `CSS Module export "${name}" has no recognized importer. Review its use before removing it or add the intended consumer.`);
    }
  }
  if (ruleId === 'STYLE-017') for (const fact of inScope) for (const group of fact.classGroups) {
    for (let i = 0; i < group.classes.length; i++) for (let j = i + 1; j < group.classes.length; j++) {
      const left = group.classes[i]; const right = group.classes[j];
      if (!left.target || !right.target || left.target === right.target) continue;
      const lf = byFile.get(left.target); const rf = byFile.get(right.target);
      const leftConvention = conventionFor(left.target); const rightConvention = conventionFor(right.target);
      if (!lf || !rf || !leftConvention || !rightConvention) continue;
      const leftNames = lf.moduleExports.filter((entry) => exportNames(entry.name, leftConvention).includes(left.key)).map((entry) => entry.name);
      const rightNames = rf.moduleExports.filter((entry) => exportNames(entry.name, rightConvention).includes(right.key)).map((entry) => entry.name);
      for (const a of lf.declarations.filter((entry) => leftNames.includes(entry.className) && geometry.test(entry.property))) for (const b of rf.declarations.filter((entry) => rightNames.includes(entry.className))) {
        if (a.property === b.property && a.value !== b.value && a.important === b.important && a.layer === b.layer && JSON.stringify(a.conditions) === JSON.stringify(b.conditions)) {
          add(fact.file, group, `Classes from "${left.target}" and "${right.target}" set different ${a.property} values. The result may depend on stylesheet order; review it in a browser.`);
        }
      }
    }
  }
  const domRules: Record<string, [StyleIntegrityContract['kind'], 'read' | 'write']> = {
    'STYLE-010': ['attribute', 'read'], 'STYLE-011': ['custom-property', 'read'], 'STYLE-012': ['container', 'read'],
    'STYLE-013': ['attribute', 'write'], 'STYLE-014': ['custom-property', 'write'], 'STYLE-015': ['container', 'write'],
  };
  const selection = domRules[ruleId];
  if (selection) for (const fact of inScope) for (const entry of fact.domContracts) {
    if (entry.kind !== selection[0] || entry.operation !== selection[1]) continue;
    const candidates = (input.contracts ?? []).filter((contract) => contract.kind === entry.kind && contract.name === entry.name &&
      (contract.owner === scope.owner && within(fact.file, contract.paths) && !within(fact.file, contract.excludedPaths ?? []) || matches(fact.file, scope.owner, contract.affects)));
    const local = candidates.filter((contract) => contract.owner === scope.owner && within(fact.file, contract.paths) && !within(fact.file, contract.excludedPaths ?? []));
    const chosen = local.length ? local : candidates;
    if (chosen.length !== 1) continue;
    const contract = chosen[0];
    if (local.length || matches(fact.file, scope.owner, entry.operation === 'read' ? contract.consumers : contract.writers)) continue;
    findings.push({ ruleId, file: fact.file, line: entry.line, column: entry.column,
      detail: `The ${entry.operation} of ${entry.kind} "${entry.name}" is not permitted by ${contract.owner}. Move the operation to its owner or agree on a public contract.`,
      contract: { owner: contract.owner, kind: contract.kind, name: contract.name, ...(contract.origin ? { origin: contract.origin } : {}) } });
  }
  return findings;
}
