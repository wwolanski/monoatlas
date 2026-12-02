/** Stable JSON for data-only contracts, independent of authored key order. */
export function canonicalJson(value, space) {
  return JSON.stringify(value, (_, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]])) : item, space);
}
