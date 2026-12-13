import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

export const DEFAULT_WORKSPACE_TOOL_TIMEOUT_MS = 120_000;
export const relativeWorkspacePath = (root, file) => path.relative(root, file).split(path.sep).join("/");
const isInside = (parent, child) => parent === child || child.startsWith(`${parent}${path.sep}`);

export function workspaceToolErrorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export function workspaceToolConfig(config) {
  return config?.tooling ?? config ?? {};
}

export function workspaceToolRequireFrom(filename) {
  return createRequire(filename);
}

export function normalizeWorkspaceOwner(node) {
  return node.owner && typeof node.owner === "object" ? structuredClone(node.owner) : { kind: "repository" };
}

export function absoluteWorkspaceNodeRoot(root, node) {
  return path.resolve(root, node.root ?? ".");
}

export function workspaceOwnerForPath(root, inventory, absolutePath) {
  const owner = [...inventory.nodes]
    .filter((node) => isInside(absoluteWorkspaceNodeRoot(root, node), absolutePath))
    .sort((a, b) => absoluteWorkspaceNodeRoot(root, b).length - absoluteWorkspaceNodeRoot(root, a).length)[0] ?? null;
  return owner?.managed === false ? null : owner;
}

export function walkWorkspaceSourceFiles(directory, extensions, skipDirectories, output = []) {
  if (!fs.existsSync(directory)) return output;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (!skipDirectories.has(entry.name)) walkWorkspaceSourceFiles(absolute, extensions, skipDirectories, output);
    } else if (entry.isFile() && extensions.has(path.extname(entry.name).toLowerCase())) {
      output.push(absolute);
    }
  }
  return output;
}

export function workspaceToolStatusRecord({ executor, owner, status, kind, paths = [], projects = [], coverage = status === "completed" ? "observed" : "unknown", description, error }) {
  return {
    executor,
    owner: structuredClone(owner),
    status,
    scope: { kind, paths: [...new Set(paths)].sort(), projects: [...new Set(projects)].sort(), coverage, description },
    ...(error ? { error } : {}),
  };
}

/**
 * @param {string} executable
 * @param {readonly string[]} args
 * @param {{ root?: string, timeoutMs?: number, env?: NodeJS.ProcessEnv, maxBuffer?: number, input?: string | Uint8Array }} [options]
 */
export function invokeWorkspaceTool(executable, args, { root, timeoutMs = DEFAULT_WORKSPACE_TOOL_TIMEOUT_MS, env = process.env, maxBuffer = 32 * 1024 * 1024, input } = {}) {
  const result = spawnSync(executable, args, {
    cwd: root, env, encoding: "utf8", timeout: timeoutMs, maxBuffer,
    input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
  if (result.error?.code === "ETIMEDOUT") return { ...result, timedOut: true };
  if (result.error) throw result.error;
  return result;
}
