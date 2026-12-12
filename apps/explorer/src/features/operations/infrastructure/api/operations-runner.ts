import { request, requestConditional } from "@explorer/shared/http/client.js";

import type { OperationRun, OperationsRunnerPort, OperationsWorkspace, QueuedOperation } from "@explorer/features/operations/application/use-cases/operations-runner.types.js";

async function readJson<T>(response: Response): Promise<T> {
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("This page did not return the local runner API.");
  }
  return response.json() as Promise<T>;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  return readJson(await request(url, init));
}

/** Workspace credentials live in memory and are requested again after reload. */
export class OperationsRunner implements OperationsRunnerPort {
  private workspacePromise: Promise<OperationsWorkspace> | null = null;
  private currentWorkspace: OperationsWorkspace | null = null;
  private readonly statusSnapshots = new Map<string, { etag: string; run: OperationRun }>();

  async workspace(): Promise<OperationsWorkspace> {
    if (this.currentWorkspace) return this.currentWorkspace;
    this.workspacePromise ??= requestJson<OperationsWorkspace>("/api/workspace").then((workspace) => {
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
    return requestJson<QueuedOperation>("/api/runs", {
      method: "POST",
      headers: { "content-type": "application/json", "X-MonoAtlas-Token": workspace.token },
      body: JSON.stringify({ args, stdin }),
    });
  }

  async status(id: string): Promise<OperationRun> {
    const { token } = await this.workspace();
    const cached = this.statusSnapshots.get(id);
    try {
      const response = await requestConditional(`/api/runs/${encodeURIComponent(id)}`, {
        headers: { "X-MonoAtlas-Token": token, ...(cached ? { "If-None-Match": cached.etag } : {}) },
      });
      if (response.status === 304) {
        if (!cached) throw new Error("The local runner returned an unchanged status without a cached snapshot.");
        return this.statusSnapshots.get(id)?.run ?? cached.run;
      }
      const run = await readJson<OperationRun>(response);
      const etag = response.headers.get("etag");
      if (etag) {
        this.statusSnapshots.delete(id);
        this.statusSnapshots.set(id, { etag, run });
        if (this.statusSnapshots.size > 8) {
          const oldest = this.statusSnapshots.keys().next().value;
          if (oldest) this.statusSnapshots.delete(oldest);
        }
      } else {
        this.statusSnapshots.delete(id);
      }
      return run;
    } catch (error) {
      this.statusSnapshots.delete(id);
      throw error;
    }
  }

  async cancel(id: string): Promise<void> {
    const { token } = await this.workspace();
    await request(`/api/runs/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { "X-MonoAtlas-Token": token },
    });
  }

  async output(id: string, stream: "stdout" | "stderr"): Promise<Blob> {
    const { token } = await this.workspace();
    const response = await request(`/api/runs/${encodeURIComponent(id)}/output?stream=${stream}`, {
      headers: { "X-MonoAtlas-Token": token },
    });
    return response.blob();
  }
}
