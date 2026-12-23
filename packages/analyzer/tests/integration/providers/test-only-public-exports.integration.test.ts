/*
 * @scenario-id monoatlas-analyzer-providers-test-only-public-exports
 * @targets package:analyzer
 * @scenario sees a public entrypoint added after an unresolved import without resetting caches
 * @flow Create bounded repository fixtures → run the provider adapter → inspect facts, results, and evidence.
 * @expect The analyzer reports the verified result: sees a public entrypoint added after an unresolved import without resetting caches
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { checkTestOnlyPublicExports } from "#src/features/analysis/composition/operations/test-only-public-exports.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-test-api-"));
  roots.push(root);
  for (const directory of [
    "src/features/alpha",
    "src/features/beta",
    "tests/beta",
    "tests/contracts",
  ]) {
    fs.mkdirSync(path.join(root, directory), { recursive: true });
  }
  fs.writeFileSync(
    path.join(root, "src/features/alpha/index.ts"),
    'export { alphaHelper } from "./internal.js";\n',
  );
  fs.writeFileSync(
    path.join(root, "src/features/alpha/internal.ts"),
    "export const alphaHelper = () => 1;\n",
  );
  fs.writeFileSync(path.join(root, "src/features/beta/index.ts"), "export {};\n");
  return root;
}

function options(root: string, ruleControls = {}) {
  return {
    root,
    paths: {
      source: "src",
      features: "src/features",
      packages: null,
      tests: null,
    },
    testing: { roots: [{ path: "tests", ownership: "mirrored" }] },
    alias: "@",
    ignores: [],
    ruleControls,
  };
}

function writeModuleTest(root: string) {
  fs.writeFileSync(
    path.join(root, "tests/beta/alpha.test.ts"),
    'import { alphaHelper } from "@/features/alpha";\nvoid alphaHelper;\n',
  );
}

describe("TEST-002 test-only public export provider", () => {
  it("does not discover ignored tests when selection is enabled", () => {
    const root = createProject();
    writeModuleTest(root);
    fs.writeFileSync(path.join(root, ".gitignore"), "tests/beta/alpha.test.ts\n");
    expect(checkTestOnlyPublicExports({ ...options(root), respectGitignore: false })).not.toEqual([]);
    expect(checkTestOnlyPublicExports(options(root))).toEqual([]);
  });
  it("sees a public entrypoint added after an unresolved import without resetting caches", () => {
    const root = createProject();
    writeModuleTest(root);
    const entrypoint = path.join(root, "src/features/alpha/index.ts");
    fs.unlinkSync(entrypoint);
    // beta's existing entrypoint ensures the first run resolves consumer imports.
    const input = options(root);
    expect(checkTestOnlyPublicExports(input)).toEqual([]);

    fs.writeFileSync(entrypoint, 'export { alphaHelper } from "./internal.js";\n');
    expect(checkTestOnlyPublicExports(input)).toMatchObject([
      { ruleId: "TEST-002", evidence: { symbol: "alphaHelper" } },
    ]);
  });

  it("follows a changed entrypoint and its removal across standalone runs", () => {
    const root = createProject();
    writeModuleTest(root);
    const input = options(root);
    expect(checkTestOnlyPublicExports(input)).toMatchObject([
      { ruleId: "TEST-002", location: { file: "src/features/alpha/index.ts" } },
    ]);

    const replacement = path.join(root, "src/features/alpha/index.tsx");
    fs.renameSync(path.join(root, "src/features/alpha/index.ts"), replacement);
    expect(checkTestOnlyPublicExports(input)).toMatchObject([
      { ruleId: "TEST-002", location: { file: "src/features/alpha/index.tsx" } },
    ]);
    fs.unlinkSync(replacement);
    expect(checkTestOnlyPublicExports(input)).toEqual([]);
  });

  it("reports a public symbol consumed only by a module-owned test", () => {
    const root = createProject();
    writeModuleTest(root);

    expect(checkTestOnlyPublicExports(options(root))).toMatchObject([
      {
        ruleId: "TEST-002",
        severity: "warning",
        certainty: "static-approximation",
        location: { file: "src/features/alpha/index.ts", line: 1 },
        evidence: {
          symbol: "alphaHelper",
          feature: "alpha",
          moduleTests: ["tests/beta/alpha.test.ts"],
        },
      },
    ]);
  });

  it("does not report unused exports or symbols with a production consumer", () => {
    const root = createProject();
    expect(checkTestOnlyPublicExports(options(root))).toEqual([]);

    writeModuleTest(root);
    fs.writeFileSync(
      path.join(root, "src/features/beta/use-alpha.ts"),
      'import { alphaHelper } from "@/features/alpha";\nvoid alphaHelper;\n',
    );
    expect(checkTestOnlyPublicExports(options(root))).toEqual([]);
  });

  it("treats external contract tests as legitimate public API consumers", () => {
    const root = createProject();
    writeModuleTest(root);
    fs.writeFileSync(
      path.join(root, "tests/contracts/alpha.contract.test.ts"),
      'import { alphaHelper } from "@/features/alpha";\nvoid alphaHelper;\n',
    );

    expect(checkTestOnlyPublicExports(options(root))).toEqual([]);
  });

  it("supports severity, disabling, and entrypoint exceptions", () => {
    const root = createProject();
    writeModuleTest(root);

    expect(
      checkTestOnlyPublicExports(
        options(root, { "TEST-002": { severity: "error" } }),
      )[0].severity,
    ).toBe("error");
    expect(
      checkTestOnlyPublicExports(options(root, { "TEST-002": false })),
    ).toEqual([]);
    expect(
      checkTestOnlyPublicExports(
        options(root, {
          "TEST-002": { exceptions: ["src/features/alpha/index.ts"] },
        }),
      ),
    ).toEqual([]);
  });
});
