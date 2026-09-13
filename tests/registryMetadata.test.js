import { describe, expect, it } from "vitest";

import {
  CHECKER_CERTAINTIES,
  EXECUTOR_INTEGRATIONS,
  defineMessage,
} from "../src/registry/define-message.js";
import { lintMessageRegistry } from "../src/registry/index.js";

const entries = Object.entries(lintMessageRegistry).flatMap(
  ([category, messages]) =>
    Object.entries(messages).map(([name, definition]) => ({
      category,
      name,
      definition,
    })),
);

const existingEntries = entries.filter(
  ({ category, definition }) =>
    !["quality", "project"].includes(category) &&
    !["TYPESCRIPT-001", "TYPESCRIPT-002"].includes(definition.code),
);

describe("registry metadata", () => {
  it("provides safe metadata defaults without changing the message shape", () => {
    const definition = defineMessage({
      code: "TEST-001",
      summary: "A test message.",
      executors: [],
    });

    expect(definition).toMatchObject({
      code: "TEST-001",
      summary: "A test message.",
      message: "TEST-001: A test message.",
      executors: [],
      capability: null,
      certainty: "deterministic",
      provider: null,
      tags: ["deterministic"],
      defaultSeverity: "error",
    });
  });

  it("gives every existing rule deterministic metadata", () => {
    for (const { category, name, definition } of existingEntries) {
      expect(definition.certainty, `${category}.${name}`).toBe("deterministic");
      expect(definition.tags, `${category}.${name}`).toContain("deterministic");
    }
  });

  it("uses only the supported certainty values and non-duplicated tags", () => {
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
    }
  });

  it("uses provider + integration consistently for every executor", () => {
    for (const { category, name, definition } of entries) {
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

  it("rejects the legacy kind/plugin executor convention", () => {
    expect(() =>
      defineMessage({
        code: "TEST-002",
        summary: "Legacy executor.",
        executors: [
          {
            kind: "eslint-plugin",
            plugin: "example-plugin",
            rule: "example/rule",
          },
        ],
      }),
    ).toThrow(/provider and integration/);
  });

  it("keeps registered definition codes unique", () => {
    const codes = entries.map(({ definition }) => definition.code);

    expect(codes.every((code) => typeof code === "string" && code !== "")).toBe(
      true,
    );
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("registers QUALITY-001 as a heuristic file-lines policy", () => {
    const definition = lintMessageRegistry.quality.fileLines;

    expect(definition).toMatchObject({
      code: "QUALITY-001",
      capability: "code.file.lines",
      certainty: "heuristic",
      provider: "repoatlas",
      defaultSeverity: "warning",
      tags: expect.arrayContaining(["heuristic", "quality"]),
      executors: [
        expect.objectContaining({
          provider: "repoatlas",
          integration: "native",
          rule: "file-lines",
        }),
      ],
    });
    expect(definition.message).toMatch(/split/i);
    expect(definition.message).toMatch(/exception/i);
  });

  it("registers TYPECHECK-001 as the deterministic tsc adapter", () => {
    const definition = lintMessageRegistry.project.typeCheck;

    expect(definition).toMatchObject({
      code: "TYPECHECK-001",
      capability: "code.types.valid",
      certainty: "deterministic",
      provider: "typescript",
      defaultSeverity: "error",
      tags: expect.arrayContaining(["deterministic", "typescript"]),
      executors: [
        expect.objectContaining({
          provider: "typescript",
          integration: "library",
          rule: "tsc",
        }),
      ],
    });
  });

  it("exposes the type-aware typescript-eslint rules as configurable policies", () => {
    const expected = [
      [
        "noFloatingPromises",
        "TYPESCRIPT-001",
        "@typescript-eslint/no-floating-promises",
      ],
      [
        "noMisusedPromises",
        "TYPESCRIPT-002",
        "@typescript-eslint/no-misused-promises",
      ],
    ];

    for (const [name, code, rule] of expected) {
      expect(lintMessageRegistry.typescript[name], name).toMatchObject({
        code,
        certainty: "static-approximation",
        provider: "typescript-eslint",
        tags: expect.arrayContaining([
          "static-approximation",
          "typescript",
          "type-aware",
        ]),
        executors: [
          expect.objectContaining({
            provider: "typescript-eslint",
            integration: "eslint-plugin",
            rule,
          }),
        ],
      });
    }
  });

  it("maps project diagnostics to the stable Knip issue types", () => {
    const expected = [
      ["unusedFiles", "DEAD-001", "files"],
      ["unusedExports", "DEAD-002", "exports"],
      ["unusedTypes", "DEAD-003", "types"],
      ["unusedEnumMembers", "DEAD-004", "enumMembers"],
      ["duplicateExports", "DEAD-005", "duplicates"],
      ["unusedDependencies", "DEPS-001", "dependencies"],
      ["unusedDevDependencies", "DEPS-002", "devDependencies"],
      ["unlistedDependencies", "DEPS-003", "unlisted"],
      ["unresolvedImports", "DEPS-004", "unresolved"],
      ["circularDependencies", "DEPS-005", "cycles"],
    ];

    for (const [name, code, rule] of expected) {
      const definition = lintMessageRegistry.project[name];

      expect(definition, name).toMatchObject({
        code,
        certainty: "static-approximation",
        provider: "knip",
        tags: expect.arrayContaining(["static-approximation", "knip"]),
        executors: [
          expect.objectContaining({
            provider: "knip",
            integration: "cli",
            rule,
          }),
        ],
      });
    }
  });
});
