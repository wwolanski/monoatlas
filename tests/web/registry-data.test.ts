import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { getRegistryRows } from "@/web/registry-data.js";
import { DEFAULT_PACKAGE_POLICY } from "@/config/package-policy.js";
import { testsMessages } from "@/registry/tests/index.js";

describe("registry web data", () => {
  it("labels the tests category explicitly", () => {
    expect(getRegistryRows({ tests: testsMessages })).toMatchObject([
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

  it("exposes package rules and their effective configuration inputs", () => {
    const rows = getRegistryRows();
    expect(rows.filter((row) => row.packageRule).map((row) => row.code).sort())
      .toEqual(["ARCH-021", "ARCH-022", "ARCH-023"]);
    const inputs = (code: string): string[] => {
      const row = rows.find((candidate) => candidate.code === code);
      if (!row) throw new Error(`Missing registry rule ${code}`);
      return row.configuration.inputs.map((input) => input.path);
    };
    expect(inputs("ARCH-019")).toContain("packagePolicy.packages.<path>.sourceEntrypoints");
    expect(inputs("ARCH-021")).toContain("packagePolicy.packages.<path>.enforcePublicImports");
    expect(inputs("ARCH-022")).toContain("packagePolicy.packages.<path>.allowedDependencies");
    expect(inputs("ARCH-023")).toContain("packagePolicy.packages.<path>.layers");
    expect(inputs("TYPE-001")).toContain("packagePolicy.typeLocality");
    expect(inputs("DEAD-002")).toContain(".repoatlas/knip.json#workspaces");
    expect(rows.find((row) => row.code === "ARCH-023")?.configuration).toMatchObject({
      path: "rules.ARCH-023",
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

  it("keeps the package guide aligned with package-policy defaults", () => {
    const source = fs.readFileSync(path.resolve("src/web/registry-page.tsx"), "utf8");
    expect(source).toContain(`<code>${DEFAULT_PACKAGE_POLICY.defaultLayout}</code> layout by default`);
    expect(source).toContain(`Cross-file type locality is ${DEFAULT_PACKAGE_POLICY.typeLocality ? "on" : "off"} by default`);
    expect(source).toContain("Package rules only");
  });
});
