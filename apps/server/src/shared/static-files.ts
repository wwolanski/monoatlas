import { createReadStream } from "node:fs";
import { promises as fs } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";

import { resolveWorkspacePage } from "@repoatlas/workspace-routes";

export function sendText(response: ServerResponse, status: number, text: string): void {
  response.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "content-length": Buffer.byteLength(text),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end(text);
}

function requestHost(request: IncomingMessage): string | undefined {
  const host = request.headers.host;
  if (!host) return undefined;
  try {
    return new URL(`http://${host}`).host;
  } catch {
    return undefined;
  }
}

function isLoopbackHost(host: string | undefined): boolean {
  if (!host) return false;
  try {
    const parsed = new URL(`http://${host}`);
    return parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]";
  } catch {
    return false;
  }
}

export function requestAuthority(request: IncomingMessage, expectedHost: string, expectedPort: number): string | undefined {
  const host = requestHost(request);
  if (!host) return undefined;
  const parsed = new URL(`http://${host}`);
  const port = parsed.port ? Number(parsed.port) : 80;
  if (port !== expectedPort || parsed.hostname !== expectedHost || !isLoopbackHost(host)) return undefined;
  return host;
}

export function writeSecurityHeaders(response: ServerResponse): void {
  response.setHeader("x-content-type-options", "nosniff");
  response.setHeader("referrer-policy", "no-referrer");
  response.setHeader("content-security-policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
}

function contentType(filename: string): string {
  return ({
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".ico": "image/x-icon",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".txt": "text/plain; charset=utf-8",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
  } as Record<string, string>)[extname(filename).toLowerCase()] ?? "application/octet-stream";
}

export async function serveStatic(request: IncomingMessage, response: ServerResponse, staticRoot: string): Promise<void> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    sendText(response, 405, "Method not allowed.");
    return;
  }
  const page = resolveWorkspacePage(request.url ?? "/", "operations");
  if (page?.kind === "redirect") {
    response.writeHead(page.status, { location: page.url });
    response.end();
    return;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(page?.url ?? request.url ?? "/", "http://localhost").pathname);
  } catch {
    sendText(response, 400, "Invalid URL path.");
    return;
  }
  if (pathname.includes("\0") || pathname.includes("\\")) {
    sendText(response, 400, "Invalid URL path.");
    return;
  }
  const relativePath = pathname.slice(1);
  const filename = resolve(staticRoot, relativePath);
  if (filename !== staticRoot && !filename.startsWith(`${staticRoot}${sep}`)) {
    sendText(response, 404, "Not found.");
    return;
  }
  try {
    const realFilename = await fs.realpath(filename);
    if (realFilename !== staticRoot && !realFilename.startsWith(`${staticRoot}${sep}`)) {
      sendText(response, 404, "Not found.");
      return;
    }
    const file = await fs.stat(realFilename);
    if (!file.isFile()) {
      sendText(response, 404, "Not found.");
      return;
    }
    writeSecurityHeaders(response);
    response.writeHead(200, {
      "content-type": contentType(realFilename),
      "content-length": file.size,
      "cache-control": extname(realFilename) === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
    });
    if (request.method === "HEAD") response.end();
    else {
      const source = createReadStream(realFilename);
      source.on("error", () => response.destroy());
      response.on("close", () => source.destroy());
      source.pipe(response);
    }
  } catch {
    sendText(response, 404, "Not found.");
  }
}
