/*
 * @scenario-id monoatlas-analyzer-config-public-api-rules
 * @targets package:analyzer
 * @scenario enables all public API rules only on feature root public APIs
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: enables all public API rules only on feature root public APIs
 */

import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { eslintConfigForFile } from "#tests/support/eslint-config.js";
import { fixturePath } from "#tests/support/fixture-path.js";

import { createFixtureConfig } from "../../support/create-config.js";



const projectRoot = fixturePath("shared", "eslint-project");

describe("API-002 flat config integration", () => {
  it("enables all public API rules only on feature root public APIs", async () => {
    const eslint = new ESLint({
      cwd: projectRoot,
      overrideConfigFile: true,
      overrideConfig: createFixtureConfig({
        config: {
          root: projectRoot,
          featureNames: ["canvas"],
          paths: {
            features: "src/features",
            packages: null,
            tests: null,
            tsconfig: "tsconfig.json",
          },
          typescript: { manifest: ["src/**/*.ts"], defaultProjectFiles: [] },
        },
      }),
    });
    const rootConfig = await eslintConfigForFile(eslint, path.join(projectRoot, "src/features/canvas/index.ts"));
    const applicationConfig = await eslintConfigForFile(
      eslint,
      path.join(
        projectRoot,
        "src/features/canvas/application/useCanvasController.ts",
      ),
    );

    expect(rootConfig.rules["local/no-pass-through-public-api"]).toEqual([2]);
    expect(rootConfig.rules["local/no-public-api-wildcard-export"]).toEqual([
      2,
    ]);
    expect(rootConfig.rules["local/no-public-api-export-alias"]).toEqual([2]);
    expect(
      applicationConfig.rules["local/no-pass-through-public-api"],
    ).toBeUndefined();
    expect(
      applicationConfig.rules["local/no-public-api-wildcard-export"],
    ).toBeUndefined();
    expect(
      applicationConfig.rules["local/no-public-api-export-alias"],
    ).toBeUndefined();
  });
});
