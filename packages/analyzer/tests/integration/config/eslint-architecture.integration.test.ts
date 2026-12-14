/*
 * @scenario-id monoatlas-analyzer-config-eslint-architecture
 * @targets package:analyzer
 * @scenario rejects internal forwarding exports with API-005
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: rejects internal forwarding exports with API-005
 */

import { resolve } from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { fixturePath } from "#tests/support/fixture-path.js";

import { createFixtureConfig } from "../../support/create-config.js";



const rootDir = fixturePath("shared", "eslint-project");
const eslint = new ESLint({
  cwd: rootDir,
  overrideConfigFile: true,
  overrideConfig: createFixtureConfig({
    config: {
      root: rootDir,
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

async function lintFixture(filePath: string, code: string) {
  const [result] = await eslint.lintText(code, {
    filePath: resolve(rootDir, filePath),
  });
  return result.messages;
}

function architectureMessages(messages: { message: string; messageId?: string }[]) {
  return messages.filter((message) => /^(?:BOUNDARY|API|PURITY|PLACEMENT)-/.test(message.message));
}

describe("ESLint feature boundaries", () => {
  it("rejects internal forwarding exports with API-005", async () => {
    const messages = await lintFixture(
      "src/features/layers/domain/__eslintArchitectureFixture.jsx",
      "export { Button } from '@/components/ui/button'\n",
    );

    expect(
      architectureMessages(messages).map((message) => message.message),
    ).toContainEqual(
      expect.stringContaining(
        'API-005: Non-public-API file re-exports "Button" from another source file.',
      ),
    );
  });

  it("fails a cross-feature internal import with an actionable BOUNDARY-007 message", async () => {
    const messages = await lintFixture(
      "src/features/layers/components/__eslintArchitectureFixture.jsx",
      "import '@/features/canvas/domain/canvasFrame'\n",
    );

    expect(
      architectureMessages(messages).map((message) => message.message),
    ).toContainEqual(
      expect.stringContaining(
        "BOUNDARY-007: Cross-module deep import is forbidden.",
      ),
    );
  });

  it("fails an internal feature import from outside a feature", async () => {
    const messages = await lintFixture(
      "src/store/__eslintArchitectureFixture.js",
      "import '@/features/canvas/domain/canvasFrame'\n",
    );

    expect(
      architectureMessages(messages).map((message) => message.message),
    ).toContainEqual(
      expect.stringContaining(
        "BOUNDARY-007: Cross-module deep import is forbidden.",
      ),
    );
  });

  it("allows same-feature internals and public feature entry points", async () => {
    const sameFeature = await lintFixture(
      "src/features/canvas/components/__eslintArchitectureFixture.jsx",
      "import '@/features/canvas/domain/canvasFrame'\n",
    );
    const publicEntryPoint = await lintFixture(
      "src/features/layers/components/__eslintArchitectureFixture.jsx",
      "import '@/features/canvas'\n",
    );

    expect(architectureMessages(sameFeature)).toEqual([]);
    expect(architectureMessages(publicEntryPoint)).toEqual([]);
  });
});

describe("ESLint domain purity", () => {
  const domainFixture =
    "src/features/layers/domain/__eslintArchitectureFixture.js";

  it("rejects presentation frameworks with BOUNDARY-011", async () => {
    const messages = await lintFixture(domainFixture, "import 'react'\n");

    expect(
      architectureMessages(messages).map((message) => message.message),
    ).toContainEqual(
      expect.stringContaining(
        "BOUNDARY-011: Domain must not depend on presentation frameworks.",
      ),
    );
  });

  it("rejects application state frameworks with BOUNDARY-014", async () => {
    const messages = await lintFixture(domainFixture, "import 'xstate'\n");

    expect(
      architectureMessages(messages).map((message) => message.message),
    ).toContainEqual(
      expect.stringContaining(
        "BOUNDARY-014: Domain and pure shared code must not depend on state or workflow libraries.",
      ),
    );
  });

  it("allows framework-independent domain code", async () => {
    const messages = await lintFixture(
      domainFixture,
      "export const add = (left, right) => left + right\n",
    );

    expect(architectureMessages(messages)).toEqual([]);
  });
});
