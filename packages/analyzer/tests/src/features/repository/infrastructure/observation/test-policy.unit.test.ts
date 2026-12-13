import path from "node:path";

import { describe, expect, it } from "vitest";

import { classifyTestFile, testFilePatterns } from "#src/features/repository/composition/operations/observations.js";
import { effectiveTestRoots } from "#src/features/repository/infrastructure/observation/test-policy.js";
import { fixturePath } from "#tests/support/fixture-path.js";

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
const file = (...parts: string[]) => path.join(root, ...parts);

describe("test policy", () => {
  it("classifies source mirrors independently of the test level", () => {
    expect(
      classifyTestFile(
        file("src", "features", "canvas", "components", "Toolbar.test.tsx"),
        settings,
      ),
    ).toMatchObject({ kind: "module", feature: { name: "canvas" } });
    expect(
      classifyTestFile(file("tests", "src", "features", "canvas", "unit.unit.test.ts"), settings),
    ).toMatchObject({ kind: "module", feature: { name: "canvas" } });
    expect(
      classifyTestFile(file("tests", "integration", "flow.integration.test.ts"), settings),
    ).toMatchObject({ kind: "external" });
    expect(
      classifyTestFile(file("tests", "src", "features", "unknown", "unit.unit.test.ts"), settings),
    ).toMatchObject({ kind: "external" });
  });

  it("keeps a local integration in its source owner's mirror despite external patterns", () => {
    expect(
      classifyTestFile(
        file(
          "tests",
          "src",
          "features",
          "canvas",
          "contract",
          "public-api.integration.test.ts",
        ),
        settings,
      ),
    ).toMatchObject({ kind: "module", feature: { name: "canvas" } });
  });

  it("marks support files without granting foreign-module ownership", () => {
    expect(
      classifyTestFile(
        file("tests", "src", "features", "canvas", "fixtures", "builder.ts"),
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
          { path: "tests/src", ownership: "mirrored" },
        ],
        externalPatterns: [],
      },
    };

    expect(
      classifyTestFile(
        file("tests", "src", "features", "canvas", "frame.unit.test.ts"),
        mixed,
      ),
    ).toMatchObject({ kind: "module", feature: { name: "canvas" } });
    expect(
      classifyTestFile(file("tests", "unit", "canvas", "frame.unit.test.ts"), mixed),
    ).toMatchObject({ kind: "external" });
  });
});
