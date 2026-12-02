import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { loadBrowserOperationCatalog } from "@repoatlas/cli/operations";

const browserOperationCatalog = JSON.stringify(await loadBrowserOperationCatalog());

export default defineConfig({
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
