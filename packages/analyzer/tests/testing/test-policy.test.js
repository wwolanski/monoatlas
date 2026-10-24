import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  classifyTestFile,
  effectiveTestRoots,
  testFilePatterns,
} from "@/infrastructure/repository/test-policy.js";
import { fixturePath } from "@tests/support/fixture-path.js";

const root = fixturePath("eslint-rules", "reference-policies");
const settings = {
  root,
  paths: {
    source: "src",
    features: "src/features",
    tests: "tests",
  },
  testing: {
    roots: [{ path: "tests", ownership: "mirrored" }],
  },
};
const file = (...parts) => path.join(root, ...parts);

describe("test policy", () => {
  it("classifies colocated, mirrored, and external conventions", () => {
    expect(
      classifyTestFile(
        file("src", "features", "canvas", "components", "Toolbar.test.tsx"),
        settings,
      ),
    ).toMatchObject({ kind: "module", feature: { name: "canvas" } });
    expect(
      classifyTestFile(file("tests", "canvas", "unit.test.ts"), settings),
    ).toMatchObject({ kind: "module", feature: { name: "canvas" } });
    expect(
      classifyTestFile(file("tests", "integration", "flow.test.ts"), settings),
    ).toMatchObject({ kind: "external" });
    expect(
      classifyTestFile(file("tests", "unknown", "unit.test.ts"), settings),
    ).toMatchObject({ kind: "external" });
  });

  it("lets explicit external patterns override colocated ownership", () => {
    expect(
      classifyTestFile(
        file(
          "src",
          "features",
          "canvas",
          "contract",
          "public-api.test.ts",
        ),
        settings,
      ),
    ).toMatchObject({ kind: "external" });
  });

  it("marks support files without granting foreign-module ownership", () => {
    expect(
      classifyTestFile(
        file("tests", "canvas", "fixtures", "builder.ts"),
        settings,
      ),
    ).toMatchObject({
      kind: "module",
      support: true,
      feature: { name: "canvas" },
    });
    expect(
      classifyTestFile(file("tests", "fixtures", "builder.ts"), settings),
    ).toMatchObject({ kind: "external", support: true });
  });

  it("keeps legacy paths.tests as an external root", () => {
    expect(effectiveTestRoots({ tests: "qa" }, {})).toEqual([
      { path: "qa", ownership: "external" },
    ]);
    expect(testFilePatterns({ tests: "qa" }, {})).toContain(
      "qa/**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}",
    );
  });

  it("uses the longest matching root for mixed test layouts", () => {
    const mixed = {
      ...settings,
      testing: {
        roots: [
          { path: "tests", ownership: "external" },
          { path: "tests/unit", ownership: "mirrored" },
        ],
        externalPatterns: [],
      },
    };

    expect(
      classifyTestFile(
        file("tests", "unit", "canvas", "frame.test.ts"),
        mixed,
      ),
    ).toMatchObject({ kind: "module", feature: { name: "canvas" } });
    expect(
      classifyTestFile(file("tests", "canvas", "frame.test.ts"), mixed),
    ).toMatchObject({ kind: "external" });
  });
});
