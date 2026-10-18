import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { normalizeKnipReport, runKnip } from "@/providers/knip.js";

const temporaryRoots = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createRoot(prefix) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temporaryRoots.push(root);
  return root;
}

describe("Knip provider", () => {
  it("uses RepoAtlas's own TypeScript project by default", () => {
    const root = createRoot("repoatlas-knip-no-tsconfig-");
    fs.mkdirSync(path.join(root, ".repoatlas"));
    fs.writeFileSync(path.join(root, ".repoatlas/knip.json"), "{}\n");
    let commandArgs;

    runKnip({
      root,
      config: ".repoatlas/knip.json",
      execute: (_command, args) => {
        commandArgs = args;
        return { status: 0, stdout: '{"issues":[]}', stderr: "" };
      },
    });

    expect(commandArgs).toContain("--tsConfig");
    expect(commandArgs[commandArgs.indexOf("--tsConfig") + 1]).toBe(
      ".repoatlas/tsconfig.json",
    );
  });

  it("lets Knip discover a TypeScript project per workspace in auto mode", () => {
    const root = createRoot("repoatlas-knip-auto-project-");
    fs.mkdirSync(path.join(root, ".repoatlas"));
    fs.writeFileSync(path.join(root, ".repoatlas/knip.json"), "{}\n");
    let commandArgs;

    runKnip({
      root,
      config: ".repoatlas/knip.json",
      project: "auto",
      execute: (_command, args) => {
        commandArgs = args;
        return { status: 0, stdout: '{"issues":[]}', stderr: "" };
      },
    });

    expect(commandArgs).not.toContain("--tsConfig");
  });

  it("passes an explicit TypeScript project path through to Knip", () => {
    const root = createRoot("repoatlas-knip-explicit-project-");
    fs.mkdirSync(path.join(root, ".repoatlas"));
    fs.writeFileSync(path.join(root, ".repoatlas/knip.json"), "{}\n");
    let commandArgs;

    runKnip({
      root,
      config: ".repoatlas/knip.json",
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
    const root = createRoot("repoatlas-knip-null-project-");
    fs.mkdirSync(path.join(root, ".repoatlas"));
    fs.writeFileSync(path.join(root, ".repoatlas/knip.json"), "{}\n");
    let commandArgs;

    runKnip({
      root,
      config: ".repoatlas/knip.json",
      project: null,
      execute: (_command, args) => {
        commandArgs = args;
        return { status: 0, stdout: '{"issues":[]}', stderr: "" };
      },
    });

    expect(commandArgs[commandArgs.indexOf("--tsConfig") + 1]).toBe(
      ".repoatlas/.repoatlas-no-tsconfig.json",
    );
  });

  it("passes a monorepo package directory to Knip", () => {
    const root = createRoot("repoatlas-knip-directory-");
    fs.mkdirSync(path.join(root, ".repoatlas"));
    fs.writeFileSync(path.join(root, ".repoatlas/knip.json"), "{}\n");
    let commandArgs;

    runKnip({
      root,
      config: ".repoatlas/knip.json",
      directory: "client",
      execute: (_command, args) => {
        commandArgs = args;
        return { status: 0, stdout: '{"issues":[]}', stderr: "" };
      },
    });

    expect(commandArgs[commandArgs.indexOf("--directory") + 1]).toBe("client");
  });

  it("filters report paths using the configured repository ignores", () => {
    const root = createRoot("repoatlas-knip-ignores-");
    fs.mkdirSync(path.join(root, ".repoatlas"));
    fs.writeFileSync(path.join(root, ".repoatlas/knip.json"), "{}\n");

    const diagnostics = runKnip({
      root,
      config: ".repoatlas/knip.json",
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

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      ruleId: "DEAD-002",
      location: { file: "src/web/unused.tsx" },
    });
  });

  it("maps every supported issue type to its diagnostic metadata", () => {
    const root = createRoot("repoatlas-knip-");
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
    const issueTypes = Object.keys(expected);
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

    const diagnostics = normalizeKnipReport(report, {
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

  it("respects disabled rules and path exceptions", () => {
    const root = createRoot("repoatlas-knip-controls-");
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

    const diagnostics = normalizeKnipReport(report, {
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
});
