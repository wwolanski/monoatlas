import { HttpError, request, requestConditional } from "@web/shared/http/client.js";

import type { OperationHistory, OperationRun, OperationsRunnerPort, OperationsWorkspace, QueuedOperation } from "@web/features/operations/application/use-cases/operations-runner.types.js";
import { RunHistory } from "@web/features/operations/infrastructure/api/run-history.js";
import { admission, bootstrap, check, json, snapshot } from "@web/features/operations/infrastructure/api/run-response.js";
import { delay, recall, remember, transient, uncertain } from "@web/features/operations/infrastructure/api/run-session.js";


type Session = ReturnType<typeof bootstrap>;
function options({ token }: Session, signal?: AbortSignal, extra?: Record<string, string>): RequestInit {
  return { signal, redirect: "error", headers: { "X-MonoAtlas-Token": token, ...extra } };
}
const endpoint = (id: string) => `/api/runs/${encodeURIComponent(id)}`;

/** Credentials and ETags are valid only for the current server session. */
export class OperationsRunner implements OperationsRunnerPort {
  private original?: OperationsWorkspace;
  private connection: Promise<Session> | null = null;
  private current: Session | null = null;
  private readonly snapshots = new Map<string, { etag: string; run: OperationRun }>();

  private connect(): Promise<Session> {
    if (import.meta.env.BASE_URL !== "/") return Promise.reject(new Error("Start the local workspace server to run commands."));
    this.connection ??= request("/api/workspace", { redirect: "error" }).then(json).then(bootstrap).then(session => {
      this.original ??= session.workspace;
      if (session.workspace.instanceId !== this.original.instanceId) {
        throw new Error(`The server restarted. Reload the page. ${uncertain}`);
      }
      this.current = session;
      return session;
    }).catch((error: unknown) => {
      this.connection = null;
      throw error;
    });
    return this.connection;
  }

  async workspace(): Promise<OperationsWorkspace> {
    return (await this.connect()).workspace;
  }

  private invalidate(session: Session, error: unknown): boolean {
    if (!(error instanceof HttpError && error.status === 403)) return false;
    if (session === this.current) {
      this.current = null;
      this.connection = null;
      this.snapshots.clear();
    }
    return true;
  }

  private async read<T>(signal: AbortSignal | undefined, fetchValue: (session: Session) => Promise<T>): Promise<T> {
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      const session = await this.connect();
      try {
        const value = await fetchValue(session);
        signal?.throwIfAborted();
        if (session === this.current) return value;
        if (refreshed) throw new Error("The workspace session changed.");
        refreshed = true;
      } catch (error) {
        signal?.throwIfAborted();
        if (this.invalidate(session, error) && !refreshed) refreshed = true;
        else if (transient(error) && attempt < 3) await delay(250 * 2 ** attempt, signal);
        else throw error;
      }
    }
  }

  private async lookup(requestId: string, signal?: AbortSignal): Promise<QueuedOperation> {
    for (;;) {
      const queued = await this.read(signal, async session => {
        const response = await request(`/api/run-requests/${requestId}`, options(session, signal));
        const body = await json(response);
        if (response.status === 200) return admission(body);
        check(response.status === 202 && body.state === "pending");
        return null;
      });
      if (queued) return queued;
      await delay(1000, signal);
    }
  }

  forget(): void { remember(null); }

  async restore(signal: AbortSignal): Promise<OperationRun | null> {
    const { instanceId } = await this.workspace();
    signal.throwIfAborted();
    const saved = recall(instanceId);
    if (!saved) return null;
    try {
      const { requestId } = saved;
      const id = saved.id ?? (requestId && (await this.lookup(requestId, signal)).id);
      check(id);
      signal.throwIfAborted();
      remember({ instanceId, requestId, id });
      return await this.status(id, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof HttpError && error.status === 404) this.forget();
      throw new Error(`Could not recover run history. ${uncertain}`, { cause: error });
    }
  }

  async start(args: string[], stdin?: string, signal?: AbortSignal): Promise<QueuedOperation> {
    const session = await this.connect();
    signal?.throwIfAborted();
    const { instanceId, capabilities } = session.workspace;
    const requestId = capabilities?.includes("requestLookupV1") ? crypto.randomUUID() : undefined;
    remember(requestId ? { instanceId, requestId } : null);
    let queued;
    try {
      const response = await request("/api/runs", {
        method: "POST", ...options(session, signal, { "content-type": "application/json" }),
        body: JSON.stringify({ requestId, args, stdin }),
      });
      check(response.status === 202);
      queued = admission(await json(response));
    } catch (error) {
      signal?.throwIfAborted();
      this.invalidate(session, error);
      if (error instanceof HttpError) {
        this.forget();
        throw error;
      }
      if (!requestId) throw new Error(uncertain, { cause: error });
      try { queued = await this.lookup(requestId, signal); }
      catch (cause) { throw new Error(uncertain, { cause }); }
    }
    signal?.throwIfAborted();
    remember({ instanceId, requestId, id: queued.id });
    return queued;
  }

  async status(id: string, signal?: AbortSignal): Promise<OperationRun> {
    const result = await this.read(signal, async session => {
      const cached = this.snapshots.get(id);
      const response = await requestConditional(endpoint(id),
        options(session, signal, cached ? { "If-None-Match": cached.etag } : undefined));
      if (response.status === 304) {
        check(cached);
        return this.snapshots.get(id) ?? cached;
      }
      return { etag: response.headers.get("etag"), run: snapshot(await json(response), id) };
    });
    signal?.throwIfAborted();
    this.snapshots.delete(id);
    if (result.etag) this.snapshots.set(id, { etag: result.etag, run: result.run });
    if (this.snapshots.size > 8) {
      const oldest = this.snapshots.keys().next().value;
      if (oldest) this.snapshots.delete(oldest);
    }
    return result.run;
  }

  async *history(id: string, signal: AbortSignal): AsyncIterable<OperationHistory> {
    if (!(await this.workspace()).capabilities?.includes("runEventsV1")) return;
    const history = new RunHistory(id);
    for (;;) {
      const after = history.after;
      const page = await this.read(signal, async session =>
        json(await request(`${endpoint(id)}/events?after=${after}&limit=100`, options(session, signal))));
      signal.throwIfAborted();
      const rows = history.accept(page, after);
      if (rows.eventsDrained || after !== history.after) yield rows;
      if (rows.eventsDrained) return;
      if (history.caughtUp) await delay(1000, signal);
    }
  }

  async cancel(id: string): Promise<void> {
    const session = await this.connect();
    try { await request(endpoint(id), { ...options(session), method: "DELETE" }); }
    catch (error) {
      this.invalidate(session, error);
      throw error;
    }
  }

  async output(id: string, stream: "stdout" | "stderr", signal?: AbortSignal): Promise<Blob> {
    return this.read(signal, async session =>
      (await request(`${endpoint(id)}/output?stream=${stream}`, options(session, signal))).blob());
  }
}
