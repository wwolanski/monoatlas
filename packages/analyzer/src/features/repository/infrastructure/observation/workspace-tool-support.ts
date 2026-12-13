import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

interface Workspace { root?: string; managed?: boolean }

export const DEFAULT_WORKSPACE_TOOL_TIMEOUT_MS = 120_000;
export const relativeWorkspacePath = (root: string, file: string): string => path.relative(root, file).split(path.sep).join("/");
const isInside = (parent: string, child: string) => parent === child || child.startsWith(`${parent}${path.sep}`);

export function workspaceToolErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function workspaceToolConfig<T>(config: {tooling: T}): T;
export function workspaceToolConfig<T>(config: T): NonNullable<T>;
export function workspaceToolConfig(config: {tooling?: unknown} | null | undefined): unknown {
  return config?.tooling ?? config ?? {};
}

export function workspaceToolRequireFrom(filename: string): NodeJS.Require {
  return createRequire(filename);
}

export function normalizeWorkspaceOwner<T extends object>(node: {owner?: T | null}): T | { kind: "repository"; } {
  return node.owner && typeof node.owner === "object" ? structuredClone(node.owner) : { kind: "repository" as const };
}

export function absoluteWorkspaceNodeRoot(root: string, node: Workspace): string {
  return path.resolve(root, node.root ?? ".");
}

export function workspaceOwnerForPath<T extends Workspace>(root: string, inventory: {nodes: readonly T[]}, absolutePath: string): T | null {
  const owner = [...inventory.nodes]
    .filter((node) => isInside(absoluteWorkspaceNodeRoot(root, node), absolutePath))
    .sort((a, b) => absoluteWorkspaceNodeRoot(root, b).length - absoluteWorkspaceNodeRoot(root, a).length)[0] ?? null;
  return owner?.managed === false ? null : owner;
}

export function walkWorkspaceSourceFiles(directory: string, extensions: ReadonlySet<string>, skipDirectories: ReadonlySet<string>, output: string[] = []): string[] {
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

interface WorkspaceToolStatus<E, O, Failure> {
  executor: E;
  owner: O;
  status: string;
  scope: { kind: string; paths: string[]; projects: string[]; coverage: string; description: string };
  error?: Failure;
}

export function workspaceToolStatusRecord<E, O, Failure = { kind: string; message: string }>({ executor, owner, status, kind, paths = [], projects = [], coverage = status === "completed" ? "observed" : "unknown", description, error }: { executor: E; owner: O; status: string; kind: string; paths?: readonly string[]; projects?: readonly string[]; coverage?: string; description: string; error?: Failure }): WorkspaceToolStatus<E, O, Failure> {
  return {
    executor,
    owner: structuredClone(owner),
    status,
    scope: { kind, paths: [...new Set(paths)].sort(), projects: [...new Set(projects)].sort(), coverage, description },
    ...(error ? { error } : {}),
  };
}

export function invokeWorkspaceTool(executable: string, args: readonly string[], { root, timeoutMs = DEFAULT_WORKSPACE_TOOL_TIMEOUT_MS, env = process.env, maxBuffer = 32 * 1024 * 1024, input }: { root?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv; maxBuffer?: number; input?: string | Uint8Array } = {}): SpawnSyncReturns<string> & { timedOut?: boolean } {
  const result = spawnSync(executable, args, {
    cwd: root, env, encoding: "utf8", timeout: timeoutMs, maxBuffer,
    input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
  if (result.error && "code" in result.error && result.error.code === "ETIMEDOUT") return { ...result, timedOut: true };
  if (result.error) throw result.error;
  return result;
}
