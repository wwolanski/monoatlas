import ts from "typescript";
import { parse } from "yaml";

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

export function getValue(object, keys) {
  return keys.reduce((value, key) => value?.[key], object);
}

export function setValue(object, keys, value) {
  let parent = object;
  for (const key of keys.slice(0, -1)) parent = parent[key] ??= {};
  if (value === undefined) delete parent[keys.at(-1)];
  else parent[keys.at(-1)] = value;
}

export function managedFields(name) {
  if (name === "config.yaml") return CONFIG_FIELDS;
  if (name === "knip.json") return [["workspaces"], ["ignoreWorkspaces"]];
  return [["include"], ["extends"], ["compilerOptions", "paths"]];
}

export function parseScaffoldFile(name, contents) {
  if (name === "config.yaml") return parse(contents) ?? {};
  const result = ts.parseConfigFileTextToJson(name, contents);
  if (result.error) {
    throw new Error(`${name}: ${ts.flattenDiagnosticMessageText(result.error.messageText, "\n")}`);
  }
  if (!result.config || typeof result.config !== "object" || Array.isArray(result.config)) {
    throw new Error(`${name} must contain a configuration object.`);
  }
  return result.config;
}

export function createScaffoldState(files) {
  const generated = {};
  for (const name of ["config.yaml", "knip.json", "tsconfig.json", "tsconfig.eslint.json"]) {
    if (files[name] === undefined) continue;
    const parsed = parseScaffoldFile(name, files[name]);
    generated[name] = {};
    for (const keys of managedFields(name)) {
      const value = getValue(parsed, keys);
      if (value !== undefined) setValue(generated[name], keys, value);
    }
  }
  return { version: 1, files: generated };
}
