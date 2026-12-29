import { authorRepositoryConfiguration, isArchitectureDefaultsConfig, readRepositoryConfiguration } from "#src/features/architecture/index.js";
import { loadConfigurationFiles, readConfigurationFiles } from "#src/features/configuration/node.js";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Check the generated object before inspecting or mutating a nested fixture. */
export function seedObject(value: unknown, ...keys: string[]): Record<string, unknown> {
  if (!isObject(value)) throw new TypeError("Expected an object in generated JSON.");
  let current = value;
  for (const key of keys) {
    const next = current[key];
    if (!isObject(next)) throw new TypeError(`Expected an object at ${keys.join(".")}.`);
    current = next;
  }
  return current;
}

export function seedJson(content: string | undefined, ...keys: string[]): Record<string, unknown> {
  if (content === undefined) throw new TypeError("Expected generated JSON content.");
  return seedObject(JSON.parse(content), ...keys);
}

/** Resolve generated configuration using the same include reader as consumers. */
export function seedConfiguration(entries: readonly { path: string; content?: string }[], ...keys: string[]): Record<string, unknown> {
  const files = new Map(entries.map(({ path, content }) => [path, content]));
  const result = readConfigurationFiles((file) => files.get(file));
  return seedObject(result.authored ?? result.parsed, ...keys);
}

export function seedConfigurationOnDisk(root: string): Record<string, unknown> {
  const result = loadConfigurationFiles(root);
  return seedObject(result.authored ?? result.parsed);
}

/** Assert canonical choices even when persistence now inherits from v4 templates. */
export function effectiveSeedConfiguration(entries: readonly { path: string; content?: string }[], ...keys: string[]): Record<string, unknown> {
  const declaration = seedConfiguration(entries);
  return seedObject(isArchitectureDefaultsConfig(declaration)
    ? authorRepositoryConfiguration(readRepositoryConfiguration(declaration)) : declaration, ...keys);
}

export function version3FixtureFromSeed(root: string): Record<string, unknown> {
  const declaration = seedConfigurationOnDisk(root);
  return isArchitectureDefaultsConfig(declaration)
    ? seedObject(authorRepositoryConfiguration(readRepositoryConfiguration(declaration))) : declaration;
}
