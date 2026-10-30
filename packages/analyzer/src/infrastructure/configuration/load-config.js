import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { resolveRepositoryRoot } from "#src/infrastructure/repository/repository-root.js";
import { CONFIG_FILE_NAME } from "#src/domain/configuration/repository-config.js";
import { resolveRepositoryConfig } from "#src/domain/configuration/resolve-config.js";

function configError(message) {
  return new Error(`${CONFIG_FILE_NAME}: ${message}`);
}

/** Read the configured contract without interpreting an unsupported architecture. */
export function readRepositoryConfig(cwd = process.cwd()) {
  const directory = resolveRepositoryRoot(cwd);
  const candidate = path.join(directory, CONFIG_FILE_NAME);

  let source;
  try {
    source = fs.readFileSync(candidate, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return { directory, parsed: undefined };
    throw configError(`could not be read: ${error.message}`);
  }

  let parsed;
  try {
    parsed = parse(source) ?? {};
  } catch (error) {
    throw configError(`contains invalid YAML: ${error.message}`);
  }

  return { directory, parsed };
}

export function loadConfig(cwd = process.cwd()) {
  const { directory, parsed } = readRepositoryConfig(cwd);
  return resolveRepositoryConfig(parsed, directory);
}
