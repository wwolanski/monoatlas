function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
  }
  return value;
}

/** Collapse duplicate reports of the same public rule fact across native scanners. */
export function deduplicateDiagnostics(diagnostics = []) {
  const seen = new Set();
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
