import { describe, expect, it } from "vitest";

import { getRegistryRows } from "@web/features/registry/domain/registry-data.js";
import { testsMessages } from "@repoatlas/analyzer/registry";

describe("registry web data", () => {
  it("keeps the complete diagnostic template separate from its short summary", () => {
    const message = "EXAMPLE-001: Keep ownership explicit.\nReason: Explain the boundary.\nFix: Move {{file}} to its owner.";
    const [row] = getRegistryRows({ project: { example: {
      code: "EXAMPLE-001", summary: "Keep ownership explicit.", message,
    } } });
    expect(row?.summary).toBe("Keep ownership explicit.");
    expect(row?.message).toBe(message);
  });

  it("uses the concrete requirement as the label for entries keyed by public ID", () => {
    const rows = getRegistryRows();
    for (const code of ["STATE-001", "STATE-009", "STATE-011", "BOUNDARY-030"]) {
      const row = rows.find((entry) => entry.code === code);
      expect(row?.displayName).toBe(row?.summary);
      expect(row?.displayName).not.toBe(code.replace("-", " "));
    }
  });

  it("labels the tests category explicitly", () => {
    expect(getRegistryRows({ tests: testsMessages })).toMatchObject([
      {
        code: "TEST-005",
        category: "Tests",
        registryCategory: "tests",
        directory: "tests",
        prefix: "TEST",
        displayName: "Tests Outside Source",
      },
      {
        code: "TEST-006",
        category: "Tests",
        registryCategory: "tests",
        directory: "tests",
        prefix: "TEST",
        displayName: "Mirrored Test Directories",
      },
      {
        code: "TEST-007",
        category: "Tests",
        registryCategory: "tests",
        directory: "tests",
        prefix: "TEST",
        displayName: "Required Test Files",
      },
      {
        code: "DEPS-014",
        category: "Tests",
        registryCategory: "tests",
        directory: "tests",
        prefix: "DEPS",
        displayName: "Exact Runner Coverage Version",
      },
      {
        code: "TEST-001",
        category: "Tests",
        registryCategory: "tests",
        directory: "tests",
        prefix: "TEST",
        displayName: "Cross Module Private Import",
      },
      {
        code: "TEST-002",
        category: "Tests",
        registryCategory: "tests",
        directory: "tests",
        prefix: "TEST",
        displayName: "Test Only Public Export",
      },
    ]);
  });

  it("preserves declared entry kinds, families and subjects independently of ID and category", () => {
    const [row] = getRegistryRows({ architecture: { example: {
      code: "API-100", kind: "rule", family: "API", subject: "export-declaration",
    } } });
    expect(row).toMatchObject({ kind: "rule", family: "API", subject: "export-declaration" });
    const rows = getRegistryRows();
    expect(rows.filter((entry) => entry.kind === "project-validation").map((entry) => entry.code))
      .toEqual(["TYPECHECK-001"]);
    expect(rows.find((entry) => entry.code === "TYPECHECK-001"))
      .toMatchObject({ family: "TYPECHECK", subject: "project" });
  });

  it("exposes package rules and their effective configuration inputs", () => {
    const rows = getRegistryRows();
    expect(rows.filter((row) => row.packageRule).map((row) => row.code).sort())
      .toEqual(["API-007", "BOUNDARY-017", "BOUNDARY-018", "BOUNDARY-044", "BOUNDARY-045", "BOUNDARY-046", "DEPS-016"]);
    const inputs = (code: string): string[] => {
      const row = rows.find((candidate) => candidate.code === code);
      if (!row) throw new Error(`Missing registry rule ${code}`);
      return row.configuration.inputs.map((input) => input.path);
    };
    expect(inputs("API-005")).toContain("packagePolicy.packages.<path>.sourceEntrypoints");
    expect(inputs("BOUNDARY-017")).toContain("packagePolicy.packages.<path>.enforcePublicImports");
    expect(inputs("BOUNDARY-018")).toContain("packagePolicy.packages.<path>.allowedDependencies");
    expect(inputs("BOUNDARY-045")).toEqual(expect.arrayContaining([
      "repositoryModel.packages[].contract.entries",
      "workspaceGraph.edges[]",
    ]));
    expect(inputs("BOUNDARY-046")).toEqual(expect.arrayContaining([
      "repositoryModel.packages[].contract.entries",
      "workspaceGraph.edges[]",
    ]));
    expect(inputs("API-007")).toEqual(expect.arrayContaining([
      "repositoryModel.packages[].contract.kind",
      "package.json#exports",
      "workspaceGraph.edges[]",
    ]));
    expect(inputs("DEPS-016")).toEqual(expect.arrayContaining([
      "repositoryModel.packages[].contract.distribution",
      "package.json#exports",
      "workspaceGraph.nodes[].manifest",
      "workspaceGraph.nodes[].owner",
      "workspaceGraph.edges[]",
    ]));
    expect(inputs("TYPE-001")).toContain("packagePolicy.typeLocality");
    expect(inputs("DEAD-002")).toContain(".repoatlas/knip.json#workspaces");
    expect(rows.find((row) => row.code === "BOUNDARY-017")?.configuration).toMatchObject({
      path: "rules.BOUNDARY-017",
      defaults: { enabled: true, severity: "error", exceptions: [] },
    });
  });

  it("preserves scalar option values when adapting JavaScript registry metadata", () => {
    const rows = getRegistryRows({
      quality: {
        example: {
          code: "QUALITY-EXAMPLE",
          configuration: {
            optionsSchema: {
              properties: { mode: { enum: ["strict", 0, false, null], default: false } },
            },
          },
        },
      },
    });
    expect(rows[0]?.configuration.options.mode).toEqual({
      enum: ["strict", 0, false, null],
      default: false,
    });
  });

  it("preserves architecture effect mappings in registry rows", () => {
    const [row] = getRegistryRows({ project: { example: {
      code: "EXAMPLE-002",
      configuration: { architecture: {
        status: "declared", effects: ["ui-hook-placement"], reason: "Enforces hook placement." } },
    } } });
    expect(row?.configuration.architecture).toEqual({
      status: "declared", effects: ["ui-hook-placement"], reason: "Enforces hook placement.",
    });
    const [unmapped] = getRegistryRows({ project: { example: { code: "EXAMPLE-003" } } });
    expect(unmapped?.configuration.architecture).toMatchObject({
      status: "unmapped", effects: [],
    });
    expect(unmapped?.configuration.architecture.reason).toContain("missing metadata does not mean");
  });
});
