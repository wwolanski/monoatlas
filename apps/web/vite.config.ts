import { loadBrowserOperationCatalog } from "@monoatlas/cli/operations";
import { resolveWorkspacePage } from "@monoatlas/workspace-routes";
import { fileURLToPath } from "node:url";
import { defineConfig, type Connect } from "vite";

const pages: Connect.NextHandleFunction = (request, response, next) => {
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

export default defineConfig({
  base: process.env.MONOATLAS_PAGES_BASE ?? "/",
  appType: "mpa",
  define: { __MONOATLAS_VERSION__: JSON.stringify(process.env.MONOATLAS_VERSION ?? ""), __MONOATLAS_OPERATION_CATALOG__: JSON.stringify(await loadBrowserOperationCatalog()) },
  plugins: [{
    name: "explorer-pages",
    configureServer(server) { server.middlewares.use(pages); },
    configurePreviewServer(server) { server.middlewares.use(pages); },
  }],
  resolve: { alias: { "@web": fileURLToPath(new URL("./src", import.meta.url)) } },
  esbuild: { jsx: "automatic" },
  server: { port: 5577, watch: { usePolling: true, interval: 500 } },
  build: {
    outDir: "../../dist/web",
    emptyOutDir: true,
    rollupOptions: {
      input: ["index.html", "structure.html", "operations.html"].map((file) => fileURLToPath(new URL(file, import.meta.url))),
      output: {
        manualChunks(id) {
          if (id.includes("/node_modules/@iconify-icons/")) return "structure-icons";
          if (id.includes("/node_modules/framer-motion/") || id.includes("/node_modules/motion")) return "motion";
          if (id.includes("/node_modules/react-dom/") || id.includes("/node_modules/react/") || id.includes("/node_modules/scheduler/")) return "react-runtime";
          if (id.includes("/node_modules/")) return "ui-runtime";
          if (id.includes("/packages/analyzer/dist/features/seed/infrastructure/generation/")) return "seed-generation";
          if (id.endsWith("/features/architecture/domain/decision-catalog.json")) return "decision-catalog";
          if (id.includes("/packages/analyzer/dist/features/architecture/domain/")) return "architecture";
          if (id.includes("/packages/analyzer/dist/features/rules/domain/registry/")) return "rule-registry";
        },
      },
      onwarn(warning, warn) {
        if (warning.code === "MODULE_LEVEL_DIRECTIVE" && warning.message.includes('"use client"')) return;
        warn(warning);
      },
    },
  },
});
