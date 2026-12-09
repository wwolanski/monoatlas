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

  it("uses standalone requirement titles for the whole built-in catalog", () => {
    const rows = getRegistryRows();
    for (const row of rows) {
      expect(row.summary, row.code).toMatch(/[.!?]$/);
      expect(row.summary, row.code).not.toContain("{{");
    }
    expect(rows.find(({ code }) => code === "API-002")?.summary).toBe("Module public APIs must export symbols directly from their owning files.");
    expect(rows.find(({ code }) => code === "API-005")?.summary).toBe("Internal files must not re-export symbols from other modules.");
    expect(rows.find(({ code }) => code === "BOUNDARY-017")?.summary).toBe("Imports into other workspace packages must use their declared public entrypoints.");
  });

  it("labels the tests category explicitly", () => {
    const rows = new Map(getRegistryRows({ tests: testsMessages }).map((row) => [row.code, row]));
    expect(rows.has("TEST-006")).toBe(false);
    const expected = ["TEST-005", "TEST-007", "TEST-008", "TEST-009", "TEST-010", "DEPS-014", "TEST-001", "TEST-002"];
    for (const code of expected) {
      expect(rows.get(code)).toMatchObject({
        code, category: "Tests", registryCategory: "tests", directory: "tests", prefix: code.split("-")[0],
      });
    }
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
    expect(inputs("API-005")).toContain("packages.<id>.architecture.decisions.source-entrypoints");
    expect(inputs("BOUNDARY-017")).toContain("packages.<id>.architecture.extensions.public-imports");
    expect(inputs("BOUNDARY-018")).toContain("packages.<id>.architecture.decisions.allowed-dependencies");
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
    expect(inputs("TYPE-001")).toContain("packages.<id>.architecture.extensions.type-locality");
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
