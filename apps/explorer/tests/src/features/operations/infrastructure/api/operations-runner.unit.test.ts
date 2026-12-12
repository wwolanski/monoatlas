import { afterEach, describe, expect, it, vi } from "vitest";

import { OperationsRunner } from "@explorer/features/operations/infrastructure/api/operations-runner.js";

afterEach(() => vi.unstubAllGlobals());

describe("OperationsRunner status snapshots", () => {
  it("reuses unchanged snapshots and fetches the next changed revision", async () => {
    let etag = '"run-id:2"';
    let snapshot = { id: "run-id", state: "running", stdout: "paused output", stderr: "", outputTruncated: { stdout: false, stderr: false } };
    const fetchMock = vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "/api/workspace") {
        return Promise.resolve(Response.json({ root: "/repo", label: "repo", token: "token" }));
      }

      const headers = new Headers(init?.headers);
      if (url === "/api/runs/run-id" && headers.get("if-none-match") === etag) {
        return Promise.resolve(new Response(null, { status: 304, headers: { etag, "cache-control": "no-store" } }));
      }

      return Promise.resolve(Response.json(snapshot, {
        headers: { etag, "cache-control": "no-store" },
      }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const runner = new OperationsRunner();

    const first = await runner.status("run-id");
    const unchanged = await runner.status("run-id");

    expect(unchanged).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(new Headers(fetchMock.mock.calls[2][1]?.headers).get("if-none-match")).toBe('"run-id:2"');

    const changed = { id: "run-id", state: "completed", stdout: "finished output", stderr: "", outputTruncated: { stdout: false, stderr: false } };
    etag = '"run-id:3"';
    snapshot = changed;
    const latest = await runner.status("run-id");
    expect(latest).toEqual(changed);
    expect(latest).not.toBe(first);
    expect(await runner.status("run-id")).toBe(latest);
  });
});
