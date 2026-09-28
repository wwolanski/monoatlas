import { createServer } from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(
  fileURLToPath(new URL("../../", import.meta.url)),
);
const webRoot = path.join(repositoryRoot, "src", "web");
const sourceRoot = path.join(repositoryRoot, "src");
const port = Number(process.env.REPOATLAS_WEB_PORT ?? 5555);

const CONTENT_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

function resolveWithin(root, relativePath) {
  const resolvedPath = path.resolve(root, relativePath);
  if (resolvedPath !== root && !resolvedPath.startsWith(`${root}${path.sep}`)) {
    return null;
  }
  return resolvedPath;
}

function resolveRequestPath(requestUrl) {
  const pathname = decodeURIComponent(new URL(requestUrl, "http://localhost").pathname);
  if (pathname === "/") return path.join(webRoot, "index.html");
  if (pathname.startsWith("/registry/")) {
    return resolveWithin(sourceRoot, `registry/${pathname.slice("/registry/".length)}`);
  }
  if (pathname.startsWith("/src/")) {
    return resolveWithin(repositoryRoot, pathname.slice(1));
  }
  return resolveWithin(webRoot, pathname.replace(/^\/+/, ""));
}

const server = createServer(async (request, response) => {
  if (!request.url || !["GET", "HEAD"].includes(request.method)) {
    response.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
    response.end("Method not allowed");
    return;
  }

  const requestedPath = resolveRequestPath(request.url);
  if (!requestedPath) {
    response.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
    response.end("Bad request");
    return;
  }

  try {
    const stats = await fs.stat(requestedPath);
    const filePath = stats.isDirectory()
      ? path.join(requestedPath, "index.html")
      : requestedPath;
    const contents = await fs.readFile(filePath);
    const contentType = CONTENT_TYPES[path.extname(filePath)] ?? "application/octet-stream";
    response.writeHead(200, { "content-type": contentType });
    if (request.method === "HEAD") response.end();
    else response.end(contents);
  } catch {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Not found");
  }
});

server.listen(port, () => {
  console.log(`RepoAtlas registry web: http://localhost:${port}/`);
});
