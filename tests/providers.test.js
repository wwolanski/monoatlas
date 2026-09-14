import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { normalizeKnipReport, runKnip } from "../src/providers/knip.js";
import { runTypecheck } from "../src/providers/typecheck.js";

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

describe("typecheck provider", () => {
  it("reports a TypeScript error and respects an exception", () => {
    const root = createRoot("repoatlas-typecheck-");
    fs.mkdirSync(path.join(root, "src"));
    fs.writeFileSync(
      path.join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          target: "ES2020",
          module: "ESNext",
          moduleResolution: "Bundler",
          skipLibCheck: true,
        },
        include: ["src/**/*.ts"],
      }),
    );
    fs.writeFileSync(
      path.join(root, "src/broken.ts"),
      "const count: string = 42;\nexport { count };\n",
    );

    const diagnostics = runTypecheck({ root, project: "tsconfig.json" });
    const typeError = diagnostics.find(
      (diagnostic) => diagnostic.provider.rule === "TS2322",
    );

    expect(typeError).toMatchObject({
      ruleId: "TYPECHECK-001",
      capability: "code.types.valid",
      severity: "error",
      certainty: "deterministic",
      location: { file: "src/broken.ts" },
      evidence: { code: 2322 },
    });
    expect(
      runTypecheck({
        root,
        project: "tsconfig.json",
        ruleControls: {
          "TYPECHECK-001": { exceptions: ["src/broken.ts"] },
        },
      }),
    ).toEqual([]);
    expect(
      runTypecheck({
        root,
        project: "tsconfig.json",
        ruleControls: { "TYPECHECK-001": false },
      }),
    ).toEqual([]);
  });
});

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
      ],
    };

    const diagnostics = normalizeKnipReport(report, {
      root,
      ruleControls: {
        "DEAD-002": false,
        "DEPS-001": { exceptions: ["src/legacy.ts"] },
      },
    });

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      ruleId: "DEAD-003",
      location: { file: "src/current.ts" },
    });
  });
});
