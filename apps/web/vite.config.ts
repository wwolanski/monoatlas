import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Connect } from "vite";
import { loadBrowserOperationCatalog } from "@monoatlas/cli/operations";
import { resolveWorkspacePage } from "@monoatlas/workspace-routes";

const workspaceRoutes: Connect.NextHandleFunction = (request, response, next) => {
  if (request.method === "GET" || request.method === "HEAD") {
    const page = resolveWorkspacePage(request.url ?? "/", "structure");
    if (page?.kind === "redirect") {
      response.writeHead(page.status, { location: page.url });
      response.end();
      return;
    }
    if (page) request.url = page.url;
  }
  next();
};

const browserOperationCatalog = JSON.stringify(await loadBrowserOperationCatalog());
const { version: productVersion } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  appType: "mpa",
  plugins: [{
    name: "workspace-loading-head",
    transformIndexHtml(html) {
      // Inline the critical layout so the first frame does not depend on the app stylesheet.
      const head = readFileSync(new URL("./workspace-loading-head.html", import.meta.url), "utf8");
      return html.replace("<!-- workspace-loading-head -->", head);
    },
  }, {
    name: "monoatlas-workspace-routes",
    configureServer(server) { server.middlewares.use(workspaceRoutes); },
    configurePreviewServer(server) { server.middlewares.use(workspaceRoutes); },
  }],
  define: {
    __MONOATLAS_OPERATION_CATALOG__: browserOperationCatalog,
    __MONOATLAS_VERSION__: JSON.stringify(productVersion),
  },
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
    port: Number(process.env.MONOATLAS_WEB_PORT ?? 5555),
    // On Linux, linked workspace sources share the user's inotify quota with the editor.
    watch: process.platform === "linux" ? { usePolling: true, interval: 500 } : undefined,
  },
});
