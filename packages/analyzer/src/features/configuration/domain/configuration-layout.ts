import type { ConfigurationLayoutIssue } from "#src/features/configuration/domain/configuration-layout.types.js";
import { CONFIG_DIRECTORY, CONFIG_FILE_NAME } from "#src/features/configuration/domain/repository-config.js";

export const groups = ["workspaces", "applications", "packages", "technical", "unmanaged", "tooling", "testingSystem", "externalPackages", "system"] as const;
export const target = (key: string): string => `${CONFIG_DIRECTORY}/${key}.yaml`;
export const includes = (key: string): string => `config/${key}.yaml`;

/** A predictable split for generated documents, with JSON fragments valid as YAML. */
export function renderConfigurationLayout(value: object): Record<string, string> {
  const files: Record<string, string> = {};
  const v4 = "architectureVersion" in value && value.architectureVersion === 4;
  const lines: string[] = [];
  for (const [key, item] of Object.entries(value)) {
    if ((groups as readonly string[]).includes(key)) {
      const destination = v4 ? configurationGroupPath(key as typeof groups[number]) : target(key);
      lines.push(`${key}: !include ${destination.slice(".monoatlas/".length)}`);
      if (v4 && (key === "applications" || key === "packages") && mapping(item)) {
        const entries: string[] = [];
        for (const [id, declaration] of Object.entries(item)) {
          const file = configurationOwnerPath(key, id);
          entries.push(`${id}: !include ${file.slice(".monoatlas/".length)}`);
          files[file] = JSON.stringify(declaration, null, 2) + "\n";
        }
        files[destination] = (entries.join("\n") || "{}") + "\n";
      } else files[destination] = JSON.stringify(item, null, 2) + "\n";
    } else lines.push(`${JSON.stringify(key)}: ${JSON.stringify(item, null, v4 && key === "defaults" ? 2 : undefined)}`);
  }
  return { [CONFIG_FILE_NAME]: lines.join("\n") + "\n", ...files };
}

export const ownerCollections = ["applications", "packages"] as const;
type OwnerCollection = typeof ownerCollections[number];

const canonicalGroupNames = { externalPackages: "external-packages", testingSystem: "testing" } as const;

export function configurationGroupPath(group: typeof groups[number]): string {
  return target(group === "externalPackages" || group === "testingSystem" ? canonicalGroupNames[group] : group);
}

export function configurationOwnerPath(collection: OwnerCollection, id: string): string {
  if (!/^[a-z][a-z0-9-]*$/.test(id) || ["constructor", "prototype", "repository"].includes(id)) {
    throw new TypeError(`Invalid owner ID ${JSON.stringify(id)} for configuration fragment.`);
  }
  return target(`${collection}/${id}`);
}

interface ConfigurationLayoutDocument {
  readonly keys: readonly (string | number)[];
  readonly value: unknown;
  readonly includes: readonly { readonly keys: readonly (string | number)[]; readonly file: string }[];
}


const mapping = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function checkConfigurationLayoutV4(documents: ReadonlyMap<string, ConfigurationLayoutDocument>,
  managedFiles: readonly string[] = []): ConfigurationLayoutIssue[] {
  const root = documents.get(CONFIG_FILE_NAME);
  const issues: ConfigurationLayoutIssue[] = [];
  if (!root || !mapping(root.value)) return [{ path: CONFIG_FILE_NAME, field: "configuration", message: "Expected a configuration mapping." }];
  function issue(path: string, field: string, message: string) { issues.push({ path, field, message }); }
  function direct(document: ConfigurationLayoutDocument, key: string) {
    return document.includes.find(({ keys }) => keys.length === 1 && keys[0] === key)?.file;
  }
  for (const { keys, file } of root.includes) {
    if (["architectureVersion", "catalogVersion", "defaults"].includes(String(keys[0]))) {
      issue(CONFIG_FILE_NAME, keys.join("."), `Declare ${keys.join(".")} directly in ${CONFIG_FILE_NAME}; found an include of ${file}.`);
    }
  }
  for (const group of groups) {
    const required = ownerCollections.some((collection) => collection === group);
    if (!required && !Object.hasOwn(root.value, group)) continue;
    const include = direct(root, group);
    const expected = configurationGroupPath(group);
    if (!include || required && include !== expected) {
      issue(CONFIG_FILE_NAME, group, `Declare ${group} using a direct !include${required ? ` of ${expected}` : " under .monoatlas/config/"}; found ${include ?? (Object.hasOwn(root.value, group) ? "an inline value" : "no entry")}.`);
    }
  }
  for (const collection of ownerCollections) {
    const indexPath = direct(root, collection);
    const index = indexPath ? documents.get(indexPath) : undefined;
    if (!index || !indexPath) continue;
    if (!mapping(index.value)) {
      issue(indexPath, collection, "Expected an owner ID to !include mapping. Use {} for an empty index.");
      continue;
    }
    for (const id of Object.keys(index.value)) {
      let expected;
      try { expected = configurationOwnerPath(collection, id); }
      catch (error) {
        issue(indexPath, `${collection}.${id}`, (error as Error).message);
        continue;
      }
      const found = direct(index, id);
      if (found !== expected) issue(indexPath, `${collection}.${id}`, `Expected a direct !include of ${expected}; found ${found ?? "an inline value"}.`);
    }
  }
  const casePaths = new Map<string, string>();
  for (const file of new Set([...documents.keys(), ...managedFiles])) {
    const folded = file.toLowerCase();
    const previous = casePaths.get(folded);
    if (previous !== undefined) issue(file, "configuration", `Path differs only by letter case from ${previous}. Use unique configuration paths.`);
    else casePaths.set(folded, file);
  }
  for (const file of managedFiles) if (!documents.has(file)) {
    issue(file, "configuration", "Unreachable YAML or symbolic link in a managed owner directory. Include the fragment from its owner or move it outside the managed directories.");
  }
  return issues;
}
