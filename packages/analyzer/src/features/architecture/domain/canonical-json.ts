/** Stable JSON for data-only contracts, independent of authored key order. */
export function canonicalJson(value: unknown, space?: number | string): string {
  return JSON.stringify(value, (_, item: unknown): unknown => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, (item as Record<string, unknown>)[key]])) : item, space);
}
