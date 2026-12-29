import { CONFIG_DIRECTORY, CONFIG_FILE_NAME } from "#src/features/configuration/domain/repository-config.js";

export const groups = ["workspaces", "applications", "packages", "technical", "unmanaged", "tooling", "testingSystem", "externalPackages", "system"] as const;
export const target = (key: string): string => `${CONFIG_DIRECTORY}/${key}.yaml`;
export const includes = (key: string): string => `config/${key}.yaml`;

/** A predictable split for generated documents, with JSON fragments valid as YAML. */
export function renderConfigurationLayout(value: object): Record<string, string> {
  const files: Record<string, string> = {};
  const lines: string[] = [];
  for (const [key, item] of Object.entries(value)) {
    if ((groups as readonly string[]).includes(key)) {
      lines.push(`${key}: !include ${includes(key)}`);
      files[target(key)] = JSON.stringify(item, null, 2) + "\n";
    } else lines.push(`${JSON.stringify(key)}: ${JSON.stringify(item)}`);
  }
  return { [CONFIG_FILE_NAME]: lines.join("\n") + "\n", ...files };
}
