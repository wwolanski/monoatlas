import ts from "typescript";
import { parse } from "yaml";

import { readConfigurationFiles } from "#src/features/configuration/node.js";
import type { Mapping } from "#src/features/seed/infrastructure/workspace/scaffold-state.types.js";

export const SYNC_STATE_FILE = "sync-state.json";

const CONFIG_FIELDS = [
  ["tooling", "paths"],
  ["tooling", "testing", "roots"],
  ["tooling", "typescript", "projects"],
  ["tooling", "typescript", "manifest"],
  ["tooling", "typescript", "lintProject"],
  ["tooling", "tools", "typecheck", "projects"],
  ["tooling", "tools", "knip", "directory"],
  ["tooling", "tools", "knip", "project"],
];

export function isObject(value: unknown): value is Mapping {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function getValue(object: unknown, keys: readonly string[]): unknown {
  return keys.reduce<unknown>((value, key) => isObject(value) ? value[key] : undefined, object);
}

export function setValue(object: Mapping, keys: readonly string[], value: unknown): void {
  let parent = object;
  for (const key of keys.slice(0, -1)) {
    const child = parent[key] ??= {};
    if (!isObject(child)) throw new TypeError(`Expected a mapping at ${key}.`);
    parent = child;
  }
  const last = keys.at(-1);
  if (!last) throw new TypeError("Expected a managed field path.");
  if (value === undefined) delete parent[last];
  else parent[last] = value;
}

export function managedFields(name: string): string[][] {
  if (name === "config.yaml") return CONFIG_FIELDS;
  if (name === "knip.json") return [["workspaces"], ["ignoreWorkspaces"]];
  return [["include"], ["extends"], ["compilerOptions", "paths"]];
}

export function parseScaffoldFile(name: string, contents: string): Mapping {
  if (name === "config.yaml") {
    const parsed: unknown = parse(contents) ?? {};
    if (!isObject(parsed)) throw new Error(`${name} must contain a configuration object.`);
    return parsed;
  }
  const result = ts.parseConfigFileTextToJson(name, contents);
  if (result.error) {
    throw new Error(`${name}: ${ts.flattenDiagnosticMessageText(result.error.messageText, "\n")}`);
  }
  if (!isObject(result.config)) {
    throw new Error(`${name} must contain a configuration object.`);
  }
  return result.config;
}

export function createScaffoldState(files: Readonly<Record<string, string>>): { version: number; files: Record<string, Mapping>; } {
  const generated: Record<string, Mapping> = {};
  for (const name of ["config.yaml", "knip.json", "tsconfig.json", "tsconfig.eslint.json"]) {
    if (files[name] === undefined) continue;
    const parsed = name === "config.yaml"
      ? readConfigurationFiles((file) => files[file.slice(".monoatlas/".length)]).parsed : parseScaffoldFile(name, files[name]);
    generated[name] = {};
    for (const keys of managedFields(name)) {
      const value = getValue(parsed, keys);
      if (value !== undefined) setValue(generated[name], keys, value);
    }
  }
  return { version: 1, files: generated };
}
