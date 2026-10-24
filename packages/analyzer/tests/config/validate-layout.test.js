import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { validateRepositoryLayout } from "@/infrastructure/configuration/validate-layout.js";

const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-layout-"));
  roots.push(root);
  return root;
}

function config(root, overrides = {}) {
  return {
    root,
    paths: {
      source: "src",
      features: null,
      packages: null,
      tests: null,
      tsconfig: "tsconfig.json",
      ...overrides.paths,
    },
    tools: {
      eslint: { enabled: true },
      typecheck: { enabled: true, project: "tsconfig.json" },
      knip: { enabled: false, config: ".repoatlas/knip.json", directory: null },
      output: { format: "text" },
      ...overrides.tools,
    },
    testing: overrides.testing ?? { roots: [] },
  };
}

describe("repository layout validation", () => {
  it("accepts a root source path and disabled optional scopes", () => {
    const root = createRoot();
    fs.mkdirSync(path.join(root, "src"));
    fs.writeFileSync(path.join(root, "tsconfig.json"), "{}");

    expect(
      validateRepositoryLayout(
        config(root, {
          paths: { source: "." },
        }),
        { command: "check" },
      ),
    ).toEqual([]);
  });

  it("validates every configured test root used by lint", () => {
    const root = createRoot();
    fs.mkdirSync(path.join(root, "src"));
    fs.writeFileSync(path.join(root, "tsconfig.json"), "{}");

    const issues = validateRepositoryLayout(
      config(root, {
        testing: {
          roots: [
            { path: "tests/unit", ownership: "mirrored" },
            { path: "e2e", ownership: "external" },
          ],
        },
        tools: { typecheck: { enabled: false, project: "tsconfig.json" } },
      }),
      { command: "lint" },
    );

    expect(issues.map((issue) => issue.field)).toEqual([
      "testing.roots[0].path",
      "testing.roots[1].path",
    ]);
  });

  it("reports every missing active path before a provider starts", () => {
    const root = createRoot();
    const issues = validateRepositoryLayout(
      config(root, {
        paths: {
          source: "client/src",
          features: "client/src/features",
          packages: "packages",
          tests: "tests",
          tsconfig: "client/tsconfig.json",
        },
        tools: {
          typecheck: { enabled: true, project: "client/tsconfig.json" },
          knip: { enabled: true, config: ".repoatlas/knip.json" },
        },
      }),
      { command: "check" },
    );

    expect(issues.map((issue) => issue.field)).toEqual([
      "paths.source",
      "paths.features",
      "paths.packages",
      "paths.tests",
      "paths.tsconfig",
      "tools.typecheck.project",
      "tools.knip.config",
    ]);
    expect(issues[0].message).toContain("/client/src");
  });
});
