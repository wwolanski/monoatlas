export const workspaceRoutes = {
  structure: "/structure",
  rules: "/rules",
  operations: "/operations",
} as const;

const pages = [
  { path: workspaceRoutes.structure, html: "/structure.html" },
  { path: workspaceRoutes.rules, html: "/index.html" },
  { path: workspaceRoutes.operations, html: "/operations.html" },
];

type WorkspacePage =
  | { kind: "document"; url: string }
  | { kind: "redirect"; url: string; status: 302 | 308 };

/** Match web document URLs for the Vite and local workspace hosts. */
export function resolveWorkspacePage(url: string, home: "structure" | "operations"): WorkspacePage | undefined {
  const queryStart = url.indexOf("?");
  const path = queryStart < 0 ? url : url.slice(0, queryStart);
  const search = queryStart < 0 ? "" : url.slice(queryStart);
  const homeRoute = home === "structure" && search ? "rules" : home;
  const page = path === "/" ? pages.find((entry) => entry.path === workspaceRoutes[homeRoute])
    : pages.find((entry) => path === entry.path || path === entry.html || path === entry.path + "/");
  if (!page) return undefined;
  if (path === page.path) {
    return { kind: "document", url: page.html + search };
  }
  return { kind: "redirect", url: page.path + search, status: path === "/" ? 302 : 308 };
}
