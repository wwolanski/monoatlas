import path from "node:path";

import { describeProjectCompilers } from "#src/features/analysis/infrastructure/adapters/out/typescript/compiler-toolchain.js";
import { describeAnalyzerRuntime } from "#src/features/repository/infrastructure/adapters/out/analyzer-runtime.js";
import { describePackageTool } from "#src/features/repository/infrastructure/adapters/out/package-toolchain.js";

const packageTools = [
  {
    name: "eslint",
    adapter: new URL("../infrastructure/adapters/out/eslint/workspace-lint.js", import.meta.url),
    runtimePackages: [
      "@boundaries/elements", "@eslint/js", "@tanstack/eslint-plugin-query", "@typescript-eslint/parser", "@vitest/eslint-plugin",
      "eslint", "eslint-import-resolver-typescript", "eslint-plugin-boundaries", "eslint-plugin-granular-selectors", "eslint-plugin-import-x",
      "eslint-plugin-react", "eslint-plugin-react-hooks", "eslint-plugin-react-refresh", "globals", "minimatch",
      "oxlint", "oxlint-tsgolint", "typescript", "typescript-eslint",
    ],
  },
  {
    name: "knip",
    adapter: new URL("../infrastructure/adapters/out/knip/workspace-knip.js", import.meta.url),
    binaryName: "knip",
    runtimePackages: ["knip", "minimatch", "typescript"],
  },
];

export function describeAnalysisToolchain({ root = process.cwd(), inventory, projects = [] } = {}) {
  root = path.resolve(root);
  const errors = [];
  const { manifest, analyzer } = describeAnalyzerRuntime(errors);
  const packageCache = new Map();
  const providers = [
    ...describeProjectCompilers({ root, inventory, projects }),
    ...packageTools.map((tool) => describePackageTool({ ...tool, root, analyzerManifest: manifest, packageCache })),
  ];
  return { node: process.version, platform: process.platform, architecture: process.arch, analyzer, providers, errors };
}
