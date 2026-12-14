import { describe, expect, it } from "vitest";

import { architectureMessages } from "#src/features/rules/domain/registry/architecture/index.js";
import { inspectRule } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

describe("architectureMessages", () => {
  it("exports unique active successors for architecture requirements", () => {
    const values = Object.values(architectureMessages);
    expect(new Set(values.map(({ code }) => code)).size).toBe(values.length);
    expect(values.map(({ code }) => code)).not.toContain("ARCH-033");
    expect(values.map(({ code }) => code)).toEqual(expect.arrayContaining([
      "BOUNDARY-033", "BOUNDARY-034", "PURITY-001", "PURITY-002", "PLACEMENT-002",
      "BOUNDARY-014", "BOUNDARY-015", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023",
      "BOUNDARY-024", "BOUNDARY-025",
      "BOUNDARY-045", "BOUNDARY-046", "API-007",
    ]));
  });

  it("keeps package contract requirements atomic and native", () => {
    expect(architectureMessages.browserPackageBoundary).toMatchObject({
      code: "BOUNDARY-045", subject: "dependency-edge",
      executors: expect.arrayContaining([expect.objectContaining({ provider: "monoatlas", integration: "native", rule: "workspace-graph" })]),
    });
    expect(architectureMessages.productionToolingPackageBoundary.code).toBe("BOUNDARY-046");
    expect(architectureMessages.publicContractTypeBoundary).toMatchObject({ code: "API-007", subject: "export-declaration" });
  });

  it("registers the three internal import and forwarding requirements with inspectable executors", () => {
    const expectations = [
      ["API-022", "internalNamespaceImport", "local/no-internal-namespace-imports", "no-internal-namespace-imports"],
      ["API-023", "internalImportAlias", "local/no-internal-import-aliases", "no-internal-import-aliases"],
      ["API-024", "indirectReExport", "local/no-indirect-reexports", "no-indirect-reexports"],
    ] as const;
    for (const [id, name, rule, file] of expectations) {
      expect(architectureMessages[name]).toMatchObject({
        code: id,
        executors: [{ provider: "monoatlas", integration: "custom-eslint-rule", rule,
          file: `src/features/analysis/infrastructure/eslint/rules/architecture/${file}.js` }],
      });
      expect(inspectRule(lintMessageRegistry, id)).toMatchObject({
        rule: { id, name, executors: [{ rule }] },
        configuration: { defaults: { enabled: true, severity: "error", exceptions: [] } },
      });
    }
  });

  it("registers API-025 as an independently inspectable public Composition responsibility", () => {
    expect(architectureMessages.compositionApplicationBypass).toMatchObject({
      code: "API-025",
      subject: "export-declaration",
      details: expect.arrayContaining([expect.stringContaining("at least two distinct direct infrastructure calls")]),
      executors: expect.arrayContaining([
        expect.objectContaining({ provider: "monoatlas", integration: "native", rule: "workspace-graph" }),
        expect.objectContaining({ provider: "monoatlas", integration: "native", rule: "server-architecture" }),
      ]),
      configuration: { architecture: { status: "unmapped", effects: [] } },
    });
    expect(inspectRule(lintMessageRegistry, "API-025")).toMatchObject({
      rule: { id: "API-025", summary: expect.stringContaining("Composition"), reason: expect.stringContaining("Application"),
        details: expect.arrayContaining([expect.stringContaining("at least two distinct direct infrastructure calls")]),
        executors: expect.arrayContaining([expect.objectContaining({ rule: "workspace-graph" }), expect.objectContaining({ rule: "server-architecture" })]) },
      configuration: { defaults: { enabled: true, severity: "error", exceptions: [] } },
    });
  });

  it("declares the package ports-and-adapters executor and its owner activation inputs", () => {
    const ids = ["BOUNDARY-039", "BOUNDARY-040", "BOUNDARY-041", "BOUNDARY-042",
      "BOUNDARY-059", "BOUNDARY-060", "BOUNDARY-061", "BOUNDARY-062", "BOUNDARY-063",
      "API-006", "API-010", "API-011", "API-012", "STRUCTURE-008", "STRUCTURE-009", "STRUCTURE-010"];
    const definitions = valuesById(ids);
    expect(definitions.map(({ code }) => code)).toEqual(expect.arrayContaining(ids));
    for (const definition of definitions) {
      expect(definition.executors).toContainEqual({
        provider: "monoatlas", integration: "native", rule: "package-ports-and-adapters",
        file: "src/features/analysis/composition/workspace-package-ports.js",
      });
      expect(definition.configuration.inputs.map(({ path }) => path)).toEqual(expect.arrayContaining([
        "packages.<id>.architecture.extensions.package-policy",
        "packages.<id>.architecture.decisions.layers",
        "packages.<id>.architecture.decisions.layout",
        "packages.<id>.architecture.extensions.ports-and-adapters",
        "packages.<id>.architecture.decisions.ports-and-adapters-layout",
        "packages.<id>.architecture.features.<feature>.extensions.ports-and-adapters",
        "packages.<id>.architecture.features.<feature>.decisions.ports-and-adapters-layout",
      ]));
    }
    expect(inspectRule(lintMessageRegistry, "BOUNDARY-039")).toMatchObject({
      rule: { executors: expect.arrayContaining([expect.objectContaining({
        provider: "monoatlas", integration: "native", rule: "package-ports-and-adapters",
        file: "src/features/analysis/composition/workspace-package-ports.js",
      })]) },
      configuration: { inputs: expect.arrayContaining([expect.objectContaining({
        path: "packages.<id>.architecture.extensions.ports-and-adapters",
      })]) },
    });
  });
});

function valuesById(ids: string[]) {
  return Object.values(architectureMessages).filter(({ code }) => ids.includes(code));
}
