import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { DIRECTORY_LABELS, getRegistryRows } from "@/web/registry-data.js";
import { DEFAULT_PACKAGE_POLICY } from "@/config/package-policy.js";
import { testsMessages } from "@/registry/tests/index.js";

describe("registry web data", () => {
  it("labels the tests category explicitly", () => {
    expect(DIRECTORY_LABELS.tests).toBe("Tests");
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
    const inputs = (code) => rows.find((row) => row.code === code).configuration.inputs.map((input) => input.path);
    expect(inputs("ARCH-019")).toContain("packagePolicy.packages.<path>.sourceEntrypoints");
    expect(inputs("ARCH-021")).toContain("packagePolicy.packages.<path>.enforcePublicImports");
    expect(inputs("ARCH-022")).toContain("packagePolicy.packages.<path>.allowedDependencies");
    expect(inputs("ARCH-023")).toContain("packagePolicy.packages.<path>.layers");
    expect(inputs("TYPE-001")).toContain("packagePolicy.typeLocality");
    expect(inputs("DEAD-002")).toContain(".repoatlas/knip.json#workspaces");
    expect(rows.find((row) => row.code === "ARCH-023").configuration).toMatchObject({
      path: "rules.ARCH-023",
      defaults: { enabled: true, severity: "error", exceptions: [] },
    });
  });

  it("keeps the package guide aligned with package-policy defaults", () => {
    const html = fs.readFileSync(path.resolve("src/web/index.html"), "utf8");
    expect(html).toContain(`defaultLayout: ${DEFAULT_PACKAGE_POLICY.defaultLayout}`);
    expect(html).toContain(`typeLocality: ${DEFAULT_PACKAGE_POLICY.typeLocality}`);
    expect(html).toContain("id=\"package-only\"");
  });
});
