import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { sep } from "node:path";

import { RequestConflictError, WorkspaceRunManager } from "../../shared/run-manager.ts";
import type { RunRecord } from "../../shared/run-manager.types.ts";
import { requestAuthority, sendText, serveStatic, writeSecurityHeaders } from "../../shared/static-files.ts";

const MAX_DESIGN_BYTES = 4 * 1024 * 1024;
const MAX_BODY_BYTES = 2 * MAX_DESIGN_BYTES + 1024 * 1024;

interface WorkspaceServerOptions {
  repositoryRoot: string;
  staticRoot: string;
  cliPath: string;
  host?: string;
  port?: number;
  runTimeoutMs?: number;
  outputDirectory?: string;
  maxOutputFileBytes?: number;
}
interface WorkspaceServerHandle {
  server: Server;
  token: string;
  close(): Promise<void>;
  address(): { host: string; port: number };
}

function sendJson(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const serialized = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(serialized),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...headers,
  });
  response.end(serialized);
}

function equalToken(expected: string, received: string | undefined): boolean {
  if (!received) return false;
  const expectedBuffer = Buffer.from(expected);
  const receivedBuffer = Buffer.from(received);
  return expectedBuffer.length === receivedBuffer.length && timingSafeEqual(expectedBuffer, receivedBuffer);
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  if (!request.headers["content-type"]?.toLowerCase().startsWith("application/json")) {
    throw new Error("Content-Type must be application/json.");
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of request) {
    const data = typeof chunk === "string" ? Buffer.from(chunk) : new Uint8Array(chunk);
    length += data.length;
    if (length > MAX_BODY_BYTES) throw new RangeError("Request body exceeds 9 MiB.");
    chunks.push(data);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new SyntaxError("Request body must be valid JSON.");
  }
}

function validArgs(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 128
    && value.every((argument) => typeof argument === "string" && argument.length <= 16_384 && !argument.includes("\0"));
}

function isSameOrigin(request: IncomingMessage, authority: string, allowFetchMetadata: boolean): boolean {
  const origin = request.headers.origin;
  if (typeof origin === "string" && origin === `http://${authority}`) return true;
  return allowFetchMetadata && origin === undefined && request.headers["sec-fetch-site"] === "same-origin";
}

function runIdFrom(pathname: string): { id: string; output: boolean; events: boolean } | undefined {
  const match = /^\/api\/runs\/([0-9a-f-]{36})(\/output|\/events)?$/.exec(pathname);
  return match ? { id: match[1], output: match[2] === "/output", events: match[2] === "/events" } : undefined;
}

function validRequestId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function decimalParameter(url: URL, name: string, fallback: number): number | undefined {
  const values = url.searchParams.getAll(name);
  if (values.length === 0) return fallback;
  if (values.length !== 1 || !/^(0|[1-9][0-9]*)$/.test(values[0])) return undefined;
  const value = Number(values[0]);
  return Number.isSafeInteger(value) ? value : undefined;
}

