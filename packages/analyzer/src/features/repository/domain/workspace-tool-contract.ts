import type { UnavailableProvider } from "#src/features/repository/domain/workspace-tool-contract.types.js";
/** Repository tool defaults and the observable result passed to analysis. */
export const DEFAULT_WORKSPACE_TOOL_TIMEOUT_MS = 120_000;

export const rootToolingConfigGlob = "{vite,vitest,playwright,electron.vite,eslint}.config.{js,jsx,mjs,cjs,ts,tsx,mts,cts,mjsx,cjsx,mtsx,ctsx}";

export function workspaceToolErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function workspaceToolConfig<T>(config: {tooling: T}): T;
export function workspaceToolConfig<T>(config: T): NonNullable<T>;
export function workspaceToolConfig(config: {tooling?: unknown} | null | undefined): unknown {
  return config?.tooling ?? config ?? {};
}

export function normalizeWorkspaceOwner<T extends object>(node: {owner?: T | null}): T | { kind: "repository"; } {
  return node.owner && typeof node.owner === "object" ? structuredClone(node.owner) : { kind: "repository" as const };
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

export function unresolvedProvider({ workspaceId, name, requiredRange, project, resolvedFrom, message }: { workspaceId: string; name: string; requiredRange?: string | null; project?: string; resolvedFrom?: string; message: string }): UnavailableProvider {
  return { workspaceId, name, ...(project ? { project } : {}), version: null, status: "unavailable", manifest: null,
    contentFingerprint: null, requiredRange: requiredRange ?? null, compatible: null,
    ...(resolvedFrom ? { resolvedFrom } : {}), error: message };
}
