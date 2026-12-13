import path from "node:path";

import { describe, expect, it } from "vitest";

import { lintProjectIndex } from "#src/features/analysis/infrastructure/eslint/lint-project-index.js";

describe("owner TypeScript projects for lint", () => {
  const root = path.resolve("fixture");
  const source = { path: "client/tsconfig.source.json", fileNames: ["client/feature.mts"] };
  const broad = { path: "client/tsconfig.json", fileNames: ["client/feature.mts", "client/other.ts"] };
  const tooling = {
    typescript: { projects: [source.path] },
    tools: { typecheck: { projects: [path.resolve(root, broad.path), source.path] } },
  };

  it("uses the source project for overlaps and a typecheck-only project for remaining files in either order", () => {
    for (const projects of [[source, broad], [broad, source]]) {
      const index = lintProjectIndex(root, projects, tooling);
      expect(index.get(path.resolve(root, "client/feature.mts"))).toBe(source);
      expect(index.get(path.resolve(root, "client/other.ts"))).toBe(broad);
      expect(index.has(path.resolve(root, "client/absent.ts"))).toBe(false);
    }
  });

  it("leaves overlapping source projects ambiguous even with a unique fallback", () => {
    const second = { ...source, path: "client/tsconfig.second.json" };
    const index = lintProjectIndex(root, [broad, source, second], {
      ...tooling, typescript: { projects: [source.path, second.path] },
    });
    expect(index.get(path.resolve(root, "client/feature.mts"))).toBeNull();
  });

  it("leaves overlapping typecheck-only projects ambiguous outside the source project", () => {
    const second = { ...broad, path: "client/tsconfig.second.json" };
    const index = lintProjectIndex(root, [broad, second, source], {
      ...tooling, tools: { typecheck: { projects: [broad.path, second.path] } },
    });
    expect(index.get(path.resolve(root, "client/feature.mts"))).toBe(source);
    expect(index.get(path.resolve(root, "client/other.ts"))).toBeNull();
  });
});
