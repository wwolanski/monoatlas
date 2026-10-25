import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  CHECKER_CERTAINTIES,
  EXECUTOR_INTEGRATIONS,
} from "@/domain/rules/registry/define-message.js";
import { lintMessageRegistry } from "@/domain/rules/registry/index.js";

const packageRoot = fileURLToPath(new URL("../../../..", import.meta.url));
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
      code: "ARCH-014",
      message: expect.stringContaining(
        'Public API symbol "{{symbol}}" is exposed through a pass-through forwarding layer.',
      ),
    });
    expect(
      lintMessageRegistry.architecture.publicApiWildcardExport,
    ).toMatchObject({
      code: "ARCH-017",
      message: expect.stringContaining(
        "Module public API must not use wildcard re-exports.",
      ),
    });
    expect(lintMessageRegistry.architecture.publicApiExportAlias).toMatchObject(
      {
        code: "ARCH-018",
        message: expect.stringContaining(
          'Module public API must not rename "{{localName}}" to "{{exportedName}}".',
        ),
      },
    );
    expect(lintMessageRegistry.architecture.internalReExport).toMatchObject({
      code: "ARCH-019",
      message: expect.stringContaining(
        'Non-public-API file re-exports "{{symbol}}" from another module.',
      ),
    });
    expect(
      lintMessageRegistry.architecture.selfPublicEntrypointImport,
    ).toMatchObject({
      code: "ARCH-020",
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
    const selectorCodes = {
      selectorRuntimeDependencies: "BOUNDARY-031",
      selectorExternalEffects: "PURITY-001",
      selectorInputMutation: "PURITY-002",
    };
    for (const [name, definition] of Object.entries(lintMessageRegistry.architecture)) {
      if (["STATE-001", "STATE-002", "STATE-003", "STATE-004", "STATE-005", "STATE-006", "STATE-007", "STATE-008", "STATE-009", "STATE-010", "STATE-011", "STATE-012", "STATE-013", "BOUNDARY-026", "BOUNDARY-027", "BOUNDARY-028", "BOUNDARY-029", "BOUNDARY-030", "BOUNDARY-032"].includes(definition.code)) {
        expect(definition.family).toBe(definition.code.split("-")[0]);
      } else if (Object.hasOwn(selectorCodes, name)) {
        expect(definition.code).toBe(selectorCodes[name]);
        expect(definition.family).toBe(selectorCodes[name].split("-")[0]);
      } else expect(definition.code).toMatch(/^ARCH-\d+$/);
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
      if (providers.size === 1) {
        expect(definition.provider, `${category}.${name}`).toBe(
          [...providers][0],
        );
      }
    }
  });

  it("keeps deterministic metadata for deterministic registry rules", () => {
    const exceptions = new Set([
      "QUALITY-001",
      "TYPESCRIPT-001",
      "TYPESCRIPT-002",
      "DEAD-001",
      "DEAD-002",
      "DEAD-003",
      "DEAD-004",
      "DEAD-005",
      "DEPS-001",
      "DEPS-002",
      "DEPS-003",
      "DEPS-004",
      "DEPS-005",
      "TEST-002",
      "REACT-003",
      "REACT-004",
      "REACT-005",
      "REACT-006",
      "REACT-007",
      "REACT-008",
      "REACT-009",
      "REACT-010",
      "REACT-011",
      "REACT-012",
      "REACT-013",
      "REACT-014",
      "ZUSTAND-001",
      "ZUSTAND-002",
      "ZUSTAND-003",
      "VITEST-001",
      "VITEST-002",
      "VITEST-003",
      "VITEST-004",
      "VITEST-005",
      "VITEST-006",
      "VITEST-007",
      "VITEST-008",
      "VITEST-009",
      "VITEST-010",
      "VITEST-011",
      "VITEST-012",
      "VITEST-013",
      "VITEST-014",
      "VITEST-015",
      "VITEST-016",
      "VITEST-017",
      "XSTATE-001",
      "XSTATE-002",
      "XSTATE-003",
      "XSTATE-004",
      "XSTATE-005",
      "XSTATE-006",
      "XSTATE-007",
      "XSTATE-008",
      "STATE-011",
      "STATE-012",
      "STATE-013",
      "ARCH-033",
      "ARCH-034",
    ]);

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

        expect(
          fs.existsSync(path.join(packageRoot, executor.file)),
          `${category}.${name} -> ${executor.file}`,
        ).toBe(true);
      }
    }
  });
});
