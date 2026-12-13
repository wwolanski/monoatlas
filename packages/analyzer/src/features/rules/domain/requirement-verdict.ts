export type Verdict = "passed" | "violated" | "inconclusive" | null;

export interface Contribution {
  group: string;
  recognized: ReadonlySet<string>;
  violation: boolean;
  reason: string | null;
}

interface Requirement {
  applicability: "applicable" | "unknown" | "out-of-scope";
  selection: string | null;
  unresolved: boolean;
  subjects: readonly string[];
  empty?: "proven-vacuous" | "inapplicable";
  contributions: readonly Contribution[];
}

/** Alternatives are interchangeable only within one explicitly declared group and subject. */
export function assessRequirement(input: Requirement): { verdict: Verdict; gaps: string[]; reason: string } {
  if (input.selection || input.applicability === "out-of-scope" || input.empty === "inapplicable") {
    return { verdict: null, gaps: [], reason: input.selection ?? "OUT_OF_SCOPE" };
  }
  const gaps = new Set<string>();
  if (input.applicability === "unknown") gaps.add("UNKNOWN_APPLICABILITY");
  if (input.unresolved) gaps.add("UNRESOLVED_INPUT");
  if (!input.subjects.length && input.empty !== "proven-vacuous") gaps.add("UNPROVEN_EMPTY_SCOPE");
  const groups = new Map<string, Contribution[]>();
  for (const contribution of input.contributions) {
    const group = groups.get(contribution.group) ?? [];
    group.push(contribution);
    groups.set(contribution.group, group);
  }
  if (!groups.size) gaps.add("MISSING_PRODUCER");
  for (const group of groups.values()) {
    const complete = input.subjects.length
      ? input.subjects.every((key) => group.some(({ recognized }) => recognized.has(key)))
      : group.some(({ reason }) => reason === null);
    if (!complete) {
      for (const { reason } of group) gaps.add(reason ?? "PARTIAL_COVERAGE");
    }
  }
  if (input.applicability === "applicable" && input.contributions.some((entry) => entry.violation)) {
    return { verdict: "violated", gaps: [...gaps], reason: "CURRENT_VIOLATION" };
  }
  if (gaps.size) return { verdict: "inconclusive", gaps: [...gaps], reason: [...gaps][0] ?? "PARTIAL_COVERAGE" };
  return { verdict: "passed", gaps: [], reason: "COMPLETE_COVERAGE" };
}
