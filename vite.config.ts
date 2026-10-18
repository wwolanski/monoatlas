import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: { alias: {
    "#src": fileURLToPath(new URL("./src", import.meta.url)),
    "@web": fileURLToPath(new URL("./src/web", import.meta.url)),
  } },
  esbuild: { jsx: "automatic" },
  build: {
    outDir: "dist/web",
    rollupOptions: {
      // Radix also serves React Server Components; this app is a browser SPA.
      onwarn(warning, warn) {
        if (warning.code === "MODULE_LEVEL_DIRECTIVE" && warning.message.includes('"use client"')) return;
        warn(warning);
      },
      input: {
        rules: fileURLToPath(new URL("./src/web/index.html", import.meta.url)),
        structure: fileURLToPath(new URL("./src/web/structure.html", import.meta.url)),
      },
    },
  },
  server: {
    open: "/src/web/",
    port: Number(process.env.REPOATLAS_WEB_PORT ?? 5555),
  },
});
