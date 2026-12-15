interface ScenarioFile { path: string; owner?: string | null; level?: string | null; assignedSuites?: readonly string[] }
interface Participant { owner?: string | null; kind: string; evidence?: unknown }
interface ScenarioSystem { suites: readonly {id: string; owner: string; participants?: readonly Participant[]}[] }
interface ParticipantObservation extends Participant { file: string }
interface ParticipantLimitation {
  path?: string; capability?: string; unknown?: boolean; reason?: string; line?: number; column?: number;
}
interface ParticipantFacts {
  files?: readonly ScenarioFile[];
  observations?: readonly ParticipantObservation[];
  limitations?: readonly ParticipantLimitation[];
}

const isScenarioFile = (file: ScenarioFile) => file.level === "integration" || file.level === "e2e";

function participantsFor(system: ScenarioSystem, file: ScenarioFile) {
  const { assignedSuites } = file;
  const suite = assignedSuites
    ? assignedSuites.length === 1 ? system.suites.find(({ id }) => id === assignedSuites[0]) : undefined
    : system.suites.find((entry) => entry.owner === file.owner);
  return suite?.participants ?? [];
}

function summarizeLimitations(unresolved: ParticipantLimitation[]) {
  const sitesByReason = new Map<string, Set<string>>();
  for (const { reason = "Participant evidence is incomplete.", line, column } of unresolved) {
    const sites = sitesByReason.get(reason) ?? new Set<string>();
    if (line && column) sites.add(`${line}:${column}`);
    sitesByReason.set(reason, sites);
  }
  const reason = [...sitesByReason].map(([message, sites]) =>
    sites.size ? `${message} (${[...sites].join(", ")})` : message).join(" ");
  const first = unresolved.find(({ line, column }) => line && column);
  return first ? { reason, line: first.line, column: first.column } : { reason };
}

/** Compare only recognized harness facts; declarations alone never establish an observed participant. */
export function evaluateTestingParticipants(system: ScenarioSystem, { files = [], observations = [], limitations = [] }: ParticipantFacts = {}): {
  checks: { file: string; owner?: string | null; status: string }[];
  findings: { ruleId: string; status: string; file: string; line?: number; column?: number; expected: Participant[]; observed: Participant[] | null; reason: string }[];
  capabilities: { participantTopology: string };
} {
  const findings = [];
  const checks = [];
  const relevant = files.filter(isScenarioFile);
  for (const file of relevant) {
    const expected = participantsFor(system, file).filter((participant) => participant && typeof participant.owner === "string");
    const observedByParticipant = new Map<string, ParticipantObservation>();
    for (const fact of observations) {
      if (fact.file === file.path) observedByParticipant.set(JSON.stringify([fact.owner, fact.kind]), fact);
    }
    const observed = [...observedByParticipant.values()];
    const unresolved = limitations.filter((item) => item.path === file.path && item.capability === "participant-topology" && item.unknown === true);
    const check = { file: file.path, owner: file.owner, status: "unknown" };
    checks.push(check);
    if (!observed.length) {
      if (unresolved.length && expected.length) findings.push({ ruleId: "TEST-025", status: "unknown", file: file.path,
        observed: null, expected, ...summarizeLimitations(unresolved) });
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
      ...summarizeLimitations(unresolved) });
  }
  return { findings, checks, capabilities: { participantTopology: limitations.length ? "partial" : "observed" } };
}
