import { HttpError } from "@web/shared/http/client.js";

import { check, record, uuid } from "@web/features/operations/infrastructure/api/run-response.js";

const key = "monoatlas.explorer.operations.last-run.v1";
export const uncertain = "The previous command outcome is unknown. Starting again may duplicate its effects.";

export function remember(ids: { instanceId?: string; requestId?: string; id?: string } | null): void {
  try {
    if (ids) sessionStorage.setItem(key, JSON.stringify(ids));
    else sessionStorage.removeItem(key);
  } catch { /* Session storage may be disabled. */ }
}

export function recall(instance: string | undefined): { requestId?: string; id?: string } | null {
  let stored;
  try { stored = sessionStorage.getItem(key); } catch { throw new Error(`Session storage is unavailable. ${uncertain}`); }
  if (!stored) return null;
  try {
    // Older clients saved only the command UUID.
    const { instanceId, requestId, id } = uuid(stored) ? { instanceId: undefined, requestId: undefined, id: stored } : record(JSON.parse(stored));
    check(instanceId === instance && (requestId === undefined || uuid(requestId)) && (id === undefined || uuid(id)) && (id || requestId));
    return { requestId, id };
  } catch {
    remember(null);
    throw new Error(`Run history lost or server restarted. ${uncertain}`);
  }
}

export async function delay(ms: number, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(signal?.reason instanceof Error ? signal.reason : new Error("Run request cancelled."));
    }
    signal?.addEventListener("abort", cancel, { once: true });
  });
}

export function transient(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof HttpError && [408, 429, 500, 502, 503, 504].includes(error.status));
}
