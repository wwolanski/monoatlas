import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { createConfig } from "../src/config/create-config.js";

const root = path.resolve("tests/fixtures/eslint-architecture");

async function lintWithRules(filePath, source, rules = {}) {
  const eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: createConfig({
      config: {
        root,
        rules,
        typescript: {
          manifest: ["src/**/*.ts"],
          defaultProjectFiles: [],
        },
      },
    }),
  });
  const [result] = await eslint.lintText(source, {
    filePath: path.join(root, filePath),
  });
  return result.messages;
}

function hasCode(messages, code) {
  return messages.some((message) => message.message.startsWith(`${code}:`));
}

describe("RepoAtlas rule controls", () => {
  it("disables ARCH-019 globally and for an exception path", async () => {
    const source = "export { Button } from '@/components/ui/button'\n";
    const file = "src/features/layers/domain/__eslintArchitectureFixture.jsx";

    expect(
      hasCode(await lintWithRules(file, source, { "ARCH-019": false }), "ARCH-019"),
    ).toBe(false);
    expect(
      hasCode(
        await lintWithRules(file, source, {
          "ARCH-019": {
            enabled: true,
            exceptions: ["src/features/layers/domain/**"],
          },
        }),
        "ARCH-019",
      ),
    ).toBe(false);
  });

  it("disables ARCH-007 globally and for an exception path", async () => {
    const source = "import '@/features/canvas/domain/canvasFrame'\n";
    const file = "src/features/layers/components/__eslintArchitectureFixture.jsx";

    expect(
      hasCode(await lintWithRules(file, source, { "ARCH-007": false }), "ARCH-007"),
    ).toBe(false);
    expect(
      hasCode(
        await lintWithRules(file, source, {
          "ARCH-007": {
            enabled: true,
            exceptions: ["src/features/layers/components/**"],
          },
        }),
        "ARCH-007",
      ),
    ).toBe(false);
  });

  it("disables TYPE-005 globally and for an exception path", async () => {
    const source =
      'const input: unknown = "value";\n' +
      "const output = input as unknown as string;\n" +
      "export { output };\n";
    const file = "src/features/canvas/domain/canvasFrame.ts";

    expect(
      hasCode(await lintWithRules(file, source, { "TYPE-005": false }), "TYPE-005"),
    ).toBe(false);
    expect(
      hasCode(
        await lintWithRules(file, source, {
          "TYPE-005": {
            enabled: true,
            exceptions: ["src/features/canvas/domain/**"],
          },
        }),
        "TYPE-005",
      ),
    ).toBe(false);
  });

  it("rejects unknown rule identifiers", () => {
    expect(() =>
      createConfig({ config: { rules: { "UNKNOWN-999": false } } }),
    ).toThrow(/Unknown RepoAtlas rule identifier "UNKNOWN-999"/);
  });
});

