/*
 * @scenario-id monoatlas-analyzer-config-type-policy
 * @targets package:analyzer
 * @scenario enables file-local policy rules for production TypeScript and type-only exports
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: enables file-local policy rules for production TypeScript and type-only exports
 */

import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { eslintConfigForFile } from "#tests/support/eslint-config.js";
import { fixturePath } from "#tests/support/fixture-path.js";

import { createFixtureConfig } from "../../support/create-config.js";



const projectRoot = fixturePath("shared", "eslint-project");

describe("local TYPE rules flat config integration", () => {
  it("enables file-local policy rules for production TypeScript and type-only exports", async () => {
    const eslint = new ESLint({
      cwd: projectRoot,
      overrideConfigFile: true,
      overrideConfig: createFixtureConfig({
        config: {
          root: projectRoot,
          featureNames: ["canvas"],
          paths: { tsconfig: "tsconfig.json" },
          typescript: { manifest: ["src/**/*.ts"], defaultProjectFiles: [] },
        },
      }),
    });
    const config = await eslintConfigForFile(eslint, path.join(projectRoot, "src/features/canvas/domain/framePose.ts"));

    expect(config.rules["local/type-declaration-location"]).toBeUndefined();
    expect(config.rules["local/type-files-only"]).toEqual([2]);
    expect(config.rules["local/no-types-types-file"]).toEqual([2]);
    expect(config.rules["local/type-file-requires-export"]).toEqual([2]);
    expect(config.rules["@typescript-eslint/consistent-type-exports"]).toEqual([
      2,
    ]);
    expect(config.rules["@typescript-eslint/no-floating-promises"]).toEqual([2]);
    expect(config.rules["@typescript-eslint/no-misused-promises"]).toEqual([2]);
  });
});
