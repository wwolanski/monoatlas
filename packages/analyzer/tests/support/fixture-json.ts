function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Require each parent in a fixture path to exist before inspecting or mutating its fields. */
export function objectAt(value: unknown, ...keys: string[]): Record<string, unknown> {
  if (!isObject(value)) throw new TypeError("Expected a fixture object");
  let current = value;
  for (const key of keys) {
    const next = current[key];
    if (!isObject(next)) throw new TypeError(`Expected an object at fixture key ${key}`);
    current = next;
  }
  return current;
}

export function parseFixtureJson(source: string): Record<string, unknown> {
  return objectAt(JSON.parse(source));
}
