/** Observed source location and symbol for one end of an implementation link. */
interface EvidenceSite {
  readonly path: string;
  readonly symbol: string;
  readonly line?: number;
  readonly column?: number;
}

interface DefinitionEvidence {
  readonly site: EvidenceSite;
  readonly consumers: readonly EvidenceSite[];
}

interface ExtensionEvidence {
  readonly complete: boolean;
  readonly definitions: readonly DefinitionEvidence[];
  readonly unresolvedDefinitions: readonly string[];
  readonly unresolvedUses: readonly string[];
}

type DefinitionAssessment =
  | { readonly outcome: "satisfied"; readonly definitions: readonly DefinitionEvidence[] }
  | { readonly outcome: "missing" }
  | { readonly outcome: "unknown"; readonly reasons: readonly string[] };

type UseAssessment =
  | { readonly outcome: "satisfied"; readonly definition: EvidenceSite; readonly consumer: EvidenceSite }
  | { readonly outcome: "missing"; readonly definitions: readonly EvidenceSite[] }
  | { readonly outcome: "unknown"; readonly reasons: readonly string[] }
  | { readonly outcome: "not-applicable" };

/** Evaluate existence independently from every recognized invalid use. */
export function evaluateExtensionEvidence(evidence: ExtensionEvidence): {
  readonly definition: DefinitionAssessment;
  readonly use: UseAssessment;
} {
  const { definitions, complete, unresolvedDefinitions, unresolvedUses } = evidence;
  const limits = complete ? [] : ["The production source inventory is incomplete."];
  if (definitions.length === 0) {
    const reasons = [...limits, ...unresolvedDefinitions];
    const definition = reasons.length ? { outcome: "unknown" as const, reasons } : { outcome: "missing" as const };
    return { definition, use: { outcome: "not-applicable" } };
  }

  const definition = { outcome: "satisfied" as const, definitions };
  for (const { site, consumers } of definitions) {
    if (consumers.length) return { definition, use: { outcome: "satisfied", definition: site, consumer: consumers[0] } };
  }
  const reasons = [...limits, ...unresolvedDefinitions, ...unresolvedUses];
  return { definition, use: reasons.length ? { outcome: "unknown", reasons }
    : { outcome: "missing", definitions: definitions.map(({ site }) => site) } };
}
