import { type SpawnSyncReturns } from "node:child_process";
import path from "node:path";

import type { RepositorySelection } from "#src/features/repository/domain/path-selection.types.js";
import type { WorkspaceOwnerLookup } from "#src/features/repository/domain/workspace-owner-contract.types.js";
import { DEFAULT_WORKSPACE_TOOL_TIMEOUT_MS } from "#src/features/repository/domain/workspace-tool-contract.js";

import type { spawnSync } from "node:child_process";
import type fs from "node:fs";

interface Workspace { root?: string; managed?: boolean }

export function relativeWorkspacePathWith(paths: typeof path, root: string, file: string): string {
  return paths.relative(root, file).split(paths.sep).join("/");
}
const isInside = (parent: string, child: string) => parent === child || child.startsWith(`${parent}${path.sep}`);

export function absoluteWorkspaceNodeRootWith(paths: typeof path, root: string, node: Workspace): string {
  return paths.resolve(root, node.root ?? ".");
}

export function createWorkspaceOwnerForPath(useAbsoluteWorkspaceNodeRoot: (root: string, node: Workspace) => string): WorkspaceOwnerLookup {
  function workspaceOwnerForPath<T extends Workspace>(root: string, inventory: {nodes: readonly T[]}, absolutePath: string): T | null {
    const owner = [...inventory.nodes]
      .filter((node) => isInside(useAbsoluteWorkspaceNodeRoot(root, node), absolutePath))
      .sort((a, b) => useAbsoluteWorkspaceNodeRoot(root, b).length - useAbsoluteWorkspaceNodeRoot(root, a).length)[0] ?? null;
    return owner?.managed === false ? null : owner;
  }
  return workspaceOwnerForPath;
}

export function createWalkWorkspaceSourceFiles(filesystem: typeof fs): (directory: string, extensions: ReadonlySet<string>, skipDirectories: ReadonlySet<string>, output?: string[], selection?: { root: string; policy: RepositorySelection }) => string[] {
  function walkWorkspaceSourceFiles(directory: string, extensions: ReadonlySet<string>, skipDirectories: ReadonlySet<string>, output: string[] = [], selection?: { root: string; policy: RepositorySelection }): string[] {
    if (!filesystem.existsSync(directory)) return output;
    for (const entry of filesystem.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      const relative = selection && relativeWorkspacePathWith(path, selection.root, absolute);
      if (entry.isDirectory()) {
        if (!skipDirectories.has(entry.name) && (!selection || selection.policy.mayTraverse(relative!))) walkWorkspaceSourceFiles(absolute, extensions, skipDirectories, output, selection);
      } else if (entry.isFile() && extensions.has(path.extname(entry.name).toLowerCase()) && (!selection || selection.policy.classify(relative!).visible)) {
        output.push(absolute);
      }
    }
    return output;
  }
  return walkWorkspaceSourceFiles;
}

export function invokeWorkspaceToolWith(launch: typeof spawnSync, executable: string, args: readonly string[], { root, timeoutMs = DEFAULT_WORKSPACE_TOOL_TIMEOUT_MS, env = process.env, maxBuffer = 32 * 1024 * 1024, input }: { root?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv; maxBuffer?: number; input?: string | Uint8Array } = {}): SpawnSyncReturns<string> & { timedOut?: boolean } {
  const result = launch(executable, args, {
    cwd: root, env, encoding: "utf8", timeout: timeoutMs, maxBuffer,
    input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
  if (result.error && "code" in result.error && result.error.code === "ETIMEDOUT") return { ...result, timedOut: true };
  if (result.error) throw result.error;
  return result;
}
