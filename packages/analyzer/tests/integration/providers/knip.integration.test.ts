/*
 * @scenario-id monoatlas-analyzer-providers-knip
 * @targets package:analyzer
 * @scenario keeps required testing dependencies while reporting unrelated or retired tooling
 * @flow Create bounded repository fixtures → run the provider adapter → inspect facts, results, and evidence.
 * @expect The analyzer reports the verified result: keeps required testing dependencies while reporting unrelated or retired tooling
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";

import { normalizeKnipReport, runKnip } from "#src/features/analysis/composition/operations/knip.js";
import type { ArchitectureInput } from "#src/features/architecture/index.js";
import { materializeRepositoryConfig } from "@monoatlas/analyzer/config";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";


const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createRoot(prefix: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temporaryRoots.push(root);
  return root;
}

const scaffoldSettings = {
  architecture: {},
  paths: { source: "src", features: "src/features", packages: null, tests: null },
};
const queryArchitecture: ArchitectureInput = {
  version: 2,
  features: {
    orders: {
      extensions: { "backend-integration": true, "server-cache": true },
      decisions: { "server-cache-library": "tanstack-query" },
    },
  },
};

function itemName(evidence: unknown) {
  if (!evidence || typeof evidence !== "object" || !("item" in evidence)) return undefined;
  const { item } = evidence;
  return item && typeof item === "object" && "name" in item ? item.name : undefined;
}

function fileIssue(file: string) {
  return { file, files: [{ name: file }] };
}

describe("Knip provider", () => {
  it("keeps required testing dependencies while reporting unrelated or retired tooling", () => {
    const root = createRoot("monoatlas-knip-test-dependencies-");
    const report = { issues: [{ file: "package.json", devDependencies: [
      { name: "@testing-library/user-event" }, { name: "unused-tool" },
    ] }] };
    const settings = { paths: { ...scaffoldSettings.paths, tests: "tests" }, testing: { client: {} } };
    expect(normalizeKnipReport(report, { root, scaffoldSettings: settings }).diagnostics.map((entry) => itemName(entry.evidence))).toEqual(["unused-tool"]);
    expect(normalizeKnipReport(report, { root, scaffoldSettings: { ...settings, testing: {} } }).diagnostics).toHaveLength(2);
    expect(normalizeKnipReport({ issues: [{ ...report.issues[0], file: "packages/other/package.json" }] }, {
      root, scaffoldSettings: settings,
    }).diagnostics).toHaveLength(2);
  });

  it("uses MonoAtlas's own TypeScript project by default", () => {
    const root = createRoot("monoatlas-knip-no-tsconfig-");
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/knip.json"), "{}\n");
    let commandArgs: readonly string[] = [];

    runKnip({
      root,
      config: ".monoatlas/knip.json",
      execute: (_command, args) => {
        commandArgs = args;
        return { status: 0, stdout: '{"issues":[]}', stderr: "" };
      },
    });

    expect(commandArgs).toContain("--tsConfig");
    expect(commandArgs[commandArgs.indexOf("--tsConfig") + 1]).toBe(
      ".monoatlas/tsconfig.json",
    );
  });

  it("lets Knip discover a TypeScript project per workspace in auto mode", () => {
    const root = createRoot("monoatlas-knip-auto-project-");
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/knip.json"), "{}\n");
    let commandArgs: readonly string[] = [];

    runKnip({
      root,
      config: ".monoatlas/knip.json",
      project: "auto",
      execute: (_command, args) => {
        commandArgs = args;
        return { status: 0, stdout: '{"issues":[]}', stderr: "" };
      },
    });

    expect(commandArgs).not.toContain("--tsConfig");
  });

  it("passes an explicit TypeScript project path through to Knip", () => {
    const root = createRoot("monoatlas-knip-explicit-project-");
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/knip.json"), "{}\n");
    let commandArgs: readonly string[] = [];

    runKnip({
      root,
      config: ".monoatlas/knip.json",
      project: "client/tsconfig.json",
      execute: (_command, args) => {
        commandArgs = args;
        return { status: 0, stdout: '{"issues":[]}', stderr: "" };
      },
    });

    expect(commandArgs).toContain("--tsConfig");
    expect(commandArgs[commandArgs.indexOf("--tsConfig") + 1]).toBe(
      "client/tsconfig.json",
    );
  });

  it("can explicitly disable Knip's TypeScript project", () => {
    const root = createRoot("monoatlas-knip-null-project-");
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/knip.json"), "{}\n");
    let commandArgs: readonly string[] = [];

    runKnip({
      root,
      config: ".monoatlas/knip.json",
      project: null,
      execute: (_command, args) => {
        commandArgs = args;
        return { status: 0, stdout: '{"issues":[]}', stderr: "" };
      },
    });

    expect(commandArgs[commandArgs.indexOf("--tsConfig") + 1]).toBe(
      ".monoatlas/.monoatlas-no-tsconfig.json",
    );
  });

  it("passes a monorepo package directory to Knip", () => {
    const root = createRoot("monoatlas-knip-directory-");
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/knip.json"), "{}\n");
    let commandArgs: readonly string[] = [];

    runKnip({
      root,
      config: ".monoatlas/knip.json",
      directory: "client",
      execute: (_command, args) => {
        commandArgs = args;
        return { status: 0, stdout: '{"issues":[]}', stderr: "" };
      },
    });

    expect(commandArgs[commandArgs.indexOf("--directory") + 1]).toBe("client");
  });

  it("uses the supplied repository config and accepts Knip's diagnostics exit code", () => {
    const root = createRoot("monoatlas-knip-supplied-config-");
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/knip.json"), "{}\n");
    const repositoryConfig = {
      architecture: queryArchitecture,
      paths: { source: "src", features: "src/features", packages: null, tests: null },
    };
    const report = {
      issues: [{
        file: "package.json",
        dependencies: [{ name: "@tanstack/query-core" }, { name: "unused-package" }],
      }],
    };

    const result = runKnip({
      root,
      config: ".monoatlas/knip.json",
      project: null,
      repositoryConfig,
      execute: () => ({ status: 1, stdout: JSON.stringify(report), stderr: "" }),
    });

    expect(result).toEqual({
      diagnostics: [expect.objectContaining({
        ruleId: "DEPS-001",
        evidence: { issueType: "dependencies", item: { name: "unused-package" } },
      })],
      scaffoldFiles: [],
    });
  });

  it("rejects invalid JSON even when Knip exits successfully", () => {
    const root = createRoot("monoatlas-knip-invalid-json-");
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/knip.json"), "{}\n");

    expect(() => runKnip({
      root,
      config: ".monoatlas/knip.json",
      execute: () => ({ status: 0, stdout: "not json", stderr: "" }),
    })).toThrow("Knip did not produce a valid JSON report.");
  });

  it.each([
    ["nonzero exit", { status: 2, stdout: '{"issues":[]}', stderr: "Knip crashed" }, /Knip crashed/],
    ["signal termination", { status: null, signal: "SIGTERM", stdout: '{"issues":[]}', stderr: "" }, /^\{\"issues\":\[\]\}$/],
    ["missing exit status", { status: null, stdout: '{"issues":[]}', stderr: "" }, /^\{\"issues\":\[\]\}$/],
  ])("rejects valid JSON after a %s", (_description, processResult, expectedError) => {
    const root = createRoot("monoatlas-knip-process-failure-");
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/knip.json"), "{}\n");

    expect(() => runKnip({
      root,
      config: ".monoatlas/knip.json",
      execute: () => processResult,
    })).toThrow(expectedError);
  });

  it("filters report paths using the configured repository ignores", () => {
    const root = createRoot("monoatlas-knip-ignores-");
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.writeFileSync(path.join(root, ".monoatlas/knip.json"), "{}\n");

    const diagnostics = runKnip({
      root,
      config: ".monoatlas/knip.json",
      ignores: ["src/!(web)/**"],
      execute: () => ({
        status: 0,
        stdout: JSON.stringify({
          issues: [
            {
              file: "src\\config\\unused.js",
              exports: [{ name: "internalExport" }],
            },
            {
              file: "src/web/unused.tsx",
              exports: [{ name: "webExport" }],
            },
          ],
        }),
        stderr: "",
      }),
    });

    expect(diagnostics.diagnostics).toHaveLength(1);
    expect(diagnostics.diagnostics[0]).toMatchObject({
      ruleId: "DEAD-002",
      location: { file: "src/web/unused.tsx" },
    });
  });

  it("maps every supported issue type to its diagnostic metadata", () => {
    const root = createRoot("monoatlas-knip-");
    const expected = {
      files: ["DEAD-001", "project.dead-code.files", "warning"],
      exports: ["DEAD-002", "project.dead-code.exports", "warning"],
      types: ["DEAD-003", "project.dead-code.types", "warning"],
      enumMembers: [
        "DEAD-004",
        "project.dead-code.enum-members",
        "warning",
      ],
      duplicates: ["DEAD-005", "project.exports.duplicates", "warning"],
      dependencies: [
        "DEPS-001",
        "project.dependencies.unused",
        "warning",
      ],
      devDependencies: [
        "DEPS-002",
        "project.dependencies.dev-unused",
        "warning",
      ],
      unlisted: ["DEPS-003", "project.dependencies.unlisted", "error"],
      unresolved: ["DEPS-004", "project.dependencies.unresolved", "error"],
      cycles: ["DEPS-005", "project.dependencies.cycles", "warning"],
    };
    const issueTypes = Object.keys(expected) as (keyof typeof expected)[];
    const report = {
      issues: issueTypes.map((issueType, index) => {
        const item = {
          name: `${issueType}-item`,
          line: index + 1,
          col: index + 2,
        };
        const value = ["duplicates", "cycles"].includes(issueType)
          ? [[item, { ...item, name: `${issueType}-next` }]]
          : [item];
        return { file: "src\\knip-report.ts", [issueType]: value };
      }),
    };

    const { diagnostics } = normalizeKnipReport(report, {
      root,
      version: "6.20.0",
    });

    expect(diagnostics).toHaveLength(issueTypes.length);
    for (const [index, issueType] of issueTypes.entries()) {
      const [ruleId, capability, severity] = expected[issueType];
      expect(diagnostics[index]).toMatchObject({
        ruleId,
        capability,
        severity,
        certainty: "static-approximation",
        provider: { id: "knip", rule: issueType, version: "6.20.0" },
        location: {
          file: "src/knip-report.ts",
          line: index + 1,
          column: index + 2,
        },
      });
    }
  });

  it("retains only runtime dependencies required by an active integration in their owning manifest", () => {
    const root = createRoot("monoatlas-knip-integration-dependencies-");
    const scaffold = {
      architecture: queryArchitecture,
      paths: { source: "src", features: "src/features", packages: null, tests: null },
    };
    const report = {
      issues: [
        {
          file: "package.json",
          dependencies: [
            { name: "@tanstack/query-core" },
            { name: "unrelated-unused-package" },
          ],
          devDependencies: [{ name: "@tanstack/query-core" }],
        },
        {
          file: "packages/unrelated/package.json",
          dependencies: [{ name: "@tanstack/query-core" }],
        },
      ],
    };

    const { diagnostics } = normalizeKnipReport(report, {
      root, scaffoldSettings: scaffold, ruleControls: { "DEPS-008": false },
    });
    expect(diagnostics.map(({ ruleId, evidence }) => [ruleId, itemName(evidence)])).toEqual([
      ["DEPS-001", "unrelated-unused-package"],
      ["DEPS-002", "@tanstack/query-core"],
      ["DEPS-001", "@tanstack/query-core"],
    ]);

    const inactive = normalizeKnipReport({ issues: [{
      file: "package.json",
      dependencies: [{ name: "@tanstack/query-core" }],
    }] }, {
      root,
      scaffoldSettings: { ...scaffold, architecture: { version: 2 } },
    });
    expect(inactive.diagnostics).toHaveLength(1);
    expect(inactive.diagnostics[0]).toMatchObject({ ruleId: "DEPS-001", evidence: { item: { name: "@tanstack/query-core" } } });
  });

  it("uses real Knip output to retain an unused package required by an active integration", () => {
    const root = createRoot("monoatlas-knip-real-integration-dependencies-");
    fs.mkdirSync(path.join(root, ".monoatlas"), { recursive: true });
    fs.mkdirSync(path.join(root, "src/features/orders"), { recursive: true });
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      name: "monoatlas-knip-integration-fixture",
      type: "module",
      dependencies: {
        "@tanstack/query-core": "^5.0.0",
        "unused-package": "1.0.0",
      },
    }));
    fs.writeFileSync(path.join(root, ".monoatlas/knip.json"), JSON.stringify({
      entry: ["src/main.js"],
      project: ["src/**/*.{js,ts}"],
      rules: { dependencies: "warn" },
    }));
    const config = materializeRepositoryConfig(explicitFixtureConfig({
      paths: { source: "src", features: "src/features", packages: null, tests: null },
      architecture: queryArchitecture,
      featureNames: ["orders"],
    }));
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), stringify(config));
    fs.writeFileSync(path.join(root, "src/main.js"), "export {};\n");

    const diagnostics = runKnip({
      root,
      config: ".monoatlas/knip.json",
      project: null,
      repositoryConfig: {
        architecture: queryArchitecture,
        paths: { source: "src", features: "src/features", packages: null, tests: null },
      },
    });
    expect(diagnostics.diagnostics.filter(({ ruleId }) => ruleId === "DEPS-001").map(({ evidence }) => itemName(evidence)))
      .toEqual(["unused-package"]);
  });

  it("respects disabled rules and path exceptions", () => {
    const root = createRoot("monoatlas-knip-controls-");
    const report = {
      issues: [
        {
          file: "src/disabled.ts",
          exports: [{ name: "unusedExport", line: 2, col: 1 }],
        },
        {
          file: "src/legacy.ts",
          dependencies: [{ name: "unusedDependency", line: 3, col: 4 }],
        },
        {
          file: "src/current.ts",
          types: [{ name: "UnusedType", line: 4, col: 5 }],
        },
        {
          file: "src/config/internal.ts",
          exports: [{ name: "InternalExport", line: 5, col: 2 }],
        },
        {
          file: "src/web/current.tsx",
          types: [{ name: "WebType", line: 6, col: 3 }],
        },
      ],
    };

    const { diagnostics } = normalizeKnipReport(report, {
      root,
      ignores: ["src/!(web)/**"],
      ruleControls: {
        "DEAD-002": false,
        "DEPS-001": { exceptions: ["src/legacy.ts"] },
      },
    });

    expect(diagnostics).toHaveLength(2);
    expect(diagnostics[0]).toMatchObject({
      ruleId: "DEAD-003",
      location: { file: "src/current.ts" },
    });
    expect(diagnostics[1]).toMatchObject({
      ruleId: "DEAD-003",
      location: { file: "src/web/current.tsx" },
    });
  });

  it("reports an unused-file scaffold as awaiting implementation only while it is comment-only", () => {
    const root = createRoot("monoatlas-knip-scaffold-");
    fs.mkdirSync(path.join(root, "src/app"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/app/main.ts"), "// Starter composition entry.\n\n");

    const { diagnostics, scaffoldFiles } = normalizeKnipReport(
      { issues: [fileIssue("src/app/main.ts")] },
      { root, scaffoldSettings },
    );

    expect(diagnostics).toHaveLength(0);
    expect(scaffoldFiles).toEqual([
      { file: "src/app/main.ts", status: "awaiting-implementation" },
    ]);

    fs.writeFileSync(path.join(root, "src/app/main.ts"), "export const start = () => {};\n");
    const { diagnostics: afterDiagnostics, scaffoldFiles: afterScaffoldFiles } = normalizeKnipReport(
      { issues: [fileIssue("src/app/main.ts")] },
      { root, scaffoldSettings },
    );
    expect(afterDiagnostics).toHaveLength(1);
    expect(afterDiagnostics[0]).toMatchObject({
      ruleId: "DEAD-001",
      location: { file: "src/app/main.ts" },
    });
    expect(afterScaffoldFiles).toEqual([]);
  });

  it("recognizes a required shared scaffold activated by a feature-local choice", () => {
    const root = createRoot("monoatlas-knip-shared-scaffold-");
    const file = "src/shared/http/client.ts";
    fs.mkdirSync(path.join(root, "src/shared/http"), { recursive: true });
    fs.writeFileSync(path.join(root, file), "// Configure the selected transport.\n");
    const { diagnostics, scaffoldFiles } = normalizeKnipReport({ issues: [fileIssue(file)] }, {
      root, scaffoldSettings: { ...scaffoldSettings, architecture: queryArchitecture,
        scaffolding: { selection: { starters: false, examples: [], excluded: [] } } },
    });
    expect(diagnostics).toHaveLength(0);
    expect(scaffoldFiles).toEqual([{ file, status: "awaiting-implementation" }]);
    fs.writeFileSync(path.join(root, file), "export const unused = true;\n");
    expect(normalizeKnipReport({ issues: [fileIssue(file)] }, {
      root, scaffoldSettings: { ...scaffoldSettings, architecture: queryArchitecture },
    }).diagnostics).toContainEqual(expect.objectContaining({ ruleId: "DEAD-001" }));
  });

  it("leaves empty undeclared files, code, imports, exports, and syntax errors to Knip", () => {
    const root = createRoot("monoatlas-knip-scaffold-content-");
    fs.mkdirSync(path.join(root, "src/app"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/app/main.ts"), "// comment only\n");
    fs.writeFileSync(path.join(root, "src/app/unused.ts"), "  \n// not declared\n");
    fs.writeFileSync(path.join(root, "src/app/import.ts"), 'import "./dep.js";\n');
    fs.writeFileSync(path.join(root, "src/app/export.ts"), "export {};\n");
    fs.writeFileSync(path.join(root, "src/app/invalid.ts"), "const =\n");

    const { diagnostics, scaffoldFiles } = normalizeKnipReport(
      {
        issues: [
          fileIssue("src/app/main.ts"),
          fileIssue("src/app/unused.ts"),
          fileIssue("src/app/import.ts"),
          fileIssue("src/app/export.ts"),
          fileIssue("src/app/invalid.ts"),
        ],
      },
      { root, scaffoldSettings },
    );

    expect(diagnostics.map(({ location }) => location?.file)).toEqual([
      "src/app/unused.ts",
      "src/app/import.ts",
      "src/app/export.ts",
      "src/app/invalid.ts",
    ]);
    expect(scaffoldFiles).toEqual([
      { file: "src/app/main.ts", status: "awaiting-implementation" },
    ]);
  });

  it("does not read symlinks or non-file targets as empty scaffold files", () => {
    const root = createRoot("monoatlas-knip-scaffold-special-");
    fs.mkdirSync(path.join(root, "src/app"), { recursive: true });
    fs.writeFileSync(path.join(root, "src/app/comment.ts"), "// comment only\n");
    fs.symlinkSync("comment.ts", path.join(root, "src/app/main.ts"));

    const { diagnostics, scaffoldFiles } = normalizeKnipReport(
      { issues: [fileIssue("src/app/main.ts")] },
      { root, scaffoldSettings },
    );

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      ruleId: "DEAD-001",
      location: { file: "src/app/main.ts" },
    });
    expect(scaffoldFiles).toEqual([]);
  });

  it("resolves a feature base file through the configured feature root", () => {
    const root = createRoot("monoatlas-knip-feature-scaffold-");
    const settings = {
      architecture: {},
      paths: { source: "code", features: "code/modules", packages: null, tests: null },
    };
    const file = "code/modules/orders/index.ts";
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), "/* waiting for an endpoint contract */\n");

    const { diagnostics, scaffoldFiles } = normalizeKnipReport(
      { issues: [fileIssue(file)] },
      { root, scaffoldSettings: settings },
    );

    expect(diagnostics).toHaveLength(0);
    expect(scaffoldFiles).toEqual([
      { file, status: "awaiting-implementation" },
    ]);
  });

  it("recognizes comment-only declared starters regardless of seed exclusions", () => {
    const root = createRoot("monoatlas-knip-scaffold-excluded-");
    const settings = {
      ...scaffoldSettings,
      selection: {
        excluded: [
          { nodeId: "repository.app-state", owner: "repository" },
          { nodeId: "feature.domain-model", owner: "orders" },
        ],
        examples: [],
      },
    };
    const files = ["src/app/state/store.ts", "src/features/orders/domain/model.ts", "src/features/billing/domain/model.ts"];
    for (const file of files) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), "// empty scaffold content\n");
    }

    const { diagnostics, scaffoldFiles } = normalizeKnipReport(
      { issues: files.map(fileIssue) },
      { root, scaffoldSettings: settings },
    );

    expect(diagnostics.map(({ location }) => location?.file)).toEqual([files[0]]);
    expect(scaffoldFiles).toEqual([
      { file: "src/features/orders/domain/model.ts", status: "awaiting-implementation" },
      { file: "src/features/billing/domain/model.ts", status: "awaiting-implementation" },
    ]);
  });
});
