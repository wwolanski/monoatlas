import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import { afterAll, describe, expect, it } from "vitest";

import { createConfig } from "../support/create-config.js";

const roots = [];

afterAll(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

function project(source = "src", features = `${source}/features`, alias = "@") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-shared-"));
  roots.push(root);
  const write = (file, contents) => {
    const filename = path.join(root, file);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, contents);
  };
  const feature = (suffix) => `${features}/canvas/${suffix}`;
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
    code,
    {
      file = "shared/consumer.js",
      rules = {},
      paths = {},
      codes = ["ARCH-024", "ARCH-025"],
    } = {},
  ) => {
    const eslint = new ESLint({
      cwd: root,
      overrideConfigFile: true,
      overrideConfig: createConfig({
        config: {
          root,
          alias,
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
      expect.objectContaining({ message: expect.stringContaining("ARCH-024:"), severity: 2 }),
    ]);
  });

  it.each(["domain", "application", "infrastructure", "components", "overlays", "composition"])(
    "rejects feature internals in %s", async (layer) => {
      expect(await lint(`import '@/features/canvas/${layer}/value.js';`)).toEqual([
        expect.objectContaining({ message: expect.stringContaining("ARCH-024:") }),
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
      expect.objectContaining({ message: expect.stringContaining("ARCH-025:"), severity: 2 }),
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
    ["ARCH-024", "@/features/canvas/index.js", "ARCH-025", "@/app/bootstrap.js"],
    ["ARCH-025", "@/app/bootstrap.js", "ARCH-024", "@/features/canvas/index.js"],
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

  it("preserves app protection when feature classification is disabled", async () => {
    expect(await lint("import '@/app/bootstrap.js';", { paths: { features: null } }))
      .toHaveLength(1);
    expect(await lint("import '@/features/canvas/index.js';", { paths: { features: null } }))
      .toEqual([]);
  });

  it("keeps colocated tests outside production architecture policies", async () => {
    expect(await lint("import '@/features/canvas/index.js';", {
      file: "shared/consumer.test.js",
    })).toEqual([]);
  });

  it("preserves private infrastructure protection when ARCH-024 is disabled", async () => {
    expect(await lint("import '@/features/canvas/infrastructure/value.js';", {
      rules: { "ARCH-024": false },
      codes: ["ARCH-009"],
    })).toEqual([
      expect.objectContaining({ message: expect.stringContaining("ARCH-009:") }),
    ]);
  });

  it("preserves the production-to-tests prohibition within shared", async () => {
    expect(await lint("import '@/shared/lib/value.test.js';", {
      codes: ["ARCH-011"],
    })).toEqual([
      expect.objectContaining({ message: expect.stringContaining("ARCH-011:") }),
    ]);
  });
});

describe.each(["client/src", "."])("shared boundaries with source %s", (source) => {
  it("resolves custom aliases and feature directories", async () => {
    const { lint } = project(source, `${source}/modules`, "~app");
    expect(await lint("import '~app/modules/canvas/index.js';")).toEqual([
      expect.objectContaining({ message: expect.stringContaining("ARCH-024:") }),
    ]);
    expect(await lint("import '~app/app/bootstrap.js';")).toEqual([
      expect.objectContaining({ message: expect.stringContaining("ARCH-025:") }),
    ]);
  });
});
