import { describe, expect, it } from "vitest";

import { createConfig } from "../src/config/create-config.js";

describe("config paths", () => {
  it("supports a root source and omits patterns for disabled optional scopes", () => {
    const config = createConfig({
      config: {
        root: "/repo",
        paths: {
          source: ".",
          features: "features",
          packages: null,
          tests: null,
          tsconfig: "tsconfig.json",
        },
        typescript: {
          manifest: ["features/**/*.ts"],
          defaultProjectFiles: [],
        },
      },
    });
    const filePatterns = config.flatMap((entry) =>
      Array.isArray(entry?.files) ? entry.files : [],
    );

    expect(filePatterns).not.toContain(null);
    expect(filePatterns).toContain("**/*.{js,jsx,ts,tsx}");
    expect(filePatterns).toContain("features/*/index.{ts,tsx,js,jsx}");
    expect(filePatterns).not.toContain("packages/**/*.{js,jsx,ts,tsx}");
    expect(filePatterns).not.toContain("test/**/*.{ts,tsx}");
  });
});

