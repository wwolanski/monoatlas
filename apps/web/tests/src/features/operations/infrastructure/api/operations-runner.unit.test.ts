import { afterEach, describe, expect, it, vi } from "vitest";

import { OperationsRunner } from "@web/features/operations/infrastructure/api/operations-runner.js";

const id = "78130dd4-aeb4-4314-8ab7-18e9a687286b";
const instanceId = "618a4e95-bc98-4a2d-b796-ca5002ea41ab";
const workspace = { root: "/repo", label: "repo", token: "secret", instanceId, capabilities: ["runEventsV1", "requestLookupV1"] };
const queued = { id, startedAt: "2026-01-01", state: "running" };
const status = { ...queued, stdout: "", stderr: "", outputTruncated: { stdout: false, stderr: false } };
const page = { apiVersion: "monoatlas.run-events-page/v1", runId: id, firstAvailable: 1, highWatermark: 2, nextAfter: 1,
  gap: null, terminal: true, events: [{ apiVersion: "monoatlas.run-event/v1", runId: id, seq: 1, eventId: "e1", elapsedMs: 0, type: "RUN_OPENED", origin: "root", command: "check" }] };

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe("OperationsRunner status snapshots", () => {
  it("reuses unchanged snapshots and fetches the next changed revision", async () => {
    let etag = '"78130dd4-aeb4-4314-8ab7-18e9a687286b:2"';
    let snapshot = { id, state: "running", startedAt: "2026-01-01", stdout: "paused output", stderr: "", outputTruncated: { stdout: false, stderr: false } };
    const fetchMock = vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "/api/workspace") {
        return Promise.resolve(Response.json({ root: "/repo", label: "repo", token: "token" }));
      }

      const headers = new Headers(init?.headers);
      if (url === "/api/runs/78130dd4-aeb4-4314-8ab7-18e9a687286b" && headers.get("if-none-match") === etag) {
        return Promise.resolve(new Response(null, { status: 304, headers: { etag, "cache-control": "no-store" } }));
      }

      return Promise.resolve(Response.json(snapshot, {
        headers: { etag, "cache-control": "no-store" },
      }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const runner = new OperationsRunner();

    const first = await runner.status(id);
    const unchanged = await runner.status(id);

    expect(unchanged).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(new Headers(fetchMock.mock.calls[2][1]?.headers).get("if-none-match")).toBe('"78130dd4-aeb4-4314-8ab7-18e9a687286b:2"');

    const changed = { id, state: "completed", startedAt: "2026-01-01", stdout: "finished output", stderr: "", outputTruncated: { stdout: false, stderr: false } };
    etag = '"78130dd4-aeb4-4314-8ab7-18e9a687286b:3"';
    snapshot = changed;
    const latest = await runner.status(id);
    expect(latest).toEqual(changed);
    expect(latest).not.toBe(first);
    expect(await runner.status(id)).toBe(latest);
  });
});

describe("OperationsRunner recovery", () => {
  it("reconciles a lost POST via pending lookup and persists only IDs", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(workspace))
      .mockRejectedValueOnce(new TypeError("disconnected"))
      .mockResolvedValueOnce(Response.json({ state: "pending" }, { status: 202 }))
      .mockResolvedValueOnce(Response.json(queued))
      .mockResolvedValueOnce(Response.json(workspace))
      .mockResolvedValueOnce(Response.json(status));
    vi.stubGlobal("fetch", fetchMock);
    const runner = new OperationsRunner();
    expect(await runner.start(["seed", "--design", "-"], "sensitive")).toEqual(queued);
    const body = fetchMock.mock.calls[1][1]?.body;
    if (typeof body !== "string") throw new Error("Expected JSON admission body.");
    const parsed: unknown = JSON.parse(body);
    if (!parsed || typeof parsed !== "object" || !("requestId" in parsed) || typeof parsed.requestId !== "string") {
      throw new Error("Missing admission request ID.");
    }
    const { requestId } = parsed;
    expect(requestId).toMatch(/^[a-f0-9-]{36}$/);
    expect(fetchMock.mock.calls.slice(2).map(([url]) => url)).toEqual(Array(2).fill(`/api/run-requests/${requestId}`));
    expect(JSON.parse(sessionStorage.getItem("monoatlas.explorer.operations.last-run.v1")!)).toEqual({ instanceId, id, requestId });
    expect(await new OperationsRunner().restore(new AbortController().signal)).toEqual(status);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("warns about duplicate effects when lookup cannot find an admission", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(workspace))
      .mockRejectedValueOnce(new TypeError("disconnected")).mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(new OperationsRunner().start(["seed"])).rejects.toThrow("duplicate");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("keeps explicit starts available when the browser denies session storage", async () => {
    const runner = new OperationsRunner();
    vi.stubGlobal("sessionStorage", {
      getItem() { throw new Error("Access denied"); },
      setItem() { throw new Error("Access denied"); },
    });
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(workspace))
      .mockResolvedValueOnce(Response.json(queued, { status: 202 })));
    await expect(runner.restore(new AbortController().signal)).rejects.toThrow("duplicate");
    expect(await runner.start(["check"])).toEqual(queued);
  });

  it("never resubmits after a forbidden POST", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(workspace))
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(new OperationsRunner().start(["check"])).rejects.toThrow("Request failed (403).");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps legacy starts and process status independent of event support", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ root: "/repo", label: "repo", token: "old" }))
      .mockResolvedValueOnce(Response.json(queued, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const runner = new OperationsRunner();
    await runner.start(["help"]);
    expect(fetchMock.mock.calls[1][1]?.body).toBe(JSON.stringify({ args: ["help"] }));
    expect((await runner.history(id, new AbortController().signal)[Symbol.asyncIterator]().next()).done).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reacquires credentials for reads, invalidates ETags and never replays DELETE", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(workspace))
      .mockResolvedValueOnce(Response.json(status, { headers: { etag: '"1"' } }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ ...workspace, token: "new" }))
      .mockResolvedValueOnce(Response.json(status))
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);
    const runner = new OperationsRunner();
    await runner.status(id);
    await runner.status(id);
    const headers = new Headers(fetchMock.mock.calls[4][1]?.headers);
    expect(headers.get("X-MonoAtlas-Token")).toBe("new");
    expect(headers.has("if-none-match")).toBe(false);
    await expect(runner.cancel(id)).rejects.toThrow("Request failed (403).");
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("rejects saved IDs after a restart without reading the old run on the new server", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(workspace))
      .mockResolvedValueOnce(Response.json(queued, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ ...workspace, instanceId: id }));
    vi.stubGlobal("fetch", fetchMock);
    await new OperationsRunner().start(["check"]);
    await expect(new OperationsRunner().restore(new AbortController().signal)).rejects.toThrow("restarted");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("retries transient reads but stops on eviction", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(workspace))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json(status))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    const runner = new OperationsRunner();
    expect(await runner.status(id)).toEqual(status);
    await expect(runner.status(id)).rejects.toThrow("404");
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("stops a cursor if the server restarts during a read", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(workspace))
      .mockResolvedValueOnce(Response.json(page))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ ...workspace, instanceId: id }));
    vi.stubGlobal("fetch", fetchMock);
    const rows = new OperationsRunner().history(id, new AbortController().signal)[Symbol.asyncIterator]();
    expect(await rows.next()).toMatchObject({ done: false, value: { events: page.events } });
    await expect(rows.next()).rejects.toThrow("restarted");
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("drains sealed gap-only pages even while process status returns 304", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(workspace))
      .mockResolvedValueOnce(Response.json(status, { headers: { etag: '"1"' } }))
      .mockResolvedValueOnce(Response.json(page))
      .mockResolvedValueOnce(new Response(null, { status: 304 }))
      .mockResolvedValueOnce(Response.json({ ...page, events: [], nextAfter: 2, gap: { from: 2, to: 2 } }));
    vi.stubGlobal("fetch", fetchMock);
    const runner = new OperationsRunner();
    const first = await runner.status(id);
    const rows = runner.history(id, new AbortController().signal)[Symbol.asyncIterator]();
    expect(await rows.next()).toMatchObject({ done: false, value: { eventsDrained: false } });
    expect(await runner.status(id)).toBe(first);
    expect((await rows.next()).value).toEqual({ events: page.events, gaps: [{ from: 2, to: 2 }], eventsDrained: true });
    expect(fetchMock.mock.calls[4][0]).toContain("after=1&limit=100");
    expect((await rows.next()).done).toBe(true);
  });

  it.each([{ nextAfter: 2 }, { runId: instanceId }, { events: [{ ...page.events[0], apiVersion: "v99" }] }])("rejects malformed or contradictory pages", async invalid => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(workspace))
      .mockResolvedValueOnce(Response.json({ ...page, ...invalid })));
    const rows = new OperationsRunner().history(id, new AbortController().signal)[Symbol.asyncIterator]();
    await expect(rows.next()).rejects.toThrow("Invalid response");
  });

  it("keeps a preflight skip and cancellation distinct from process exit and cleanup", async () => {
    const snapshot = {
      ...status, state: "cancelled", cleanup: "residual",
      cancellation: { cause: "user", forced: true, acknowledgement: { accepted: false, reason: "NOT_STARTED" } },
      analysis: { channel: "complete", final: { apiVersion: "monoatlas.run-final/v1", runId: id, kind: "not-started", seq: 0, reason: "PREFLIGHT_SKIPPED" } },
    };
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(workspace))
      .mockResolvedValueOnce(Response.json({ ...snapshot, untrusted: "<script>" })));
    expect(await new OperationsRunner().status(id)).toEqual(snapshot);
  });

  it.each([{ id: instanceId }, { state: "succeeded" }, { analysis: { channel: "complete", final: { ok: true } } }])("rejects malformed snapshots", async invalid => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(workspace))
      .mockResolvedValueOnce(Response.json({ ...status, ...invalid })));
    await expect(new OperationsRunner().status(id)).rejects.toThrow("Invalid response");
  });
});
