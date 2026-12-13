import { describe, expect, it } from "vitest";

import { repositoryControlCoverage } from "#src/features/inspection/composition/control-coverage.js";

const config = {
  root: "/repository", rules: {}, ignores: [],
  tools: { eslint: { enabled: true }, typecheck: { enabled: true }, knip: { enabled: true } },
};

function ruleFor(result: ReturnType<typeof repositoryControlCoverage>, id: string) {
  const match = result.rules.find((rule) => rule.ruleId === id);
  if (!match) throw new Error(`Missing rule coverage for ${id}`);
  return match;
}

describe("runtime control coverage facts", () => {
  it("reconciles all built-in metadata with shipped executors", () => {
    const result = repositoryControlCoverage({ config });
    expect(result.rules.length).toBeGreaterThan(40);
    expect(result.rules.filter((rule) => rule.executors.length === 0 ||
      rule.executors.some((executor) => executor.availability !== "available")).map(({ ruleId, executors }) => ({ ruleId, executors }))).toEqual([]);
    expect(result.rules.every((rule) => rule.status === "not-run")).toBe(true);
    for (const id of ["TEST-028", "TEST-029", "TEST-030", "TEST-031", "TEST-032", "TEST-033", "TEST-034"]) {
      expect(ruleFor(result, id).executors[0]).toMatchObject({
        availability: "available", provider: { operations: ["inspect", "discover", "run", "verify", "importEvidence"] },
      });
    }
  });

  it("keeps explicit test evidence operations outside static analysis command selection", () => {
    const result = repositoryControlCoverage({ config, command: "check" });

    for (const id of ["TEST-028", "TEST-029", "TEST-030", "TEST-031", "TEST-032", "TEST-033", "TEST-034"]) {
      expect(ruleFor(result, id).executors[0]).toMatchObject({
        availability: "available", provider: { selected: false }, status: "command-excluded",
      });
    }
  });

  it("only applies ignores to providers that actually honor them", () => {
    const result = repositoryControlCoverage({ config: { ...config, ignores: ["src/ignored/**"] }, path: "src/ignored/value.ts" });
    const status = (id: string) => ruleFor(result, id).status;
    expect(status("STRUCTURE-003")).toBe("ignored");
    expect(status("STRUCTURE-004")).toBe("ignored");
    expect(status("STRUCTURE-005")).toBe("ignored");
    expect(status("STRUCTURE-006")).toBe("ignored");
    expect(status("STRUCTURE-007")).toBe("ignored");
    expect(status("QUALITY-001")).toBe("ignored");
    expect(status("BOUNDARY-007")).toBe("ignored");
    for (const id of ["STYLE-001", "STYLE-002", "STYLE-003", "STYLE-004", "STYLE-005", "STYLE-006"]) {
      expect(status(id)).toBe("ignored");
    }
    // React runtime declarations remain checked even when another activation's
    // library/test scanner excludes this path.
    expect(status("DEPS-008")).toBe("not-run");
    expect(status("QUERY-003")).toBe("ignored");
    expect(status("DEAD-001")).toBe("ignored");
    expect(status("STRUCTURE-001")).toBe("not-run");
    expect(status("TYPECHECK-001")).toBe("not-run");
  });

  it("keeps unconfirmed implementations unknown and uses public rule controls", () => {
    const registry = { custom: { absent: { code: "CUSTOM-001", executors: [{ provider: "absent", integration: "native", rule: "missing-check" }] } } };
    expect(repositoryControlCoverage({ config, registry }).rules[0]).toMatchObject({ status: "not-run", executors: [{ availability: "unknown" }] });
    const unselected = repositoryControlCoverage({ config, registry, command: "lint" }).rules[0];
    expect(unselected.status).toBe("not-run");
    expect(unselected.executors[0].provider).not.toHaveProperty("selected");
    const result = repositoryControlCoverage({ config: { ...config, rules: { "BOUNDARY-007": false } } });
    expect(ruleFor(result, "BOUNDARY-007").status).toBe("disabled");
  });

  it.each([
    ["lint", [], true, true],
    ["lint", ["--checks-only"], false, true],
    ["check", ["--eslint-only"], true, false],
    ["repo", [], false, true],
    ["typecheck", [], false, false],
  ])("reports the executors selected by %s %j", (command, eslintArgs, eslintSelected, checksSelected) => {
    const result = repositoryControlCoverage({ config, command, eslintArgs });
    const executor = (id: string) => ruleFor(result, id).executors[0];
    expect(executor("BOUNDARY-007").provider.selected).toBe(eslintSelected);
    expect(executor("TYPE-001").provider.selected).toBe(checksSelected);
  });

  it("uses the lint stage selection for repository extension checks", () => {
    const registry = { custom: { check: { code: "CUSTOM-001", executors: [
      { provider: "consumer", integration: "repository-check", rule: "custom-check" },
    ] } } };
    const extension = { checks: [{ name: "custom-check", ruleId: "CUSTOM-001" }] };
    const selected = repositoryControlCoverage({ config, registry, extension, command: "lint" });
    expect(selected.rules[0]).toMatchObject({ status: "not-run", executors: [{ provider: { selected: true } }] });
    const excluded = repositoryControlCoverage({ config, registry, extension, command: "lint", eslintArgs: ["--eslint-only"] });
    expect(excluded.rules[0].status).toBe("command-excluded");
  });

  it("derives command and conditional selection from supplied stage descriptors", () => {
    const executor = { provider: "example", integration: "native", rule: "custom-audit" };
    const registry = { custom: { audit: { code: "CUSTOM-001", executors: [executor] } } };
    const stages = [{ id: "custom-audit", commands: ["lint"], when: ({ config }: { config: object }) => "audit" in config && config.audit === true, executors: [executor] }];
    const inspect = (audit: boolean, command: string) => repositoryControlCoverage({ config: { ...config, audit }, registry, stages, command }).rules[0];
    expect(inspect(true, "lint").status).toBe("not-run");
    expect(inspect(false, "lint").status).toBe("command-excluded");
    expect(inspect(true, "repo").status).toBe("command-excluded");
  });
});
