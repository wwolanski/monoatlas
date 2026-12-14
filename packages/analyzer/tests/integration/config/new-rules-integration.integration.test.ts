/*
 * @scenario-id monoatlas-analyzer-config-new-rules-integration
 * @targets package:analyzer
 * @scenario separates state-library and application-store dependencies with independent controls
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: separates state-library and application-store dependencies with independent controls
 */

import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { fixturePath } from "#tests/support/fixture-path.js";

import { createFixtureConfig } from "../../support/create-config.js";



const sharedRoot = fixturePath("shared", "eslint-project");
const referenceRoot = fixturePath("eslint-rules", "reference-policies");
const publicApiRoot = fixturePath(
  "eslint-rules",
  "architecture",
  "no-pass-through-public-api",
);

function configFor(root: string, rules = {}, paths = {}, testing = {}) {
  return createFixtureConfig({
    config: {
      root,
      rules,
      paths: {
        source: "src",
        features: "src/features",
        packages: null,
        tests: null,
        tsconfig: "tsconfig.json",
        ...paths,
      },
      typescript: { manifest: ["src/**/*.ts"], defaultProjectFiles: [] },
      testing,
    },
  });
}

async function lint(
  root: string,
  filePath: string,
  source: string,
  rules = {},
  paths = {},
  testing = {},
) {
  const eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: configFor(root, rules, paths, testing),
  });
  const [result] = await eslint.lintText(source, {
    filePath: path.join(root, filePath),
  });
  return result.messages;
}

function hasCode(messages: readonly { message: string }[], code: string) {
  return messages.some((message) => message.message.startsWith(code + ":"));
}

function codeMessage(messages: readonly { message: string }[], code: string) {
  return messages.find((message) => message.message.startsWith(code + ":"));
}

