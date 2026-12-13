/*
 * @scenario-id monoatlas-analyzer-config-validate-layout
 * @targets package:analyzer
 * @scenario accepts a declared root application and disabled optional tools
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: accepts a declared root application and disabled optional tools
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { validateRepositoryLayout } from "#src/features/configuration/infrastructure/files/validate-layout.js";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-layout-"));
  roots.push(root);
  return root;
}

const clientTesting = { runner: "vitest", layout: "mirrored", environment: "jsdom", coverage: "v8" };

function config(root: string, {
  applicationRoot = ".",
  featureNames = [],
  testing = { client: null, roots: [] },
  typescript = { manifest: [], projects: [], lintProject: null },
  tools = {
    eslint: { enabled: false },
    typecheck: { enabled: false, projects: [] },
    knip: { enabled: false, config: null, directory: null, project: null },
  },
}: {
  applicationRoot?: string; featureNames?: string[];
  testing?: { client: typeof clientTesting | null; roots: string[] };
  typescript?: { manifest: string[]; projects: string[]; lintProject: string | null };
  tools?: { output?: { format: string }; eslint: { enabled: boolean; maxOldSpaceSizeMb?: number }; typecheck: { enabled: boolean; projects: string[] };
    knip: { enabled: boolean; config: string | null; directory: string | null; project: string | null } };
} = {}) {
  return {
    ...explicitFixtureConfig({ applicationRoot, featureNames, testing, typescript, tools }),
    root,
  };
}

describe("repository layout validation", () => {
  it("accepts a declared root application and disabled optional tools", () => {
    const root = createRoot();
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "root-app" }));
    fs.mkdirSync(path.join(root, "src/features"), { recursive: true });

    expect(validateRepositoryLayout(config(root), { command: "check" })).toEqual([]);
  });

  it("validates the selected application's test path when Vitest is declared", () => {
    const root = createRoot();
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "root-app" }));
    fs.mkdirSync(path.join(root, "src/features"), { recursive: true });

    const issues = validateRepositoryLayout(config(root, {
      testing: { client: clientTesting, roots: [] },
    }), { command: "lint" });

    expect(issues.map(({ field }) => field)).toEqual(["applications.client.tests"]);
  });

  it("reports every missing active owner and tool input before a provider starts", () => {
    const root = createRoot();
    const issues = validateRepositoryLayout(config(root, {
      applicationRoot: "client",
      featureNames: ["orders"],
      testing: { client: clientTesting, roots: [] },
      typescript: {
        manifest: [],
        lintProject: "client/tsconfig.eslint.json",
        projects: ["client/tsconfig.json"],
      },
      tools: {
        eslint: { enabled: true, maxOldSpaceSizeMb: 1536 },
        typecheck: { enabled: true, projects: ["client/tsconfig.json"] },
        knip: { enabled: true, config: ".monoatlas/knip.json", directory: null, project: ".monoatlas/tsconfig.json" },
        output: { format: "text" },
      },
    }), { command: "check" });

    expect(issues.map(({ field }) => field)).toEqual([
      "workspaces.client.root",
      "workspaces.client.manifest",
      "applications.client.source",
      "applications.client.units",
      "applications.client.tests",
      "tooling.typescript.lintProject",
      "tooling.typescript.projects.0",
      "tooling.tools.typecheck.projects.0",
      "tooling.tools.knip.config",
      "tooling.tools.knip.project",
    ]);
    expect(issues[2].message).toContain("/client/src");
  });
});
