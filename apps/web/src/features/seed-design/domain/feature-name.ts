const reservedNames = new Set(["__proto__", "constructor", "prototype", "repository", "feature-template"]);

export function featureNameError(input: string, existing: readonly string[]): string | null {
  const name = input.trim();
  if (reservedNames.has(name)) return "This name is reserved. Choose a different feature name.";
  if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(name)) return "Start with a letter. Use letters, numbers, hyphens or underscores.";
  return existing.some((value) => value.trim() === name) ? "Each feature needs a unique name." : null;
}
