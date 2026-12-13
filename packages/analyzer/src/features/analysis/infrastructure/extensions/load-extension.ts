import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { isJsonObject } from "#src/features/analysis/infrastructure/json/json-object.js";
import { resolveRepositoryRoot } from "#src/features/repository/index.js";
import { defineRepoExtension } from "#src/features/rules/validation.js";

interface WorkspaceCustomization {
  directory: string;
  configPath: string;
  entryPath: string;
  extension: ReturnType<typeof defineRepoExtension>;
}

export async function loadWorkspaceCustomization(root = process.cwd()): Promise<WorkspaceCustomization> {
  const entryPath = workspaceCustomizationEntry(root);
  const directory = path.dirname(entryPath);
  const repositoryRoot = path.dirname(directory);
  const scaffold = {
    directory,
    configPath: path.join(directory, "config.yaml"),
    entryPath,
  };
  if (!fs.existsSync(scaffold.entryPath)) {
    return { ...scaffold, extension: defineRepoExtension({ name: "repository-custom-rules" }) };
  }
  const modified = fs.statSync(scaffold.entryPath).mtimeMs;
  const moduleUrl = pathToFileURL(scaffold.entryPath);
  moduleUrl.searchParams.set("monoatlas_mtime", String(modified));
  let loaded: unknown;
  try { loaded = await import(moduleUrl.href); }
  catch (error) {
    if (error instanceof Error && "code" in error && ["ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND"].includes(String(error.code)) &&
        error.message.includes("@monoatlas/analyzer")) {
      const failure = new Error(`Cannot load repository extension "${scaffold.entryPath}": ${error.message}`, { cause: error });
      const hint = `Run npm install --save-dev @monoatlas/analyzer from ${repositoryRoot}, then retry the command.`;
      throw Object.assign(failure, { hint });
    }
    throw error;
  }
  const extension = isJsonObject(loaded) ? loaded.default : undefined;
  if (!isJsonObject(extension)) {
    throw new TypeError(
      `${path.relative(repositoryRoot, entryPath)} must default-export a MonoAtlas extension object.`,
    );
  }
  return { ...scaffold, extension: defineRepoExtension(extension) };
}

export function workspaceCustomizationEntry(root: string): string {
  return path.join(resolveRepositoryRoot(root), ".monoatlas", "index.js");
}
