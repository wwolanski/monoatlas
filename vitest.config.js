import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@web/": fileURLToPath(new URL("./src/web/", import.meta.url)),
      "@/": fileURLToPath(new URL("./src/", import.meta.url)),
      "@tests/": fileURLToPath(new URL("./tests/", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.{js,ts}"],
  },
});
