import { describe, expect, it } from "vitest";
import { minimatch } from "minimatch";
import { matchesPathGlob } from "../../../../src/domain/configuration/path-glob.js";
import { isIgnoredPath } from "../../../../src/domain/configuration/ignored-path.js";

const paths = ["", ".", "src", "src/", "src/index.ts", "src/.hidden.ts", "src/.cache/a.ts",
  "src/features/orders/ui/view.tsx", "src/features/orders/test/view.test.tsx",
  ".repoatlas/config.yaml", "packages/core/src/index.ts", "packages/.internal/types.d.ts",
  "generated/schema.ts", "literal[1].ts", "a//b.ts", "src/../index.ts"];
const patterns = ["", "#comment", "**", "**/*", "**/*.ts", "**/*.{ts,tsx}", "src/**",
  "src/", "src", "**/.cache/**", "**/test/**", "packages/{core,ui}/**", "!(src)/**",
  "!src/**", "!!src/**", "src/**/+(view|index).{ts,tsx}", "**/[a-z]*.ts", "literal\\[1\\].ts"];

describe("compiled repository path globs", () => {
  it("preserves minimatch semantics for repeated paths and patterns", () => {
    for (const pattern of patterns) {
      for (const filename of paths) {
        expect(matchesPathGlob(filename, pattern), `${filename} against ${pattern}`)
          .toBe(minimatch(filename, pattern, { dot: true }));
      }
    }
  });

  it("preserves ignore decisions for ancestors and directory probes", () => {
    for (const pattern of patterns) {
      for (const filename of paths) {
        const parts = filename.split("/");
        const expected = parts.some((_, index) => {
          const ancestor = parts.slice(0, index + 1).join("/");
          return minimatch(ancestor, pattern, { dot: true }) ||
            minimatch(`${ancestor}/__repoatlas_ignore_probe__`, pattern, { dot: true });
        });
        expect(isIgnoredPath(filename, [pattern]), `${filename} ignored by ${pattern}`).toBe(expected);
      }
    }
  });

  it("observes changed ignore declarations across owners and repeated calls", () => {
    const ignores = ["src/generated/**"];
    expect(isIgnoredPath("src/generated/model.ts", ignores)).toBe(true);
    ignores[0] = "test/**";
    expect(isIgnoredPath("src/generated/model.ts", ignores)).toBe(false);
    expect(isIgnoredPath("src/generated/model.ts", ["src/generated/**"])).toBe(true);
    expect(isIgnoredPath("src/generated/model.ts", [])).toBe(false);
  });

  it("keeps matching correctly after many configurations replace cached patterns", () => {
    for (let index = 0; index < 1024; index += 1) {
      expect(matchesPathGlob(`owner-${index}/.hidden.ts`, `owner-${index}/**/*.ts`)).toBe(true);
    }
    expect(matchesPathGlob("src/.hidden.ts", "src/**/*.ts")).toBe(true);
    expect(matchesPathGlob("test/.hidden.ts", "src/**/*.ts")).toBe(false);
  });
});
