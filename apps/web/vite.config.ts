import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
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
      },
    },
  },
  server: {
    open: "/structure.html",
    port: Number(process.env.REPOATLAS_WEB_PORT ?? 5555),
  },
});
