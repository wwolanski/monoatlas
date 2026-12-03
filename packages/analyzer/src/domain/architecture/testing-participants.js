const isScenarioFile = (file) => file.level === "integration" || file.level === "e2e";

function participantsFor(system, file) {
  const suite = file.assignedSuites
    ? file.assignedSuites.length === 1 && system.suites.find(({ id }) => id === file.assignedSuites[0])
    : system.suites.find((entry) => entry.owner === file.owner);
  return suite?.participants ?? [];
}

/** Compare only recognized harness facts; declarations alone never establish an observed participant. */
export function evaluateTestingParticipants(system, { files = [], observations = [], limitations = [] } = {}) {
  const findings = [];
  const checks = [];
  const relevant = files.filter(isScenarioFile);
  for (const file of relevant) {
    const expected = participantsFor(system, file).filter((participant) => participant && typeof participant.owner === "string");
    const observedByParticipant = new Map();
    for (const fact of observations) {
      if (fact.file === file.path) observedByParticipant.set(JSON.stringify([fact.owner, fact.kind]), fact);
    }
    const observed = [...observedByParticipant.values()];
    const unresolved = limitations.filter((item) => item.path === file.path && item.capability === "participant-topology" && item.unknown === true);
    const check = { file: file.path, owner: file.owner, status: "unknown" };
    checks.push(check);
    if (!observed.length) {
      if (unresolved.length && expected.length) findings.push({ ruleId: "TEST-025", status: "unknown", file: file.path,
        observed: null, expected, reason: unresolved.map(({ reason }) => reason).join(" ") });
      if (!unresolved.length && !expected.length) check.status = "not-applicable";
      continue;
    }
    const mismatches = observed.filter((fact) => {
      const matches = expected.filter((participant) => participant.owner === fact.owner);
      return matches.length !== 1 || matches[0].kind !== fact.kind;
    });
    if (mismatches.length) {
      if (!unresolved.length) check.status = "completed";
      findings.push({ ruleId: "TEST-025", status: "violation", file: file.path,
        observed: mismatches.map(({ owner, kind, evidence }) => ({ owner, kind, evidence })),
        expected, reason: "Recognized test harness facts conflict with the suite's declared participants." });
      continue;
    }
    if (observed.length === expected.length) {
      if (!unresolved.length) check.status = "completed";
      findings.push({ ruleId: "TEST-025", status: "passed", file: file.path,
        observed: observed.map(({ owner, kind, evidence }) => ({ owner, kind, evidence })), expected,
        reason: "Recognized harness participant facts agree with the declared suite participants." });
    }
    else if (unresolved.length) findings.push({ ruleId: "TEST-025", status: "unknown", file: file.path,
      observed: observed.map(({ owner, kind }) => ({ owner, kind })), expected,
      reason: unresolved.map(({ reason }) => reason).join(" ") });
  }
  return { findings, checks, capabilities: { participantTopology: limitations.length ? "partial" : "observed" } };
}
