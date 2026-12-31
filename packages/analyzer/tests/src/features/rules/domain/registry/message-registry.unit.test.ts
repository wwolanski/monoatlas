import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  CHECKER_CERTAINTIES,
  EXECUTOR_INTEGRATIONS,
} from "#src/features/rules/domain/registry/define-message.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

const packageRoot = fileURLToPath(new URL("../../../../../..", import.meta.url));
const entries = Object.entries(lintMessageRegistry).flatMap(
  ([category, messages]) =>
    Object.entries(messages).map(([name, definition]) => ({
      category,
      name,
      definition,
    })),
);

describe("lint message registry", () => {
  it("exports exactly the registered categories", () => {
    expect(Object.keys(lintMessageRegistry).sort()).toEqual([
      "architecture",
      "project",
      "quality",
      "query",
      "react",
      "relativeImports",
      "tests",
      "types",
      "typescript",
      "vitest",
      "xstate",
      "zustand",
    ]);
  });

  it("registers the module public API architecture diagnostics", () => {
    expect(lintMessageRegistry.architecture.passThrough).toMatchObject({
      code: "API-002",
      message: expect.stringContaining(
        'Public API symbol "{{symbol}}" is exposed through a pass-through forwarding layer.',
      ),
    });
    expect(
      lintMessageRegistry.architecture.publicApiWildcardExport,
    ).toMatchObject({
      code: "API-003",
      message: expect.stringContaining(
        "Module public API must not use wildcard re-exports.",
      ),
    });
    expect(lintMessageRegistry.architecture.publicApiExportAlias).toMatchObject(
      {
        code: "API-004",
        message: expect.stringContaining(
          'Module public API must not rename "{{localName}}" to "{{exportedName}}".',
        ),
      },
    );
    expect(lintMessageRegistry.architecture.internalReExport).toMatchObject({
      code: "API-005",
      message: expect.stringContaining(
        'Non-public-API file re-exports "{{symbol}}" from another source file.',
      ),
    });
    expect(lintMessageRegistry.architecture.internalNamespaceImport.code).toBe("API-022");
    expect(lintMessageRegistry.architecture.internalImportAlias.code).toBe("API-023");
    expect(lintMessageRegistry.architecture.indirectReExport).toMatchObject({
      code: "API-024",
      message: expect.stringContaining(
        'Internal file "{{forwardingFile}}" indirectly re-exports "{{symbol}}" from "{{source}}".',
      ),
    });
    expect(
      lintMessageRegistry.architecture.selfPublicEntrypointImport,
    ).toMatchObject({
      code: "BOUNDARY-016",
      message: expect.stringContaining(
        "Module code must not import through its own public entrypoint.",
      ),
    });
  });

  it("keeps registered definition codes unique and non-empty", () => {
    const codes = entries.map(({ definition }) => definition.code);

    expect(codes.every((code) => typeof code === "string" && code !== "")).toBe(
      true,
    );
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("keeps architecture rules in their declared public families", () => {
    const selectorCodes: Record<string, string> = {
      selectorRuntimeDependencies: "BOUNDARY-031",
      selectorExternalEffects: "PURITY-001",
      selectorInputMutation: "PURITY-002",
    };
    const publicFamilies = new Set(["API", "ARTIFACT", "AUTH", "BOUNDARY", "ENV", "HTTP", "PLACEMENT", "PURITY", "REACT", "SCHEDULE", "SERVER", "STATE", "STRUCTURE", "STYLE", "TOOLING", "WORKER"]);
    for (const [name, definition] of Object.entries(lintMessageRegistry.architecture)) {
      const selectorCode = selectorCodes[name];
      const family = definition.code.split("-")[0];
      const metadataIsValid = selectorCode
        ? definition.code === selectorCode && definition.family === selectorCode.split("-")[0]
        : publicFamilies.has(family) && definition.family === family;
      expect(metadataIsValid, name).toBe(true);
    }
    for (const [name, code] of Object.entries(selectorCodes)) expect(lintMessageRegistry.architecture[name].code).toBe(code);
    expect(Object.values(lintMessageRegistry.architecture).some(({ code }) => code === "ARCH-029")).toBe(false);
  });

  it("keeps Zustand controls in their own public namespace", () => {
    for (const definition of Object.values(lintMessageRegistry.zustand)) {
      expect(definition.code).toMatch(/^ZUSTAND-\d+$/);
    }
  });

  it("documents at least one executor for every message", () => {
    for (const { category, name, definition } of entries) {
      expect(definition.message, `${category}.${name}`).toEqual(
        expect.any(String),
      );
      expect(definition.executors, `${category}.${name}`).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            provider: expect.any(String),
            integration: expect.any(String),
            rule: expect.any(String),
          }),
        ]),
      );
    }
  });

  it("uses supported certainty values, tags, severities, and executor metadata", () => {
    for (const { category, name, definition } of entries) {
      expect(CHECKER_CERTAINTIES, `${category}.${name}`).toContain(
        definition.certainty,
      );
      expect(definition.tags, `${category}.${name}`).toEqual([
        ...new Set(definition.tags),
      ]);
      expect(definition.tags, `${category}.${name}`).toContain(
        definition.certainty,
      );
      expect(["info", "warning", "error"], `${category}.${name}`).toContain(
        definition.defaultSeverity,
      );

      const providers = new Set();
      for (const executor of definition.executors) {
        expect(executor.provider, `${category}.${name}`).toEqual(
          expect.any(String),
        );
        expect(EXECUTOR_INTEGRATIONS, `${category}.${name}`).toContain(
          executor.integration,
        );
        expect(executor.rule, `${category}.${name}`).toEqual(expect.any(String));
        expect(executor, `${category}.${name}`).not.toHaveProperty("kind");
        expect(executor, `${category}.${name}`).not.toHaveProperty("plugin");
        providers.add(executor.provider);
      }
      expect(providers.size !== 1 || definition.provider === [...providers][0], `${category}.${name}`).toBe(true);
    }
  });

  it("keeps deterministic metadata for deterministic registry rules", () => {
    const exceptions = new Set([
      "API-026", "IMPORT-003", "BOUNDARY-076", "TYPESCRIPT-009", "TYPESCRIPT-010", "TYPESCRIPT-011",
      "QUALITY-004", "QUALITY-005", "QUALITY-006", "QUALITY-007", "QUALITY-008", "QUALITY-009",
      "QUALITY-010", "QUALITY-011", "QUALITY-012", "QUALITY-013", "REACT-039", "REACT-040", "REACT-041", "REACT-042",
      "BOUNDARY-017", "BOUNDARY-018", "BOUNDARY-043", "BOUNDARY-044", "BOUNDARY-045", "BOUNDARY-046", "DEPS-015", "DEPS-016",
      "BOUNDARY-047", "BOUNDARY-048", "BOUNDARY-049", "BOUNDARY-050", "BOUNDARY-051",
      "BOUNDARY-052", "BOUNDARY-053", "BOUNDARY-054", "BOUNDARY-055", "BOUNDARY-056", "BOUNDARY-057",
      "BOUNDARY-033", "BOUNDARY-039", "BOUNDARY-040", "BOUNDARY-041", "BOUNDARY-042", "API-006", "API-007",
      "BOUNDARY-034",
      "BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-037", "BOUNDARY-038",
      "BOUNDARY-059", "BOUNDARY-060", "BOUNDARY-061", "BOUNDARY-062", "BOUNDARY-063",
      "HTTP-001", "HTTP-002", "HTTP-003", "HTTP-004", "HTTP-005", "HTTP-006", "HTTP-007", "HTTP-008", "HTTP-009", "HTTP-011", "HTTP-012",
      "HTTP-013", "HTTP-014", "HTTP-015", "HTTP-016", "HTTP-017", "HTTP-018", "HTTP-019", "HTTP-020",
      "HTTP-021", "HTTP-022", "HTTP-023", "HTTP-024", "HTTP-025", "HTTP-026", "HTTP-027", "HTTP-028", "HTTP-029",
      "HTTP-030", "HTTP-031", "HTTP-032", "HTTP-033", "HTTP-034", "HTTP-035",
      "SCHEDULE-002", "SCHEDULE-003", "SCHEDULE-004", "SCHEDULE-005", "SCHEDULE-006", "SCHEDULE-007", "SCHEDULE-008", "SCHEDULE-009", "SCHEDULE-010",
      "WORKER-002", "WORKER-003", "WORKER-004", "WORKER-005", "WORKER-006", "WORKER-007", "WORKER-008", "WORKER-009", "WORKER-010", "WORKER-013",
      "API-008", "API-009", "API-010", "API-011", "API-012", "AUTH-002", "ENV-002",
      "SERVER-001", "SERVER-002", "SERVER-003", "TOOLING-010",
      "DEAD-001", "DEAD-002", "DEAD-003", "DEAD-004", "DEAD-005",
      "DEPS-001", "DEPS-002", "DEPS-003", "DEPS-004", "DEPS-005",
      "API-013", "API-014", "API-016", "API-017", "API-018", "API-019",
      "API-021",
      "BOUNDARY-064", "BOUNDARY-065", "BOUNDARY-066", "BOUNDARY-067", "BOUNDARY-068", "BOUNDARY-069",
      "BOUNDARY-070", "BOUNDARY-071", "BOUNDARY-072", "BOUNDARY-073",
      "BOUNDARY-074", "BOUNDARY-075",
      "PLACEMENT-002", "PLACEMENT-004", "PLACEMENT-005",
      "PLACEMENT-006", "PLACEMENT-007", "API-027", "API-028", "API-029", "API-030", "API-031", "API-032", "BOUNDARY-077", "STRUCTURE-015",
      "QUALITY-001",
      "TYPESCRIPT-001",
      "TYPESCRIPT-004", "TYPESCRIPT-005", "TYPESCRIPT-006", "TYPESCRIPT-007",
      "TEST-002",
      "TEST-035", "TEST-036",
      "TEST-038", "TEST-039", "TEST-040", "TEST-041", "TEST-044", "TEST-050", "TEST-051", "TEST-052",
      "VITEST-032", "VITEST-033", "VITEST-034", "VITEST-035", "VITEST-036", "VITEST-037", "VITEST-038", "VITEST-039", "VITEST-040",
      "REACT-003", "REACT-005", "REACT-006", "REACT-007", "REACT-008",
      "REACT-010", "REACT-011", "REACT-012", "REACT-013", "REACT-014",
      "REACT-032", "REACT-033", "REACT-034", "REACT-035", "REACT-036", "REACT-037", "REACT-038",
      "REACT-043",
      "STATE-011", "STATE-012", "STATE-013", "STATE-014", "STATE-015", "STATE-016", "STATE-017", "STATE-018", "STATE-019",
      "STATE-020", "STATE-021", "STATE-023", "STATE-024",
      "STYLE-009", "STYLE-016", "STYLE-017", "TYPESCRIPT-008",
      "VITEST-001", "VITEST-002", "VITEST-003", "VITEST-005", "VITEST-006", "VITEST-007",
      "VITEST-008", "VITEST-009", "VITEST-010", "VITEST-011", "VITEST-012", "VITEST-013",
      "VITEST-016", "VITEST-018", "VITEST-019", "VITEST-020", "VITEST-021", "VITEST-022",
      "VITEST-023", "VITEST-024", "VITEST-025", "VITEST-026", "VITEST-027", "VITEST-028",
      "VITEST-029", "VITEST-030", "VITEST-031",
      "XSTATE-001", "XSTATE-002", "XSTATE-003", "XSTATE-005", "XSTATE-007", "XSTATE-008",
      "XSTATE-009", "XSTATE-010", "XSTATE-011", "XSTATE-012", "XSTATE-013", "XSTATE-014", "XSTATE-015",
      "ZUSTAND-001", "ZUSTAND-002", "ZUSTAND-003",
    ]);
    expect(new Set(entries.filter(({ definition }) => definition.certainty !== "deterministic")
      .map(({ definition }) => definition.code))).toEqual(exceptions);

    for (const { category, name, definition } of entries) {
      if (exceptions.has(definition.code)) continue;
      expect(definition.certainty, `${category}.${name}`).toBe("deterministic");
      expect(definition.tags, `${category}.${name}`).toContain("deterministic");
    }
  });

  it("points custom executors and repository checks at existing files", () => {
    for (const { category, name, definition } of entries) {
      for (const executor of definition.executors) {
        if (
          !["custom-eslint-rule", "repository-check"].includes(
            executor.integration,
          )
        )
          continue;

        if (!executor.file) throw new Error(`Missing executor file for ${category}.${name}`);
        const runtime = path.join(packageRoot, executor.file);
        const sources = [...new Set([runtime, runtime.replace(/\.(m?)js$/, ".$1ts")])];
        expect(
          sources.filter((source) => fs.existsSync(source)),
          `${category}.${name} -> ${executor.file}`,
        ).toHaveLength(1);
      }
    }
  });
});
