import { describe, expect, it } from "vitest";
import { repositoryControlCoverage } from "@/infrastructure/repository/control-coverage.js";

const config = {
  root: "/repository", rules: {}, ignores: [],
  tools: { eslint: { enabled: true }, typecheck: { enabled: true }, knip: { enabled: true } },
};

describe("runtime control coverage facts", () => {
  it("reconciles all built-in metadata with shipped executors", () => {
    const result = repositoryControlCoverage({ config });
    expect(result.rules.length).toBeGreaterThan(40);
    expect(result.rules.every((rule) => rule.executors.length > 0 &&
      rule.executors.every((executor) => executor.availability === "available"))).toBe(true);
    expect(result.rules.every((rule) => rule.status === "not-run")).toBe(true);
  });

  it("only applies ignores to providers that actually honor them", () => {
    const result = repositoryControlCoverage({ config: { ...config, ignores: ["src/ignored/**"] }, path: "src/ignored/value.ts" });
    const status = (id) => result.rules.find((rule) => rule.ruleId === id).status;
    expect(status("STRUCTURE-002")).toBe("ignored");
    expect(status("QUALITY-001")).toBe("ignored");
    expect(status("ARCH-007")).toBe("ignored");
    expect(status("DEPS-006")).toBe("ignored");
    expect(status("QUERY-003")).toBe("ignored");
    expect(status("DEAD-001")).toBe("ignored");
    expect(status("STRUCTURE-001")).toBe("not-run");
    expect(status("TYPECHECK-001")).toBe("not-run");
  });

  it("keeps unconfirmed implementations unknown and supported ESLint control aliases", () => {
    const registry = { custom: { absent: { code: "CUSTOM-001", executors: [{ provider: "absent", integration: "native", rule: "missing-check" }] } } };
    expect(repositoryControlCoverage({ config, registry }).rules[0]).toMatchObject({ status: "not-run", executors: [{ availability: "unknown" }] });
    const result = repositoryControlCoverage({ config: { ...config, rules: { "local/public-entrypoint-only": false } } });
    expect(result.rules.find((rule) => rule.ruleId === "ARCH-007").status).toBe("disabled");
  });
});
