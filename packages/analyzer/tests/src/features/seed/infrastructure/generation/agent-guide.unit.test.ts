import { describe, expect, it } from "vitest";

import { materializeRepositoryConfig } from "#src/features/architecture/domain/repository-configuration.js";
import { renderGeneratedTestingGuide } from "#src/features/seed/domain/generation/testing-guide.js";
import { generatedTestingSystem, generatedTestSuite } from "#src/features/seed/domain/generation/testing-system-seed.js";

describe("generated agent testing guidance", () => {
  it("renders suite ownership, file patterns, focused commands, gates and worker environment names", () => {
    const config = materializeRepositoryConfig();
    const suite = generatedTestSuite({ id: "client-unit", owner: "repository", kind: "unit", runner: "vitest",
      runnerVersion: "5.1.2", cwd: ".", files: ["client/tests/src/**/*.unit.test.ts"], environment: "jsdom" });
    const system = generatedTestingSystem(config, [suite]);

    const guide = renderGeneratedTestingGuide(system);

    expect(guide.match(/<!-- monoatlas:generated-testing-guide:start -->/g)).toHaveLength(1);
    expect(guide.match(/<!-- monoatlas:generated-testing-guide:end -->/g)).toHaveLength(1);
    expect(guide).toContain("owner `repository`; vitest (jsdom)");
    expect(guide).toContain("client/tests/src/**/*.unit.test.ts");
    expect(guide).toContain("matlas tests run --suite client-unit --variant default");
    expect(guide).toContain("matlas tests run --gate generated-primary");
    expect(guide).toContain("matlas tests verify --gate generated-primary");
    expect(guide).toContain("MONOATLAS_TEST_WORKERS");
    expect(guide).toContain("MONOATLAS_CI_TEST_WORKERS");
  });

  it("follows a renamed gate and the declared variant instead of assuming default", () => {
    const config = materializeRepositoryConfig();
    const suite = generatedTestSuite({ id: "client-unit", owner: "repository", kind: "unit", runner: "vitest",
      runnerVersion: "5.1.2", cwd: ".", files: ["tests/src/**/*.unit.test.ts"], environment: "node" });
    const initial = generatedTestingSystem(config, [suite]);
    const system = {
      ...initial,
      suites: initial.suites.map((entry) => ({ ...entry, variants: entry.variants.map((variant, index) =>
        index === 0 ? { ...variant, id: "node" } : variant) })),
      gates: initial.gates.map((gate) => ({ ...gate, id: "ci-smoke" })),
    };

    const guide = renderGeneratedTestingGuide(system);

    expect(guide).toContain("--variant node");
    expect(guide).not.toContain("--variant default");
    expect(guide).toContain("--gate ci-smoke");
    expect(guide).not.toContain("--gate generated-primary");
  });
});