describe("createConfig integration for new import and boundary rules", () => {
  it("separates state-library and application-store dependencies with independent controls", async () => {
    const file = "src/features/layers/domain/atomic-state-probe.js";
    const source = 'import "zustand"; import "@/store/snapshot.js";';
    const rules = (messages: readonly { messageId?: string }[]) => messages.map(({ messageId }) => messageId).filter((id) => ["BOUNDARY-014", "BOUNDARY-015"].includes(id ?? ""));
    expect(rules(await lint(sharedRoot, file, source))).toEqual(["BOUNDARY-014", "BOUNDARY-015"]);
    expect(rules(await lint(sharedRoot, file, source, { "BOUNDARY-014": false }))).toEqual(["BOUNDARY-015"]);
    expect(rules(await lint(sharedRoot, file, source, { "BOUNDARY-015": false }))).toEqual(["BOUNDARY-014"]);
  });

  it("passes IMPORT-001 options through and preserves asset extensions", async () => {
    const rules = {
      "IMPORT-001": {
        options: {
          extensionMap: { ".ts": ".ts" },
          assetExtensions: "preserve",
        },
      },
    };
    const config = configFor(referenceRoot, rules);
    const entry = config.find(
      (item) => item.rules?.["relative-import-extension/require-extension"],
    );
    expect(
      entry!.rules!["relative-import-extension/require-extension"],
    ).toEqual([
      "error",
      { extensionMap: { ".ts": ".ts" }, assetExtensions: "preserve" },
    ]);

    const messages = await lint(
      referenceRoot,
      "src/features/canvas/components/__import001-options.jsx",
      'import "@/features/canvas/domain/canvasFrame.ts";\n' +
        'import "@/features/canvas/icon.svg";\n',
      rules,
    );
    expect(hasCode(messages, "IMPORT-001")).toBe(false);
  });

  it("rejects invalid IMPORT-001 options", () => {
    for (const options of [
      { unknown: true },
      { assetExtensions: "rewrite" },
      { extensionMap: {} },
      { extensionMap: { ts: ".js" } },
      { extensionMap: { ".ts": "js" } },
      { extensionMap: [] },
    ]) {
      expect(() =>
        createFixtureConfig({ config: { rules: { "IMPORT-001": { options } } } }),
      ).toThrow(/IMPORT-001/);
    }
  });

  it("reports alias imports without extensions and applies IMPORT-001 controls", async () => {
    const file = "src/features/canvas/components/__import001-controls.jsx";
    const source = 'import "@/features/canvas/domain/canvasFrame";\n';
    expect(
      hasCode(await lint(sharedRoot, file, source), "IMPORT-001"),
    ).toBe(true);
    expect(
      hasCode(
        await lint(sharedRoot, file, source, { "IMPORT-001": false }),
        "IMPORT-001",
      ),
    ).toBe(false);
    expect(
      hasCode(
        await lint(sharedRoot, file, source, {
          "IMPORT-001": {
            exceptions: ["src/features/canvas/components/**"],
          },
        }),
        "IMPORT-001",
      ),
    ).toBe(false);
    expect(
      codeMessage(
        await lint(sharedRoot, file, source, {
          "IMPORT-001": { severity: "warning" },
        }),
        "IMPORT-001",
      ),
    ).toMatchObject({
      severity: 1,
      ruleId: "relative-import-extension/require-extension",
    });
  });

  it("allows IMPORT-002 relatives within a feature but rejects cross-feature relatives", async () => {
    const rules = {
      "IMPORT-002": { options: { relativePolicy: "allow-within-module" } },
    };
    expect(
      hasCode(
        await lint(
          referenceRoot,
          "src/features/canvas/components/__import002-same.jsx",
          'import "../domain/canvasFrame.js";\n',
          rules,
        ),
        "IMPORT-002",
      ),
    ).toBe(false);
    expect(
      hasCode(
        await lint(
          sharedRoot,
          "src/features/layers/components/__import002-cross.jsx",
          'import "../../canvas/domain/canvasFrame.js";\n',
          rules,
        ),
        "IMPORT-002",
      ),
    ).toBe(true);
  });

  it("keeps IMPORT-002 default forbid-all and rejects invalid relativePolicy", async () => {
    expect(
      hasCode(
        await lint(
          sharedRoot,
          "src/features/canvas/components/__import002-default.jsx",
          'import "../domain/canvasFrame.js";\n',
        ),
        "IMPORT-002",
      ),
    ).toBe(true);
    expect(() =>
      createFixtureConfig({
        config: {
          rules: {
            "IMPORT-002": { options: { relativePolicy: "same-module" } },
          },
        },
      }),
    ).toThrow(/IMPORT-002/);
  });

  it("enforces BOUNDARY-007 with local/public-entrypoint-only and its controls", async () => {
    const file = "src/features/layers/components/__arch007-controls.jsx";
    const source = 'import "@/features/canvas/domain/canvasFrame.js";\n';
    expect(
      codeMessage(await lint(sharedRoot, file, source), "BOUNDARY-007"),
    ).toMatchObject({
      severity: 2,
      ruleId: "local/public-entrypoint-only",
    });
    expect(
      hasCode(
        await lint(sharedRoot, file, source, { "BOUNDARY-007": false }),
        "BOUNDARY-007",
      ),
    ).toBe(false);
    expect(
      hasCode(
        await lint(sharedRoot, file, source, {
          "BOUNDARY-007": {
            exceptions: ["src/features/layers/components/**"],
          },
        }),
        "BOUNDARY-007",
      ),
    ).toBe(false);
    expect(
      codeMessage(
        await lint(sharedRoot, file, source, {
          "BOUNDARY-007": { severity: "warning" },
        }),
        "BOUNDARY-007",
      ),
    ).toMatchObject({
      severity: 1,
      ruleId: "local/public-entrypoint-only",
    });
  });

  it("accepts BOUNDARY-007 custom testing.ts entrypoints", async () => {
    const source = 'import "@/features/canvas/testing.js";\n';
    expect(
      hasCode(
        await lint(
          referenceRoot,
          "src/app/__arch007-testing.jsx",
          source,
          { "BOUNDARY-007": { options: { entrypoints: ["testing.ts"] } } },
        ),
        "BOUNDARY-007",
      ),
    ).toBe(false);
  });

  it("uses BOUNDARY-007 entrypoints for public API rules and API-001", async () => {
    const rules = { "BOUNDARY-007": { options: { entrypoints: ["api.ts"] } } };
    // This fixture exercises file-scoped rules, not typed linting, and has no tsconfig.
    const noTsProject = { tsconfig: null };

    const defaultIndexJs = await lint(
      publicApiRoot,
      "src/features/direct/index.js",
      'export { foo } from "./application/foo.js";\n',
      {},
      noTsProject,
    );
    expect(hasCode(defaultIndexJs, "API-002")).toBe(true);
    expect(hasCode(defaultIndexJs, "API-005")).toBe(false);

    const defaultWildcardJs = await lint(
      publicApiRoot,
      "src/features/direct/index.js",
      'export * from "./domain/foo.js";\n',
      {},
      noTsProject,
    );
    expect(hasCode(defaultWildcardJs, "API-003")).toBe(true);

    const forwarded = await lint(
      publicApiRoot,
      "src/features/direct/api.ts",
      'export { foo } from "./application/foo.js";\n',
      rules,
      noTsProject,
    );
    expect(hasCode(forwarded, "API-002")).toBe(true);
    expect(hasCode(forwarded, "API-005")).toBe(false);

    const exportShape = await lint(
      publicApiRoot,
      "src/features/direct/api.ts",
      'export { foo as publicFoo } from "./domain/foo.js";\n' +
        'export * from "./domain/foo.js";\n',
      rules,
      noTsProject,
    );
    expect(hasCode(exportShape, "API-004")).toBe(true);
    expect(hasCode(exportShape, "API-003")).toBe(true);
    expect(hasCode(exportShape, "API-005")).toBe(false);

    const nestedRules = {
      "BOUNDARY-007": { options: { entrypoints: ["api.ts", "public/api.ts"] } },
    };
    const nestedApi = await lint(
      publicApiRoot,
      "src/features/direct/public/api.ts",
      'export { foo as publicFoo } from "../domain/foo.js";\n',
      nestedRules,
      noTsProject,
    );
    expect(hasCode(nestedApi, "API-004")).toBe(true);
    expect(hasCode(nestedApi, "API-005")).toBe(false);

    const internalReexport = await lint(
      publicApiRoot,
      "src/features/direct/public/internal.ts",
      'export { foo } from "../domain/foo.js";\n',
      nestedRules,
      noTsProject,
    );
    expect(hasCode(internalReexport, "API-005")).toBe(true);

    const infrastructure = await lint(
      publicApiRoot,
      "src/features/real-composition/public/api.ts",
      'export { createBrowserRepository } from "../infrastructure/repository.ts";\n',
      nestedRules,
      noTsProject,
    );
    expect(hasCode(infrastructure, "API-001")).toBe(true);
  });

  it("suggests the configured target entrypoint in BOUNDARY-007", async () => {
    const message = codeMessage(
      await lint(
        referenceRoot,
        "src/app/__arch007-custom-fix.jsx",
        'import "@/features/canvas/domain/canvasFrame.js";\n',
        {
          "BOUNDARY-007": {
            options: { entrypoints: ["server.ts", "testing.ts"] },
          },
        },
      ),
      "BOUNDARY-007",
    );
    expect(message?.message).toContain("(testing.ts)");
  });

  it("rejects entrypoint paths that escape or collapse to a module root", () => {
    for (const entrypoints of [
      ["nested/../../outside.ts"],
      ["."],
      ["api-*.ts"],
    ]) {
      expect(() =>
        configFor(referenceRoot, {
          "BOUNDARY-007": { options: { entrypoints } },
        }),
      ).toThrow(/BOUNDARY-007/);
    }
  });

  it("checks external dedicated tests and shared fixtures with BOUNDARY-007", async () => {
    const source = 'import "@/features/canvas/domain/canvasFrame.js";\n';
    const paths = { tests: "tests" };
    expect(
      hasCode(
        await lint(sharedRoot, "tests/consumer.jsx", source, {}, paths),
        "BOUNDARY-007",
      ),
    ).toBe(true);
    expect(
      hasCode(
        await lint(
          sharedRoot,
          "tests/fixtures/consumer.jsx",
          source,
          {},
          paths,
        ),
        "BOUNDARY-007",
      ),
    ).toBe(true);
  });

  it("splits mirrored test ownership between BOUNDARY-007 and TEST-001", async () => {
    const paths = { tests: "tests" };
    const testing = {
      roots: [{ path: "tests", ownership: "mirrored" }],
    };
    expect(
      hasCode(
        await lint(
          sharedRoot,
          "tests/canvas/consumer.test.jsx",
          'import "@/features/canvas/domain/canvasFrame.js";\n',
          {},
          paths,
          testing,
        ),
        "BOUNDARY-007",
      ),
    ).toBe(false);
    const crossOwner = await lint(
      referenceRoot,
      "tests/layers/consumer.test.jsx",
      'import "@/features/canvas/domain/canvasFrame.js";\n',
      {},
      paths,
      testing,
    );
    expect(hasCode(crossOwner, "BOUNDARY-007")).toBe(false);
    expect(hasCode(crossOwner, "TEST-001")).toBe(true);
    expect(
      hasCode(
        await lint(
          referenceRoot,
          "tests/layers/consumer.test.jsx",
          'import "@/features/canvas/domain/canvasFrame.js";\n',
          { "TEST-001": false },
          paths,
          testing,
        ),
        "TEST-001",
      ),
    ).toBe(false);
    expect(
      hasCode(
        await lint(
          referenceRoot,
          "tests/consumer.test.jsx",
          'import "@/features/canvas/domain/canvasFrame.js";\n',
          {},
          paths,
          testing,
        ),
        "BOUNDARY-007",
      ),
    ).toBe(true);
  });

  it("enforces BOUNDARY-016 through local/no-self-public-entrypoint-import", async () => {
    const file = "src/features/canvas/components/__arch020-self.jsx";
    expect(
      codeMessage(
        await lint(
          sharedRoot,
          file,
          'import "@/features/canvas/index.js";\n',
        ),
        "BOUNDARY-016",
      ),
    ).toMatchObject({
      severity: 2,
      ruleId: "local/no-self-public-entrypoint-import",
    });
    expect(
      hasCode(
        await lint(
          sharedRoot,
          file,
          'import "@/features/canvas/domain/canvasFrame.js";\n',
        ),
        "BOUNDARY-016",
      ),
    ).toBe(false);
  });

  it("treats colocated contract tests as external public-API consumers", async () => {
    const publicImport = await lint(
      referenceRoot,
      "src/features/canvas/contract/public-api.test.jsx",
      'import "@/features/canvas/index.js";\n',
    );
    expect(hasCode(publicImport, "BOUNDARY-016")).toBe(false);
    expect(hasCode(publicImport, "BOUNDARY-007")).toBe(false);

    const privateImport = await lint(
      referenceRoot,
      "src/features/canvas/contract/private-api.test.jsx",
      'import "@/features/canvas/domain/canvasFrame.js";\n',
    );
    expect(hasCode(privateImport, "BOUNDARY-007")).toBe(true);
    expect(hasCode(privateImport, "TEST-001")).toBe(false);
  });

  it("recognizes custom BOUNDARY-016 testing.ts and controls default self entrypoint", async () => {
    const custom = await lint(
      referenceRoot,
      "src/features/canvas/components/__arch020-testing.jsx",
      'import "@/features/canvas/testing.js";\n',
      {
        "BOUNDARY-007": {
          options: { entrypoints: ["index.ts", "testing.ts"] },
        },
      },
    );
    expect(hasCode(custom, "BOUNDARY-016")).toBe(true);

    expect(() =>
      configFor(referenceRoot, {
        "BOUNDARY-016": { options: { entrypoints: ["testing.ts"] } },
      }),
    ).toThrow(/BOUNDARY-016/);

    const file = "src/features/canvas/components/__arch020-controls.jsx";
    const source = 'import "@/features/canvas/index.js";\n';
    expect(
      hasCode(await lint(sharedRoot, file, source, { "BOUNDARY-016": false }), "BOUNDARY-016"),
    ).toBe(false);
    expect(
      hasCode(
        await lint(sharedRoot, file, source, {
          "BOUNDARY-016": {
            exceptions: ["src/features/canvas/components/**"],
          },
        }),
        "BOUNDARY-016",
      ),
    ).toBe(false);
    expect(
      codeMessage(
        await lint(sharedRoot, file, source, {
          "BOUNDARY-016": { severity: "warning" },
        }),
        "BOUNDARY-016",
      ),
    ).toMatchObject({
      severity: 1,
      ruleId: "local/no-self-public-entrypoint-import",
    });
  });
});
