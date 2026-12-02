import type { IncomingMessage, ServerResponse } from "node:http";

import { workspaceRoutes } from "../src/shared/lib/workspace-routes.ts";

const pages = [
  { path: workspaceRoutes.structure, html: "/structure.html" },
  { path: workspaceRoutes.rules, html: "/index.html" },
  { path: workspaceRoutes.operations, html: "/operations.html" },
];

/** Resolve document requests before serving static assets in Vite or the local workspace. */
export function routeWorkspacePage(request: IncomingMessage, response: ServerResponse, home: "structure" | "operations"): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const url = request.url ?? "/";
  const queryStart = url.indexOf("?");
  const path = queryStart < 0 ? url : url.slice(0, queryStart);
  const search = queryStart < 0 ? "" : url.slice(queryStart);
  const homeRoute = home === "structure" && search ? "rules" : home;
  const page = path === "/" ? pages.find((entry) => entry.path === workspaceRoutes[homeRoute])
    : pages.find((entry) => path === entry.path || path === entry.html || path === entry.path + "/");
  if (!page) return false;
  if (path === page.path) {
    request.url = page.html + search;
    return false;
  }
  response.writeHead(path === "/" ? 302 : 308, { location: page.path + search });
  response.end();
  return true;
}
