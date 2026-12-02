import { request } from "@web/shared/http/client.js";

import type { OperationRun, OperationsRunnerPort, OperationsWorkspace, QueuedOperation } from "@web/features/operations/application/use-cases/operations-runner.types.js";

async function readJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await request(url, init);
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("This page did not return the local runner API.");
  }
  return response.json() as Promise<T>;
}

/** Workspace credentials live in memory and are requested again after reload. */
export class OperationsRunner implements OperationsRunnerPort {
  private workspacePromise: Promise<OperationsWorkspace> | null = null;
  private currentWorkspace: OperationsWorkspace | null = null;

  async workspace(): Promise<OperationsWorkspace> {
    if (this.currentWorkspace) return this.currentWorkspace;
    this.workspacePromise ??= readJson<OperationsWorkspace>("/api/workspace").then((workspace) => {
      this.currentWorkspace = workspace;
      return workspace;
    }).catch((error: unknown) => {
      this.workspacePromise = null;
      throw error;
    });
    return this.workspacePromise;
  }

  async start(args: string[], stdin?: string): Promise<QueuedOperation> {
    const workspace = await this.workspace();
    return readJson<QueuedOperation>("/api/runs", {
      method: "POST",
      headers: { "content-type": "application/json", "X-RepoAtlas-Token": workspace.token },
      body: JSON.stringify({ args, stdin }),
    });
  }

  async status(id: string): Promise<OperationRun> {
    const { token } = await this.workspace();
    return readJson<OperationRun>(`/api/runs/${encodeURIComponent(id)}`, {
      headers: { "X-RepoAtlas-Token": token },
    });
  }

  async cancel(id: string): Promise<void> {
    const { token } = await this.workspace();
    await request(`/api/runs/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { "X-RepoAtlas-Token": token },
    });
  }

  async output(id: string, stream: "stdout" | "stderr"): Promise<Blob> {
    const { token } = await this.workspace();
    const response = await request(`/api/runs/${encodeURIComponent(id)}/output?stream=${stream}`, {
      headers: { "X-RepoAtlas-Token": token },
    });
    return response.blob();
  }
}
