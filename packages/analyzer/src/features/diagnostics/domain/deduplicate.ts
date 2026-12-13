function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, item]) => [key, stableValue(item)]));
  }
  return value;
}

/** Collapse duplicate reports of the same public rule fact across native scanners. */
export function deduplicateDiagnostics<T extends { ruleId: string; location?: unknown; evidence?: unknown }>(diagnostics: readonly T[] = []): T[] {
  const seen = new Set<string>();
  return diagnostics.filter((diagnostic) => {
    if (diagnostic.evidence === undefined || diagnostic.evidence === null) return true;
    const key = JSON.stringify([
      diagnostic.ruleId,
      stableValue(diagnostic.location ?? null),
      stableValue(diagnostic.evidence ?? null),
    ]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