function matchesIfNoneMatch(value: string | string[] | undefined, etag: string): boolean {
  const candidates = Array.isArray(value) ? value : value ? [value] : [];
  return candidates.flatMap((candidate) => candidate.split(",")).some((candidate) => {
    const tag = candidate.trim();
    return tag === "*" || tag.replace(/^W\//, "") === etag;
  });
}

function sendRunOutput(response: ServerResponse, run: RunRecord, stream: "stdout" | "stderr"): void {
  const output = run[stream];
  if (output.error) {
    sendJson(response, 500, { error: `Could not persist ${stream} output: ${output.error}` });
    return;
  }
  response.writeHead(200, {
    "content-type": "text/plain; charset=utf-8",
    "content-disposition": `attachment; filename="monoatlas-${run.id}-${stream}.txt"`,
    "content-length": output.fileBytes,
    "x-monoatlas-output-bytes": String(output.bytes),
    "x-monoatlas-output-truncated": String(output.fileTruncated),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  const source = createReadStream(output.file);
  source.on("error", () => response.destroy());
  response.on("close", () => source.destroy());
  source.pipe(response);
}

export async function createWorkspaceServer(options: WorkspaceServerOptions): Promise<WorkspaceServerHandle> {
  const repositoryRoot = await fs.realpath(options.repositoryRoot);
  if (!(await fs.stat(repositoryRoot)).isDirectory()) throw new Error("The workspace root must be a directory.");
  let staticRoot: string;
  try {
    staticRoot = await fs.realpath(options.staticRoot);
  } catch {
    throw new Error(`Built MonoAtlas web assets were not found at ${options.staticRoot}. Run npm run build:web before starting the workspace.`);
  }
  if (!(await fs.stat(staticRoot)).isDirectory()) throw new Error("Built MonoAtlas web assets must be a directory.");
  const cliPath = await fs.realpath(options.cliPath);
  const host = options.host ?? "127.0.0.1";
  const expectedHostname = new URL(`http://${host}`).hostname;
  if (!new Set(["127.0.0.1", "localhost", "[::1]"]).has(expectedHostname)) {
    throw new Error("The workspace server can only bind to a loopback host.");
  }
  if (!(await fs.stat(cliPath)).isFile()) throw new Error("The installed MonoAtlas CLI executable was not found.");
  const port = options.port ?? 0;
  const token = randomBytes(32).toString("base64url");
  const instanceId = randomUUID();
  const runs = new WorkspaceRunManager({
    repositoryRoot,
    cliPath,
    outputDirectory: options.outputDirectory,
    runTimeoutMs: options.runTimeoutMs,
    maxOutputFileBytes: options.maxOutputFileBytes,
  });
  await runs.initialize();

  const server = createServer((request, response) => {
    writeSecurityHeaders(response);
    const currentAddress = server.address();
    const expectedPort = currentAddress && typeof currentAddress !== "string" ? currentAddress.port : port;
    const authority = requestAuthority(request, expectedHostname, expectedPort);
    if (!authority) {
      sendText(response, 403, "This workspace server accepts requests for its loopback address only.");
      return;
    }

    let url: URL;
    try {
      url = new URL(request.url ?? "/", `http://${authority}`);
    } catch {
      sendText(response, 400, "Invalid request URL.");
      return;
    }

    if (!url.pathname.startsWith("/api/")) {
      void serveStatic(request, response, staticRoot);
      return;
    }

    const bootstrap = url.pathname === "/api/workspace" && request.method === "GET";
    if (!isSameOrigin(request, authority, request.method === "GET")) {
      sendJson(response, 403, { error: "Requests must come from this workspace origin." });
      return;
    }
    if (bootstrap) {
      sendJson(response, 200, {
        root: repositoryRoot,
        label: repositoryRoot.split(sep).filter(Boolean).at(-1) ?? repositoryRoot,
        token,
        instanceId,
        capabilities: ["runEventsV1", "requestLookupV1"],
      });
      return;
    }
    const receivedToken = request.headers["x-monoatlas-token"];
    if (!equalToken(token, typeof receivedToken === "string" ? receivedToken : undefined)) {
      sendJson(response, 403, { error: "The workspace session token is missing or invalid." });
      return;
    }
    if (url.pathname === "/api/runs" && request.method === "POST") {
      void readJsonBody(request).then(async (body) => {
        const requestBody = typeof body === "object" && body !== null && !Array.isArray(body)
          ? body as Record<string, unknown> : {};
        if (Object.keys(requestBody).some((key) => !["args", "stdin", "requestId"].includes(key))) {
          sendJson(response, 400, { error: "Unexpected command parameter." });
          return;
        }
        const args = requestBody.args;
        if (!validArgs(args)) {
          sendJson(response, 400, { error: "args must contain 1–128 strings of at most 16384 characters." });
          return;
        }
        const stdin = requestBody.stdin;
        const requestId = requestBody.requestId;
        if (requestId !== undefined && !validRequestId(requestId)) {
          sendJson(response, 400, { error: "requestId must be a UUID v4." });
          return;
        }
        const designFlag = args.indexOf("--design");
        const readsDesign = args[0] === "seed" && designFlag !== -1 && args[designFlag + 1] === "-";
        if (readsDesign && (typeof stdin !== "string" || !stdin.trim())) {
          sendJson(response, 400, { error: "Choose or paste a design for seed --design -." });
          return;
        }
        if (stdin !== undefined && (!readsDesign || typeof stdin !== "string")) {
          sendJson(response, 400, { error: "Standard input is supported for seed --design -." });
          return;
        }
        if (typeof stdin === "string" && Buffer.byteLength(stdin) > MAX_DESIGN_BYTES) {
          sendJson(response, 413, { error: "The seed design exceeds the 4 MiB limit." });
          return;
        }
        try {
          const run = await runs.create(args, stdin, requestId?.toLowerCase());
          sendJson(response, 202, { id: run.id, state: run.state, startedAt: run.startedAt });
        } catch (error) {
          const full = error instanceof Error ? error.message : String(error);
          sendJson(response, error instanceof RequestConflictError ? 409 : full.includes("queue is full") ? 429 : 503, { error: full });
        }
      }).catch((error: unknown) => {
        const status = error instanceof RangeError ? 413 : 400;
        sendJson(response, status, { error: error instanceof Error ? error.message : "Invalid request body." });
      });
      return;
    }

    const requestMatch = /^\/api\/run-requests\/([^/]+)$/.exec(url.pathname);
    if (requestMatch && request.method === "GET") {
      if (!validRequestId(requestMatch[1])) {
        sendJson(response, 400, { error: "requestId must be a UUID v4." });
        return;
      }
      const lookup = runs.lookup(requestMatch[1].toLowerCase());
      if (lookup === undefined) {
        sendJson(response, 404, { error: "Run request not found." });
      } else if (lookup === "pending") {
        sendJson(response, 202, { state: "pending" });
      } else {
        sendJson(response, 200, { id: lookup.id, state: lookup.state, startedAt: lookup.startedAt });
      }
      return;
    }

    const runRoute = runIdFrom(url.pathname);
    if (!runRoute) {
      sendJson(response, 404, { error: "Unknown API route." });
      return;
    }
    const run = runs.get(runRoute.id);
    if (!run) {
      sendJson(response, 404, { error: "Run not found." });
      return;
    }
    if (runRoute.output && request.method === "GET") {
      const stream = url.searchParams.get("stream");
      if (stream !== "stdout" && stream !== "stderr") {
        sendJson(response, 400, { error: "stream must be stdout or stderr." });
        return;
      }
      void run.settled.then(() => sendRunOutput(response, run, stream));
      return;
    }
    if (runRoute.events && request.method === "GET") {
      const after = decimalParameter(url, "after", 0);
      const limit = decimalParameter(url, "limit", 100);
      if (after === undefined || limit === undefined || limit < 1 || limit > 500) {
        sendJson(response, 400, { error: "after must be a decimal safe integer and limit must be from 1 to 500." });
        return;
      }
      try {
        sendJson(response, 200, run.events.page(after, limit));
      } catch (error) {
        sendJson(response, error instanceof RangeError ? 400 : 500, { error: error instanceof Error ? error.message : "Unable to read run events." });
      }
      return;
    }
    if (!runRoute.output && !runRoute.events && request.method === "GET") {
      const etag = `"${run.id}:${run.statusRevision}"`;
      if (matchesIfNoneMatch(request.headers["if-none-match"], etag)) {
        response.writeHead(304, { etag, "cache-control": "no-store" });
        response.end();
      } else {
        sendJson(response, 200, runs.summary(run), { etag });
      }
      return;
    }
    if (!runRoute.output && !runRoute.events && request.method === "DELETE") {
      runs.cancel(run);
      sendJson(response, 202, { id: run.id, state: run.state });
      return;
    }
    sendJson(response, 405, { error: "Method not allowed." });
  });

  try {
    await new Promise<void>((resolvePromise, rejectPromise) => {
      server.once("error", rejectPromise);
      server.listen(port, host, () => {
        server.removeListener("error", rejectPromise);
        resolvePromise();
      });
    });
  } catch (error) {
    await runs.close();
    throw error;
  }

  const address = (): { host: string; port: number } => {
    const value = server.address();
    if (!value || typeof value === "string") throw new Error("Workspace server is not listening on a TCP socket.");
    return { host: value.address, port: value.port };
  };

  return {
    server,
    token,
    address,
    async close() {
      const serverClosed = new Promise<void>((resolvePromise, rejectPromise) => {
        server.close((error) => error ? rejectPromise(error) : resolvePromise());
      });
      await Promise.all([serverClosed, runs.close()]);
    },
  };
}
