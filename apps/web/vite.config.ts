import { fileURLToPath } from "node:url";
import { defineConfig, type Connect } from "vite";
import { loadBrowserOperationCatalog } from "@repoatlas/cli/operations";

import { routeWorkspacePage } from "./server/workspace-routes.ts";

const workspaceRoutes: Connect.NextHandleFunction = (request, response, next) => {
  if (!routeWorkspacePage(request, response, "rules")) next();
};

const browserOperationCatalog = JSON.stringify(await loadBrowserOperationCatalog());

export default defineConfig({
  appType: "mpa",
  plugins: [{
    name: "repoatlas-workspace-routes",
    configureServer(server) { server.middlewares.use(workspaceRoutes); },
    configurePreviewServer(server) { server.middlewares.use(workspaceRoutes); },
  }],
  define: { __REPOATLAS_OPERATION_CATALOG__: browserOperationCatalog },
  root: fileURLToPath(new URL(".", import.meta.url)),
  resolve: {
    alias: {
      "@web": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  esbuild: { jsx: "automatic" },
  build: {
    outDir: "../../dist/web",
    emptyOutDir: true,
    rollupOptions: {
      onwarn(warning, warn) {
        if (warning.code === "MODULE_LEVEL_DIRECTIVE" && warning.message.includes('"use client"')) return;
        warn(warning);
      },
      input: {
        rules: fileURLToPath(new URL("./index.html", import.meta.url)),
        structure: fileURLToPath(new URL("./structure.html", import.meta.url)),
        operations: fileURLToPath(new URL("./operations.html", import.meta.url)),
      },
    },
  },
  server: {
    open: false,
    port: Number(process.env.REPOATLAS_WEB_PORT ?? 5555),
  },
});
