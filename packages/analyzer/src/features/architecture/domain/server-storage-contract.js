export const serverStorageRuleIds = Object.freeze(["SERVER-003"]);

/** Compare declared module storage only with concrete, bounded composition facts.
 * @param {{ application?: object, facts?: object }} [options]
 */
export function evaluateServerStorage({ application, facts } = {}) {
  const findings = [];
  const unknown = [];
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
