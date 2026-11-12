import { describe, expect, it } from "vitest";
import { repositoryConfigurationScope } from "@/application/analysis/configuration-scope.js";

describe("repository configuration scope", () => {
  it("reports explicit exclusions and command selection without claiming execution", () => {
    const scope = repositoryConfigurationScope({
      applications: { client: { testing: null } },
      architecture: null,
      paths: { source: "src", features: null, packages: null, tests: null, tsconfig: null },
      testing: { packages: [] },
      tools: { eslint: { enabled: false }, typecheck: { enabled: false }, knip: { enabled: true } },
      packagePolicy: { enabled: false },
      rules: {
        "QUALITY-001": { enabled: false },
        "BOUNDARY-009": { exceptions: ["src/generated", "src/generated/**"] },
      },
      ignores: ["**/dist/**", "**/node_modules/**"],
    }, { command: "lint", eslintArgs: ["--checks-only"] });

    expect(scope).toMatchObject({
      apiVersion: "repoatlas.configuration-scope/v1",
      status: "explicit",
      command: { name: "lint", exclusions: [
        { field: "repository checks", reason: expect.stringContaining("does not select") },
        { field: "tools.typecheck", reason: expect.stringContaining("does not select") },
        { field: "tools.knip", reason: expect.stringContaining("does not select") },
        { field: "--checks-only", reason: expect.stringContaining("ESLint command is excluded") },
      ] },
    });
    expect(scope.exclusions).toEqual(expect.arrayContaining([
      { field: "applications.client.testing", reason: expect.stringContaining("generic test and import checks may still apply") },
      { field: "architecture", reason: expect.stringContaining("not configured") },
      { field: "paths.features", reason: expect.stringContaining("disabled") },
      { field: "paths.tsconfig", reason: expect.stringContaining("explicit typecheck projects may still run") },
      { field: "testing.packages", reason: expect.stringContaining("No package test scopes") },
      { field: "tools.eslint.enabled", reason: expect.stringContaining("explicitly disabled") },
      { field: "packagePolicy.enabled", reason: expect.stringContaining("explicitly disabled") },
      { field: "rules.QUALITY-001.enabled", reason: expect.stringContaining("explicitly disabled") },
      { field: "rules.BOUNDARY-009.exceptions", values: ["src/generated", "src/generated/**"], reason: expect.stringContaining("excepted") },
      { field: "ignores", values: ["**/dist/**", "**/node_modules/**"], reason: expect.stringContaining("providers that honor") },
    ]));
    expect(scope).not.toHaveProperty("execution");
  });

  it("reports null application configuration and repo command scope", () => {
    const scope = repositoryConfigurationScope({ applications: null, architecture: {}, paths: {}, tools: {}, rules: {} }, { command: "repo" });
    expect(scope.exclusions).toContainEqual({ field: "applications", reason: "No applications are declared." });
    expect(scope.command.exclusions.map(({ field }) => field)).toEqual(["tools.eslint", "tools.typecheck", "tools.knip"]);
  });
});
