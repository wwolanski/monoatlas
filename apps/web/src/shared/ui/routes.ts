import { workspaceRoutes } from "@monoatlas/workspace-routes";

// Static hosts serve the HTML files directly, without the workspace middleware.
const base = import.meta.env.BASE_URL;
export const webRoutes = base === "/" ? workspaceRoutes : {
  structure: base + "structure.html",
  rules: base + "index.html",
  operations: base + "operations.html",
};
