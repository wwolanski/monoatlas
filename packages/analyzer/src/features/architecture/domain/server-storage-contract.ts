export const serverStorageRuleIds = Object.freeze(["SERVER-003"]);

interface ServerStorageFact {
  declared: string;
  observed: string;
  path: string;
  line: number;
  unitId: string;
}

interface ServerStorageUnknownFact {
  applicationId: string;
  [key: string]: unknown;
}

interface ServerStorageFacts {
  facts?: readonly ServerStorageFact[];
  unknown?: readonly ServerStorageUnknownFact[];
}

/** Compare declared module storage only with concrete, bounded composition facts.
 * @param {{ application?: object, facts?: object }} [options]
 */
export function evaluateServerStorage({
  application,
  facts,
}: { application?: { id?: string }; facts?: ServerStorageFacts } = {}): { findings: { ruleId: "SERVER-003"; path: string; line: number; details: string; }[]; unknown: ServerStorageUnknownFact[]; } {
  const findings: { ruleId: "SERVER-003"; path: string; line: number; details: string }[] = [];
  const unknown: ServerStorageUnknownFact[] = [];
  for (const fact of facts?.facts ?? []) {
    if (fact.declared === fact.observed) continue;
    findings.push({ ruleId: "SERVER-003", path: fact.path, line: fact.line,
      details: `Module ${fact.unitId} declares ${fact.declared} storage, but its recognized composition selects ${fact.observed}.` });
  }
  for (const entry of facts?.unknown ?? []) {
    if (entry.applicationId !== application?.id) continue;
    unknown.push(entry);
  }
  return { findings, unknown };
}
