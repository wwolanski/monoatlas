import { loadBrowserOperationCatalog } from "@monoatlas/cli/operations";
import { resolveWorkspacePage } from "@monoatlas/workspace-routes";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Connect } from "vite";

const { version } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };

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
  appType: "mpa",
  define: { __MONOATLAS_VERSION__: JSON.stringify(version), __MONOATLAS_OPERATION_CATALOG__: JSON.stringify(await loadBrowserOperationCatalog()) },
  plugins: [{
    name: "explorer-pages",
    configureServer(server) { server.middlewares.use(pages); },
    configurePreviewServer(server) { server.middlewares.use(pages); },
  }],
  resolve: { alias: { "@explorer": fileURLToPath(new URL("./src", import.meta.url)) } },
  esbuild: { jsx: "automatic" },
  server: { port: 5577, watch: { usePolling: true, interval: 500 } },
  build: {
    outDir: "../../dist/explorer",
    emptyOutDir: true,
    rollupOptions: {
      input: ["index.html", "structure.html", "operations.html"].map((file) => fileURLToPath(new URL(file, import.meta.url))),
      output: {
        manualChunks(id) {
          if (id.includes("/node_modules/@iconify-icons/")) return "structure-icons";
          if (id.includes("/node_modules/framer-motion/") || id.includes("/node_modules/motion")) return "motion";
          if (id.includes("/node_modules/react-dom/") || id.includes("/node_modules/react/") || id.includes("/node_modules/scheduler/")) return "react-runtime";
          if (id.includes("/node_modules/")) return "ui-runtime";
          if (id.includes("/packages/analyzer/src/features/seed/infrastructure/adapters/out/generation/")) return "seed-generation";
          if (id.endsWith("/features/architecture/domain/decision-catalog.json")) return "decision-catalog";
          if (id.includes("/packages/analyzer/src/features/architecture/domain/")) return "architecture";
          if (id.includes("/packages/analyzer/src/features/rules/domain/registry/")) return "rule-registry";
        },
      },
      onwarn(warning, warn) {
        if (warning.code === "MODULE_LEVEL_DIRECTIVE" && warning.message.includes('"use client"')) return;
        warn(warning);
      },
    },
  },
});
