import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { resolveRepositoryRoot } from "#src/features/repository/infrastructure/adapters/out/repository-root.js";
import { defineRepoExtension } from "#src/features/rules/domain/extensions.js";

export async function loadWorkspaceCustomization(root = process.cwd()) {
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
  let loaded;
  try { loaded = await import(moduleUrl.href); }
  catch (error) {
    if (["ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND"].includes(error?.code) &&
        error.message.includes("@monoatlas/analyzer")) {
      const failure = new Error(`Cannot load repository extension "${scaffold.entryPath}": ${error.message}`, { cause: error });
      failure.hint = `Run npm install --save-dev @monoatlas/analyzer from ${repositoryRoot}, then retry the command.`;
      throw failure;
    }
    throw error;
  }
  const extension = loaded.default;
  if (!extension || typeof extension !== "object" || Array.isArray(extension)) {
    throw new TypeError(
      `${path.relative(repositoryRoot, entryPath)} must default-export a MonoAtlas extension object.`,
    );
  }
  return { ...scaffold, extension: defineRepoExtension(extension) };
}

export function workspaceCustomizationEntry(root) {
  return path.join(resolveRepositoryRoot(root), ".monoatlas", "index.js");
}
