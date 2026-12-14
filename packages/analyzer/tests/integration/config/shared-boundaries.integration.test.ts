/*
 * @scenario-id monoatlas-analyzer-config-shared-boundaries
 * @targets package:analyzer
 * @scenario rejects feature dependency: %s
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: rejects feature dependency: %s
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import { afterAll, describe, expect, it } from "vitest";

import { createFixtureConfig } from "../../support/create-config.js";

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

function project(source = "src", features = `${source}/features`, alias = "@") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-shared-"));
  roots.push(root);
  const write = (file: string, contents: string) => {
    const filename = path.join(root, file);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, contents);
  };
  const feature = (suffix: string) => `${features}/canvas/${suffix}`;
  write(
    "package.json",
    JSON.stringify({ name: "shared-boundaries-fixture", private: true }),
  );
  write(
    "tsconfig.json",
    JSON.stringify({
      compilerOptions: {
        allowJs: true,
        baseUrl: ".",
        paths: { [`${alias}/*`]: [`${source}/*`] },
      },
      include: [`${source}/**/*`],
    }),
  );
  for (const file of [
    feature("index.js"),
    ...["domain", "application", "infrastructure", "components", "overlays", "composition"]
      .map((layer) => feature(`${layer}/value.js`)),
    `${source}/app/bootstrap.js`,
    `${source}/shared/lib/value.js`,
    `${source}/shared/lib/value.test.js`,
    `${source}/shared/consumer.js`,
  ]) write(file, "export const value = 1;\n");

  const lint = async (
    code: string,
    {
      file = "shared/consumer.js",
      rules = {},
      paths = {},
      codes = ["BOUNDARY-019", "BOUNDARY-020"],
    } = {},
  ) => {
    const eslint = new ESLint({
      cwd: root,
      overrideConfigFile: true,
      overrideConfig: createFixtureConfig({
        config: {
          root,
          alias,
          featureNames: ["canvas"],
          paths: {
            source,
            features,
            packages: null,
            tests: null,
            tsconfig: "tsconfig.json",
            ...paths,
          },
          typescript: { manifest: [], defaultProjectFiles: [] },
          rules,
        },
      }),
    });
    const [result] = await eslint.lintText(code, {
      filePath: path.join(root, source, file),
    });
    expect(result.messages.filter((message) => message.fatal)).toEqual([]);
    return result.messages.filter((message) =>
      codes.some((code) => message.message.startsWith(`${code}:`)),
    );
  };
  return { lint };
}

describe("shared dependency direction", () => {
  const { lint } = project();

  it.each([
    "import { value } from '@/features/canvas/index.js';",
    "import '@/features/canvas';",
    "import '../features/canvas/index.js';",
    "import type { Value } from '@/features/canvas/index.js';",
    "export { value } from '@/features/canvas/index.js';",
    "export * from '@/features/canvas/index.js';",
    "export type { Value } from '@/features/canvas/index.js';",
    "const feature = import('@/features/canvas/index.js');",
    "const feature = require('@/features/canvas/index.js');",
  ])("rejects feature dependency: %s", async (code) => {
    expect(await lint(code)).toEqual([
      expect.objectContaining({ message: expect.stringContaining("BOUNDARY-019:"), severity: 2 }),
    ]);
  });

  it.each(["domain", "application", "infrastructure", "components", "overlays", "composition"])(
    "rejects feature internals in %s", async (layer) => {
      expect(await lint(`import '@/features/canvas/${layer}/value.js';`)).toEqual([
        expect.objectContaining({ message: expect.stringContaining("BOUNDARY-019:") }),
      ]);
    },
  );

  it.each(["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts"])(
    "enforces shared boundaries in .%s files", async (extension) => {
      expect(await lint("import '@/features/canvas/index.js';", {
        file: `shared/consumer.${extension}`,
      })).toHaveLength(1);
    },
  );

  it.each([
    "import '@/app/bootstrap.js';",
    "import '../app/bootstrap.js';",
    "export { value } from '@/app/bootstrap.js';",
    "const app = import('@/app/bootstrap.js');",
    "import type { App } from '@/app/bootstrap.js';",
  ])("rejects application dependency: %s", async (code) => {
    expect(await lint(code)).toEqual([
      expect.objectContaining({ message: expect.stringContaining("BOUNDARY-020:"), severity: 2 }),
    ]);
  });

  it.each(["features/canvas/consumer.js", "app/consumer.js", "shared/consumer.js"])(
    "allows shared consumers in %s", async (file) => {
      expect(await lint("import '@/shared/lib/value.js';", { file })).toEqual([]);
    },
  );

  it("allows reusable UI and third-party dependencies", async () => {
    expect(await lint("import 'react';", { file: "shared/ui/Button.jsx" })).toEqual([]);
  });

  it("does not classify similarly named folders as shared", async () => {
    expect(await lint("import '@/features/canvas/index.js';", {
      file: "shared-extra/consumer.js",
    })).toEqual([]);
  });

  it.each([
    ["BOUNDARY-019", "@/features/canvas/index.js", "BOUNDARY-020", "@/app/bootstrap.js"],
    ["BOUNDARY-020", "@/app/bootstrap.js", "BOUNDARY-019", "@/features/canvas/index.js"],
  ])("controls %s independently", async (code, target, otherCode, otherTarget) => {
    const source = `import '${target}';`;
    expect(await lint(source, { rules: { [code]: false } })).toEqual([]);
    expect(await lint(source, {
      rules: { [code]: { exceptions: ["src/shared/**"] } },
    })).toEqual([]);
    expect(await lint(source, { rules: { [code]: { severity: "warning" } } })).toEqual([
      expect.objectContaining({ severity: 1 }),
    ]);
    expect(await lint(`import '${otherTarget}';`, { rules: { [code]: false } })).toEqual([
      expect.objectContaining({ message: expect.stringContaining(`${otherCode}:`) }),
    ]);
    expect(await lint(source, {
      rules: { [code]: { exceptions: ["src/shared/legacy/**"] } },
    })).toHaveLength(1);
  });

  it("uses the selected application's feature path instead of a global tool-path override", async () => {
    expect(await lint("import '@/app/bootstrap.js';", { paths: { features: null } }))
      .toHaveLength(1);
    expect(await lint("import '@/features/canvas/index.js';", { paths: { features: null } }))
      .toHaveLength(1);
  });

  it("keeps colocated tests outside production architecture policies", async () => {
    expect(await lint("import '@/features/canvas/index.js';", {
      file: "shared/consumer.test.js",
    })).toEqual([]);
  });

  it("preserves private infrastructure protection when BOUNDARY-019 is disabled", async () => {
    expect(await lint("import '@/features/canvas/infrastructure/value.js';", {
      rules: { "BOUNDARY-019": false },
      codes: ["BOUNDARY-008"],
    })).toEqual([
      expect.objectContaining({ message: expect.stringContaining("BOUNDARY-008:") }),
    ]);
  });

  it("preserves the production-to-tests prohibition within shared", async () => {
    expect(await lint("import '@/shared/lib/value.test.js';", {
      codes: ["BOUNDARY-010"],
    })).toEqual([
      expect.objectContaining({ message: expect.stringContaining("BOUNDARY-010:") }),
    ]);
  });
});

describe.each(["client/src", "src"])("shared boundaries with source %s", (source) => {
  it("resolves custom aliases and feature directories", async () => {
    const { lint } = project(source, `${source}/features`, "~app");
    expect(await lint("import '~app/features/canvas/index.js';")).toEqual([
      expect.objectContaining({ message: expect.stringContaining("BOUNDARY-019:") }),
    ]);
    expect(await lint("import '~app/app/bootstrap.js';")).toEqual([
      expect.objectContaining({ message: expect.stringContaining("BOUNDARY-020:") }),
    ]);
  });
});
