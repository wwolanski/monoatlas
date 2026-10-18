import { defineConfig } from "vite";

export default defineConfig({
  server: {
    open: "/src/web/",
    port: Number(process.env.REPOATLAS_WEB_PORT ?? 5555),
  },
});
